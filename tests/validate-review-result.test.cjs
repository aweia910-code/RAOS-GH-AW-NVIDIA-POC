#!/usr/bin/env node
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const schema = require("../schemas/raos-review-v1.schema.json");
const {
  validateAgainstSchema,
  validateReviewSemantics,
  extractReviewFromEvents
} = require("../scripts/validate-review-result.cjs");

const validReview = {
  schema_version: "raos-review-v1",
  decision: "FINDINGS",
  summary: "One confirmed behavior defect.",
  findings: [{
    id: "F1",
    severity: "HIGH",
    file: "fixtures/review/src/checkout.py",
    line: 7,
    title: "Negative amounts are not rejected",
    evidence: "The negative branch returns zero.",
    expected: "Raise ValueError.",
    actual: "Returns zero.",
    related_test: "test_negative_amount_is_rejected",
    confidence: "high"
  }],
  tests_reviewed: ["test_negative_amount_is_rejected"],
  false_positive_check: "The spec requires an exception and the implementation returns normally.",
  limitations: ["Static review only; tests were not executed."]
};

function makeEvents(reviewContent = `Review complete.\n\n\`\`\`json\n${JSON.stringify(validReview, null, 2)}\n\`\`\`\n`) {
  const paths = [
    "fixtures/review/spec.md",
    "fixtures/review/src/checkout.py",
    "fixtures/review/tests/test_checkout.py"
  ];
  const events = [];
  for (let index = 0; index < paths.length; index += 1) {
    const id = `read-${index + 1}`;
    events.push({
      type: "tool.execution_start",
      data: { id, toolCallId: id, name: "read", input: { path: paths[index] } }
    });
    events.push({
      type: "tool.execution_complete",
      toolCallId: id,
      toolName: "read",
      result: { content: [{ type: "text", text: "read result" }] }
    });
  }
  events.push({ type: "assistant.message", data: { content: reviewContent } });
  events.push({
    type: "tool.execution_start",
    data: {
      id: "noop-1",
      toolCallId: "noop-1",
      name: "mcp__safeoutputs__noop",
      input: { message: "Review complete." }
    }
  });
  events.push({
    type: "tool.execution_complete",
    toolCallId: "noop-1",
    toolName: "mcp__safeoutputs__noop",
    success: true
  });
  return events;
}

test("extracts one fenced JSON payload and validates the tool protocol", () => {
  const result = extractReviewFromEvents(makeEvents());
  assert.deepEqual(result.review, validReview);
  assert.equal(result.extractionMode, "json-fence");
  assert.equal(result.sourceMessageJsonOnly, false);
  assert.equal(result.protocol.noopSucceeded, true);
  assert.equal(result.reviewMessageAfterNoop, false);
  assert.deepEqual(result.protocol.callNames, [
    "read", "read", "read", "mcp__safeoutputs__noop"
  ]);
  assert.deepEqual(validateAgainstSchema(result.review, schema), []);
  assert.deepEqual(validateReviewSemantics(result.review), []);
});

test("accepts a final raw JSON message after the terminal noop", () => {
  const events = makeEvents(JSON.stringify(validReview));
  const assistantIndex = events.findIndex((event) => event.type === "assistant.message");
  const [assistant] = events.splice(assistantIndex, 1);
  events.push(assistant);
  const result = extractReviewFromEvents(events);
  assert.deepEqual(result.review, validReview);
  assert.equal(result.extractionMode, "raw-json");
  assert.equal(result.reviewMessageAfterNoop, true);
  assert.equal(result.protocol.noopSucceeded, true);
});

test("rejects a missing terminal noop call", () => {
  const events = makeEvents();
  events.splice(events.length - 2, 2);
  assert.throws(() => extractReviewFromEvents(events), /expected exactly 4 tool calls .* found 3/);
});

test("accepts a raw JSON-only assistant message", () => {
  const result = extractReviewFromEvents(makeEvents(JSON.stringify(validReview)));
  assert.equal(result.extractionMode, "raw-json");
  assert.equal(result.sourceMessageJsonOnly, true);
});

test("rejects malformed JSON inside the single JSON fence", () => {
  assert.throws(
    () => extractReviewFromEvents(makeEvents("```json\n{not-json}\n```")),
    /review JSON is malformed/
  );
});

test("rejects unexpected properties under the strict schema", () => {
  const invalid = { ...validReview, unexpected: true };
  const errors = validateAgainstSchema(invalid, schema);
  assert.ok(errors.some((entry) => entry.includes("unexpected property 'unexpected'")));
});

test("rejects invalid line types and missing required finding fields", () => {
  const invalidFinding = { ...validReview.findings[0], line: "7" };
  delete invalidFinding.evidence;
  const invalid = {
    ...validReview,
    findings: [invalidFinding]
  };
  const errors = validateAgainstSchema(invalid, schema);
  assert.ok(errors.some((entry) => entry.includes("$.findings[0].line: expected integer")));
  assert.ok(errors.some((entry) => entry.includes("missing required property 'evidence'")));
});

test("rejects duplicate finding IDs and unreviewed related tests", () => {
  const invalid = {
    ...validReview,
    findings: [
      validReview.findings[0],
      { ...validReview.findings[0], related_test: "test_not_reviewed" }
    ]
  };
  const errors = validateReviewSemantics(invalid);
  assert.ok(errors.some((entry) => entry.includes("duplicate finding id")));
  assert.ok(errors.some((entry) => entry.includes("is not listed in tests_reviewed")));
});

test("rejects extra tool calls and unexpected GitHub MCP access", () => {
  const events = makeEvents();
  events.splice(events.length - 2, 0, {
    type: "tool.execution_start",
    data: { id: "github-1", toolCallId: "github-1", name: "mcp__github__get_file_contents", input: {} }
  });
  assert.throws(() => extractReviewFromEvents(events), /expected exactly 4 tool calls/);
});

test("rejects reads performed in the wrong order", () => {
  const events = makeEvents();
  events[0].data.input.path = "fixtures/review/src/checkout.py";
  assert.throws(() => extractReviewFromEvents(events), /must target 'fixtures\/review\/spec.md'/);
});

test("rejects a missing or failed noop completion", () => {
  const events = makeEvents();
  events[events.length - 1].success = false;
  assert.throws(() => extractReviewFromEvents(events), /did not complete successfully/);
});

test("rejects a NO_FINDINGS decision that contains findings", () => {
  const invalid = { ...validReview, decision: "NO_FINDINGS" };
  assert.ok(validateReviewSemantics(invalid).some((entry) => entry.includes("NO_FINDINGS decision requires an empty")));
});
