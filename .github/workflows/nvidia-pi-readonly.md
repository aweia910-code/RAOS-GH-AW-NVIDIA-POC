---
on:
  workflow_dispatch:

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
  github:
    mode: local
    toolsets: [repos]
    allowed: [get_file_contents]
    allowed-repos: ${{ github.repository }}
    min-integrity: approved
    read-only: true
    github-token: ${{ secrets.GITHUB_TOKEN }}
  bash: false
  edit: false
  cli-proxy: false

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

max-turns: 3
max-tool-calls: 2
max-ai-credits: 5
---

# GH-AW NVIDIA read-only tool-call test

You are executing a tightly bounded compatibility test. The repository contains only synthetic data.

1. Use the native `read` tool exactly once to read `fixtures/sample.md`.
2. Do not use shell, command execution, edit, write, network, GitHub repository MCP tools, or any other tool beyond the explicitly permitted native read and terminal noop safe-output.
3. Do not guess or infer the fixture values before reading the file.
4. After the read succeeds, record the exact values in this format:

- Sentinel: ...
- Project code: ...
- Check value: ...
- Tool evidence: state that the native read tool was used.

5. Then call the built-in `noop` safe-output tool exactly once with a concise completion message confirming that the synthetic fixture was read successfully and no repository action was needed. This is the required terminal completion signal; it is not a GitHub MCP repository tool call and must not modify the repository.

If the read tool is unavailable or the file cannot be read, report the failure explicitly using the required incomplete diagnostic. Do not attempt a workaround.
