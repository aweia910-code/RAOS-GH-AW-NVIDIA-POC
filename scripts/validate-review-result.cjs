#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const SESSION_PATH = "/tmp/gh-aw/agent-session.jsonl";
const SCHEMA_PATH = path.join(__dirname, "..", "schemas", "raos-review-v1.schema.json");

function isObject(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
function typeMatches(v, t) {
  if (t === "object") return isObject(v);
  if (t === "array") return Array.isArray(v);
  if (t === "string") return typeof v === "string";
  if (t === "integer") return Number.isInteger(v);
  if (t === "number") return typeof v === "number" && Number.isFinite(v);
  if (t === "boolean") return typeof v === "boolean";
  if (t === "null") return v === null;
  return false;
}

function validateAgainstSchema(value, schema, at, errors) {
  at = at || "$";
  errors = errors || [];
  const supported = ["$schema", "title", "type", "additionalProperties", "required", "properties", "items", "const", "enum", "minLength", "minimum", "minItems", "uniqueItems"];
  Object.keys(schema).forEach(function (key) {
    if (!supported.includes(key)) errors.push(at + ": unsupported schema keyword '" + key + "'");
  });
  if (schema.type && !typeMatches(value, schema.type)) {
    errors.push(at + ": expected " + schema.type);
    return errors;
  }
  if (Object.prototype.hasOwnProperty.call(schema, "const") && value !== schema.const) errors.push(at + ": expected constant " + JSON.stringify(schema.const));
  if (schema.enum && !schema.enum.includes(value)) errors.push(at + ": value is not in enum");
  if (typeof value === "string" && schema.minLength !== undefined && value.length < schema.minLength) errors.push(at + ": string is too short");
  if (typeof value === "number" && schema.minimum !== undefined && value < schema.minimum) errors.push(at + ": number is below minimum");
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(at + ": array is too short");
    if (schema.uniqueItems) {
      const seen = new Set();
      value.forEach(function (item, i) {
        const key = JSON.stringify(item);
        if (seen.has(key)) errors.push(at + "[" + i + "]: duplicate item");
        seen.add(key);
      });
    }
    if (schema.items) value.forEach(function (item, i) { validateAgainstSchema(item, schema.items, at + "[" + i + "]", errors); });
  }
  if (isObject(value)) {
    (schema.required || []).forEach(function (key) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push(at + ": missing required property '" + key + "'");
    });
    const props = schema.properties || {};
    Object.keys(props).forEach(function (key) {
      if (Object.prototype.hasOwnProperty.call(value, key)) validateAgainstSchema(value[key], props[key], at + "." + key, errors);
    });
    if (schema.additionalProperties === false) Object.keys(value).forEach(function (key) {
      if (!Object.prototype.hasOwnProperty.call(props, key)) errors.push(at + ": unexpected property '" + key + "'");
    });
  }
  return errors;
}

function validateReviewSemantics(review) {
  const errors = [];
  if (review.decision === "FINDINGS" && review.findings.length === 0) errors.push("$.findings: FINDINGS decision requires at least one finding");
  if (review.decision === "NO_FINDINGS" && review.findings.length !== 0) errors.push("$.findings: NO_FINDINGS decision requires an empty findings array");
  const ids = new Set();
  review.findings.forEach(function (f, i) {
    if (ids.has(f.id)) errors.push("$.findings[" + i + "].id: duplicate finding id");
    ids.add(f.id);
    if (!review.tests_reviewed.includes(f.related_test)) errors.push("$.findings[" + i + "].related_test: is not listed in tests_reviewed");
    const file = f.file.replace(/\\/g, "/");
    if (file.startsWith("/") || /^[A-Za-z]:/.test(file) || file.split("/").includes("..")) errors.push("$.findings[" + i + "].file: unsafe path");
  });
  return errors;
}

function parseSessionJsonl(text) {
  const events = [];
  text.split(/\r?\n/).forEach(function (line, i) {
    if (!line.trim()) return;
    try { events.push(JSON.parse(line)); }
    catch (e) { throw new Error("agent-session.jsonl line " + (i + 1) + " is invalid JSON: " + e.message); }
  });
  if (!events.length) throw new Error("agent-session.jsonl contains no events");
  return events;
}
function toolName(e) { return e.data && (e.data.name || e.data.toolName) || e.toolName || ""; }
function toolInput(e) {
  if (isObject(e.data && e.data.input)) return e.data.input;
  if (isObject(e.data && e.data.arguments)) return e.data.arguments;
  return {};
}

function validateToolProtocol(events) {
  const paths = ["fixtures/review/spec.md", "fixtures/review/src/checkout.py", "fixtures/review/tests/test_checkout.py"];
  const starts = events.map(function (e, i) { return { event: e, index: i }; }).filter(function (x) { return x.event.type === "tool.execution_start"; });
  if (starts.length !== 4) throw new Error("tool protocol: expected exactly 4 tool calls (3 reads + 1 noop), found " + starts.length);
  paths.forEach(function (p, i) {
    if (toolName(starts[i].event) !== "read" || toolInput(starts[i].event).path !== p) throw new Error("tool protocol: read " + (i + 1) + " must target '" + p + "'");
  });
  const noop = starts[3];
  if (toolName(noop.event) !== "mcp__safeoutputs__noop" || typeof toolInput(noop.event).message !== "string" || !toolInput(noop.event).message.trim()) throw new Error("tool protocol: final call must be noop with a message");
  const completions = events.filter(function (e) { return e.type === "tool.execution_complete"; });
  if (completions.length !== 4) throw new Error("tool protocol: expected 4 completions, found " + completions.length);
  let noopCompletionIndex = -1;
  starts.forEach(function (start) {
    const id = start.event.data && (start.event.data.toolCallId || start.event.data.id);
    const completionIndex = events.findIndex(function (e) { return e.type === "tool.execution_complete" && e.toolCallId === id; });
    const c = completionIndex >= 0 ? events[completionIndex] : null;
    const cd = c && isObject(c.data) ? c.data : {};
    const noopOK = c && (c.success === true || cd.success === true);
    const isNoop = toolName(start.event) === "mcp__safeoutputs__noop";
    const ok = c && c.isError !== true && (isNoop ? noopOK : Object.prototype.hasOwnProperty.call(c, "result"));
    if (!ok) throw new Error("tool protocol: call '" + (id || "unknown") + "' did not complete successfully");
    if (isNoop) noopCompletionIndex = completionIndex;
  });
  const lastRead = events.reduce(function (last, e, i) { return e.type === "tool.execution_complete" && e.toolName === "read" ? i : last; }, -1);
  if (lastRead < 0 || noop.index <= lastRead) throw new Error("tool protocol: noop must follow all three reads");
  return { callNames: starts.map(function (x) { return toolName(x.event); }), lastReadCompletionIndex: lastRead, noopStartIndex: noop.index, noopCompletionIndex: noopCompletionIndex, noopSucceeded: true };
}

function extractReviewFromEvents(events) {
  const protocol = validateToolProtocol(events);
  const candidates = [];
  events.forEach(function (e, i) {
    if (e.type !== "assistant.message" || !isObject(e.data) || typeof e.data.content !== "string") return;
    const content = e.data.content;
    const fences = Array.from(content.matchAll(/\x60\x60\x60json[ \t]*\r?\n?([\s\S]*?)\x60\x60\x60/gi));
    if (fences.length > 1) throw new Error("assistant message " + i + " contains multiple JSON blocks");
    if (fences.length === 1) candidates.push({ index: i, json: fences[0][1].trim(), mode: "json-fence", raw: false });
    else {
      const trimmed = content.trim();
      if (trimmed.startsWith("{") && trimmed.endsWith("}")) candidates.push({ index: i, json: trimmed, mode: "raw-json", raw: true });
    }
  });
  if (candidates.length !== 1) throw new Error("expected one review JSON payload before noop; found " + candidates.length);
  const c = candidates[0];
  if (c.index <= protocol.lastReadCompletionIndex) throw new Error("review JSON must be after all reads");
  const reviewMessageAfterNoop = c.index > protocol.noopCompletionIndex;
  let review;
  try { review = JSON.parse(c.json); } catch (e) { throw new Error("review JSON is malformed: " + e.message); }
  if (!isObject(review)) throw new Error("review JSON must be one object");
  return { review: review, eventIndex: c.index, extractionMode: c.mode, sourceMessageJsonOnly: c.raw, reviewMessageAfterNoop: reviewMessageAfterNoop, protocol: protocol };
}

function sha256(bytes) { return crypto.createHash("sha256").update(bytes).digest("hex"); }

function main(argv) {
  argv = argv || process.argv.slice(2);
  let outDir = path.join(process.env.RUNNER_TEMP || "/tmp", "raos-review-result");
  let resultPath;
  let sessionBytes;
  let schemaBytes;
  try {
    let sessionPath = SESSION_PATH;
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === "--session" && argv[i + 1]) sessionPath = argv[++i];
      else if (argv[i] === "--out-dir" && argv[i + 1]) outDir = argv[++i];
      else throw new Error("unknown or incomplete argument '" + argv[i] + "'");
    }
    fs.mkdirSync(outDir, { recursive: true });
    resultPath = path.join(outDir, "review_result.json");
    const validationPath = path.join(outDir, "validation.json");
    sessionBytes = fs.readFileSync(sessionPath);
    schemaBytes = fs.readFileSync(SCHEMA_PATH);
    const extracted = extractReviewFromEvents(parseSessionJsonl(sessionBytes.toString("utf8")));
    const schema = JSON.parse(schemaBytes.toString("utf8"));
    const errors = validateAgainstSchema(extracted.review, schema);
    if (errors.length === 0) errors.push.apply(errors, validateReviewSemantics(extracted.review));
    if (errors.length) throw new Error("schema/semantic validation failed:\n- " + errors.join("\n- "));
    fs.writeFileSync(resultPath, JSON.stringify(extracted.review, null, 2) + "\n");
    const notes = [];
    if (!extracted.sourceMessageJsonOnly) notes.push("Model wrapped JSON in Markdown/prose; deterministic extraction emitted a normalized JSON-only artifact.");
    if (!extracted.reviewMessageAfterNoop) notes.push("Legacy ordering: review JSON preceded noop; accepted because noop still followed all reads.");
    const report = {
      schema_version: "raos-review-validation-v1", status: "PASS",
      source_session_sha256: sha256(sessionBytes), schema_sha256: sha256(schemaBytes),
      source_event_index: extracted.eventIndex, extraction_mode: extracted.extractionMode,
      source_message_was_raw_json_only: extracted.sourceMessageJsonOnly,
      review_message_after_noop: extracted.reviewMessageAfterNoop,
      tool_protocol: { status: "PASS", calls: extracted.protocol.callNames, github_mcp_tool_calls: 0, noop_succeeded: extracted.protocol.noopSucceeded, noop_completion_event_index: extracted.protocol.noopCompletionIndex },
      finding_count: extracted.review.findings.length, tests_reviewed_count: extracted.review.tests_reviewed.length,
      output: "review_result.json",
      notes: notes
    };
    fs.writeFileSync(validationPath, JSON.stringify(report, null, 2) + "\n");
    console.log("REVIEW_RESULT_VALIDATION=PASS");
    console.log("REVIEW_RESULT_PATH=" + resultPath);
    return 0;
  } catch (error) {
    if (outDir) {
      try {
        fs.mkdirSync(outDir, { recursive: true });
        if (resultPath && fs.existsSync(resultPath)) fs.unlinkSync(resultPath);
        const report = {
          schema_version: "raos-review-validation-v1", status: "FAIL",
          source_session_sha256: sessionBytes ? sha256(sessionBytes) : null,
          schema_sha256: schemaBytes ? sha256(schemaBytes) : null,
          error: error.message
        };
        fs.writeFileSync(path.join(outDir, "validation.json"), JSON.stringify(report, null, 2) + "\n");
      } catch (_) {}
    }
    console.error("REVIEW_RESULT_VALIDATION=FAIL");
    console.error(error.stack || error.message);
    return 1;
  }
}

if (require.main === module) process.exitCode = main();
module.exports = {
  validateAgainstSchema: validateAgainstSchema,
  validateReviewSemantics: validateReviewSemantics,
  parseSessionJsonl: parseSessionJsonl,
  validateToolProtocol: validateToolProtocol,
  extractReviewFromEvents: extractReviewFromEvents,
  main: main
};
