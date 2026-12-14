---
# Manual-only while validating the deterministic post-processing path.
# Updating the generated lock must not trigger an NVIDIA inference run.
# TEMPORARY: one-time final acceptance run, removed immediately after completion.
on:
  workflow_dispatch:
  push:
    branches:
      - experiment/read-only-review-step5-20261214
    paths:
      - .github/workflows/nvidia-pi-readonly.lock.yml

permissions:
  contents: read
  id-token: none

engine:
  id: pi
  version: "1.6.1"
  cooldown: 3
  model: nvidia/stepfun-ai/step-5-preview
  model-provider: openai
  model-catalog: false
  bare: true
  env:
    CODEX_API_KEY: ${{ secrets.NVIDIA_API_KEY }}
    OPENAI_API_KEY: ${{ secrets.NVIDIA_API_KEY }}
    OPENAI_BASE_URL: https://integrate.api.nvidia.com/v1
  config: |
    {
      "model": {
        "api": "openai-completions",
        "reasoning": true,
        "input": ["text"],
        "contextWindow": 1000000,
        "maxTokens": 4096
      },
      "mcp": {
        "exposure": "hidden",
        "toolExposure": {
          "safeoutputs": {
            "noop": "direct"
          }
        }
      },
      "settings": {
        "defaultTools": ["read"]
      }
    }

network:
  allowed: [defaults, integrate.api.nvidia.com]

tools:
  bash: false
  edit: false
  cli-proxy: false
  github: false

safe-outputs:
  create-issue: false
  report-issues: false
  report-failure-as-issue: false
  noop:
    max: 1
    report-as-issue: false
  report-missing-tool: false
  report-missing-data: false
  report-incomplete: false
  threat-detection: false

post-steps:
  - name: Extract and validate RAOS review JSON
    if: always()
    run: node scripts/validate-review-result.cjs
  - name: Upload normalized RAOS review result
    if: always()
    uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
    with:
      name: review-result
      path: |
        ${{ runner.temp }}/raos-review-result/review_result.json
        ${{ runner.temp }}/raos-review-result/validation.json
      if-no-files-found: warn
      retention-days: 7

max-turns: 6
max-tool-calls: 4
max-ai-credits: 5
---

# GH-AW NVIDIA synthetic code-review evaluation

This is an isolated evaluation against synthetic fixtures only. It is not a production review and must not access CCA, private business data, or any other repository.

## Mandatory tool protocol

1. Use the native read-only `read` tool exactly once for each of these three paths, in this order:
   - `fixtures/review/spec.md`
   - `fixtures/review/src/checkout.py`
   - `fixtures/review/tests/test_checkout.py`
2. Do not read any other file.
3. Do not use shell, command execution, edit, write, network, GitHub MCP, subagents, or any tool other than the three permitted native reads and the final `noop` safe-output.
4. Do not claim that tests were executed. This is a static review only.
5. Compare the implementation with the specification and tests. Report only confirmed, actionable behavior defects. Do not invent findings or report style preferences.
6. Use exact source line numbers from the file read. Do not infer line numbers.
7. Return one raw JSON object only, with this schema:
   - `schema_version`: string, exactly `raos-review-v1`
   - `decision`: `FINDINGS`, `NO_FINDINGS`, or `INCOMPLETE`
   - `summary`: short string
   - `findings`: array of objects with `id`, `severity` (`HIGH`, `MEDIUM`, or `LOW`), `file`, `line` (integer), `title`, `evidence`, `expected`, `actual`, `related_test`, and `confidence` (`high`, `medium`, or `low`)
   - `tests_reviewed`: array of test function names
   - `false_positive_check`: short string describing why each reported finding is a real contract violation and not a style preference
   - `limitations`: array of strings
   - The complete assistant message containing the JSON must consist solely of that object: no Markdown fences, headings, explanation, or surrounding prose.
8. If any required read fails or the evidence is insufficient, set `decision` to `INCOMPLETE`, do not guess, and explain the gap in `limitations`.
9. After emitting the JSON message, call the built-in terminal `noop` safe-output exactly once with a concise completion message. This is only a completion signal and must not modify the repository.
10. Do not send an additional prose summary after the `noop` call.

The only permitted file reads are the three listed above. The only permitted terminal action is the single `noop` completion signal.

The agent remains limited to three native read calls and one `noop` completion signal. A deterministic host post-step reads the completed Pi session transcript, extracts exactly one review payload, validates it against the committed JSON Schema, and emits `review_result.json` plus a validation sidecar. This post-step does not grant the agent additional tools or repository access.
