<p align="center">
  <a href="https://github.com/simonepri/refined-antigravity-acp">
    <img src="assets/logo.svg" alt="Refined Antigravity ACP Logo" width="320">
  </a>
</p>

<h1 align="center">Refined Antigravity ACP</h1>

<p align="center">
  <!-- Implementation -->
  <a href="https://www.typescriptlang.org/">
    <img src="https://img.shields.io/badge/language-TypeScript-3178C6?logo=typescript&amp;logoColor=white" alt="Written in TypeScript">
  </a>
  <a href="https://nodejs.org/">
    <img src="https://img.shields.io/badge/runtime-Node.js_>=22-339933?logo=node.js&amp;logoColor=white" alt="Node.js 22+">
  </a>
  <a href="https://pnpm.io/">
    <img src="https://img.shields.io/badge/package_manager-pnpm-F69220?logo=pnpm&amp;logoColor=white" alt="pnpm">
  </a>
  <br>
  <!-- Quality & Tooling -->
  <a href="https://oxc.rs/">
    <img src="https://img.shields.io/badge/formatter-oxfmt-orange?logo=rust&amp;logoColor=white" alt="oxfmt">
  </a>
  <a href="https://oxc.rs/">
    <img src="https://img.shields.io/badge/linter-oxlint-orange?logo=rust&amp;logoColor=white" alt="oxlint">
  </a>
  <a href="https://publint.dev/">
    <img src="https://img.shields.io/badge/packaging-publint-2A52BE?logo=npm&amp;logoColor=white" alt="publint">
  </a>
  <a href="https://github.com/trumppet/fallow">
    <img src="https://img.shields.io/badge/dead_code-fallow-5C2D91?logoColor=white" alt="fallow">
  </a>
  <a href="https://github.com/rhysd/actionlint">
    <img src="https://img.shields.io/badge/workflows-actionlint-2088FF?logo=githubactions&amp;logoColor=white" alt="actionlint">
  </a>
  <br>
  <!-- Verification -->
  <a href="https://github.com/simonepri/refined-antigravity-acp/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/simonepri/refined-antigravity-acp/ci.yml?branch=main&amp;label=CI&amp;logo=githubactions&amp;logoColor=white" alt="CI status">
  </a>
  <a href="https://vitest.dev/">
    <img src="https://img.shields.io/badge/tests-vitest-729B1B?logo=vitest&amp;logoColor=white" alt="Vitest unit tests">
  </a>
  <br>
  <!-- Distribution -->
  <a href="https://www.npmjs.com/package/@simonepri/refined-antigravity-acp">
    <img src="https://img.shields.io/npm/v/@simonepri/refined-antigravity-acp?logo=npm&amp;logoColor=white" alt="npm version">
  </a>
  <a href="https://github.com/simonepri/refined-antigravity-acp/stargazers">
    <img src="https://img.shields.io/github/stars/simonepri/refined-antigravity-acp?style=flat&amp;logo=github&amp;logoColor=white" alt="GitHub stars">
  </a>
  <a href="https://github.com/googleapis/release-please">
    <img src="https://img.shields.io/badge/released_with-Release_Please-4285F4?logo=google&amp;logoColor=white" alt="Released with Release Please">
  </a>
  <a href="https://github.com/getpaseo/paseo">
    <img src="https://img.shields.io/badge/ecosystem-Paseo_ACP_Provider-20744A?logo=buffer&amp;logoColor=white" alt="Paseo ACP Provider">
  </a>
  <a href="license">
    <img src="https://img.shields.io/github/license/simonepri/refined-antigravity-acp" alt="MIT license">
  </a>
</p>

<p align="center">
  <strong>🤦 A Google Antigravity ACP binary that actually works.</strong>
</p>

---

## Overview

**Refined Antigravity ACP** is a proxy wrapper around Google's official Antigravity ACP binary (`antigravity acp --process-per-session`, formerly `agy_acp_server.par`).

Google's binary executes models, agent loops, and tool calls. This proxy intercepts the ACP stream between editor and server to fix upstream crashes and deadlocks, normalize MCP traffic, and integrate with **Paseo**, **Zed**, and other ACP clients.

```mermaid
flowchart LR
    subgraph Editors["Supported ACP Clients"]
        PaseoUI["Paseo<br>(ACP Agent Provider)"]
        ZedUI["Zed Editor<br>(Stdio Agent)"]
        OtherUI["Neovim / JetBrains / Custom<br>(Standard ACP)"]
    end

    subgraph Wrapper["Refined Antigravity ACP (Proxy & Hardening Layer)"]
        direction TB

        Supervisor["Process Supervisor<br>• Subprocess Lifecycle & Health<br>• Transparent Crash Recovery<br>• Multi-Session State Cache"]

        subgraph Pipeline["Bidirectional ACP Pipeline"]
            direction TB
            Outbound["Outbound Stream<br>• Request & Option Normalization<br>• Workspace Context Injection<br>• MCP Port & URL Rewriting"]
            Inbound["Inbound Stream<br>• Output & Stream Sanitization<br>• Progress & Plan Synthesis<br>• Interruption Leak Cleanup"]
            Telemetry["Telemetry & Diagnostics<br>• Real-time Stderr Event Tracking<br>• SQLite Checkpoint & History Repair<br>• Token Usage Extraction"]
        end

        McpProxy["Loopback MCP Proxy Pool<br>• Dynamic Endpoint Remapping<br>• Protocol Version Adaptation"]

        Supervisor <--> Pipeline
        Supervisor <--> McpProxy
    end

    subgraph Upstream["Google Official Backend"]
        Kernel["antigravity acp<br>(Google Subprocess)"]
        LocalDb[(Local SQLite Store<br>Conversations & Steps)]
        GeminiCloud["Google DeepMind / Gemini Cloud"]

        Kernel <-->|gRPC / HTTPS| GeminiCloud
        Kernel <-->|WAL Journal| LocalDb
    end

    Editors <-->|Stdio NDJSON CLI| Supervisor
    Supervisor <-->|Standard ACP NDJSON| Kernel
    Pipeline -.->|Direct Read / Heal| LocalDb
    McpProxy <-->|HTTP Rewriting| Kernel

    classDef editor fill:#20744A,stroke:#10B981,color:#fff,stroke-width:2px
    classDef wrapper fill:#0F172A,stroke:#3B82F6,color:#fff,stroke-width:2px
    classDef component fill:#1E293B,stroke:#60A5FA,color:#fff,stroke-width:1px
    classDef google fill:#18181B,stroke:#71717A,color:#fff,stroke-width:2px
    classDef db fill:#312E81,stroke:#818CF8,color:#fff,stroke-width:2px

    class PaseoUI,ZedUI,OtherUI editor
    class Supervisor,Pipeline,McpProxy,Outbound,Inbound,Telemetry component
    class Kernel,GeminiCloud google
    class LocalDb db
```

The matrix below documents upstream defects across process startup, turn execution, cancellation, and session replay. Each entry links directly to tests demonstrating the defect (**Problem**) and the fix (**Solution**).

> [!TIP]
>
> ### ⭐️ Help Retire These Patches
>
> Refined Antigravity ACP is a transitional hardening layer. When Google resolves a defect in an official release, the corresponding problem test verifies the fix and the wrapper retires the patch.
>
> To help prioritize upstream fixes:
>
> - **Star the repository**: Community visibility signals to the Google Antigravity team which upstream defects impact real users.
> - **Report new issues**: If you encounter an unhandled crash, deadlock, or protocol edge case, [open an issue](https://github.com/simonepri/refined-antigravity-acp/issues). Every report includes a reproducible problem test and a solution test.

| Defect                                                                                                                            | Upstream Problem                                                                                                                                                                                                                                                                                                                                                                         | Solution                                                                                                                                                                                                                                                                                                                                           |
| :-------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ~~[**Missing Localharness Binary**](src/fixes/missing-localharness/index.ts)~~<br>🎉 **Retired in ACP 1.5.29**                    | **Problem**: Legacy `agy_acp_server` invoked sibling `./localharness_external`, crashing on `session/new` when relocated without `$ANTIGRAVITY_HARNESS_PATH`.<br>🔗 [`verified: upstream fix`](src/fixes/missing-localharness/index.e2e.test.ts#L20)                                                                                                                                     | **Resolved Upstream by Google in ACP 1.5.29**.<br>Google replaced the split binary with a single self-contained native `antigravity` CLI (`antigravity acp --process-per-session`). Patch retired from defaults (kept exported for legacy binaries).<br>🔗 [`solution: standalone binary`](src/fixes/missing-localharness/index.e2e.test.ts#L38)   |
| [**Missing Custom System Prompt**](src/fixes/missing-system-prompt/index.ts)                                                      | **Problem**: Stock ACP protocol does not support injecting custom workspace rules, agent personas, or profile system prompts.<br>🔗 [`problem: missing system prompt context`](src/fixes/missing-system-prompt/index.e2e.test.ts#L6)                                                                                                                                                     | Injects client-configured `systemPrompt` (via `_meta.systemPrompt` or nested `_meta.<client>.systemPrompt`) and tool visibility guidance into prompt turns without polluting saved history.<br>🔗 [`solution: prompt injection`](src/fixes/missing-system-prompt/index.e2e.test.ts#L15)                                                            |
| [**Unadvertised Workspace Slash Skills**](src/fixes/missing-slash-skills/index.ts)                                                | **Problem**: Raw ACP only advertises built-in model commands and ignores custom workspace skills defined in `.agents/skills` or `.gemini/skills`.<br>🔗 [`problem: missing slash skills`](src/fixes/missing-slash-skills/index.e2e.test.ts#L40)                                                                                                                                          | Discovers `SKILL.md` files across all configured workspace directories and dynamically augments `available_commands_update`.<br>🔗 [`solution: skill augmentation`](src/fixes/missing-slash-skills/index.e2e.test.ts#L73)                                                                                                                          |
| [**Subagent Deadlock & Hang**](src/fixes/subagent-hang/index.ts)                                                                  | **Problem**: Subprocesses can enter unmonitored hangs or panic (`could not find doneCh for checkpoint`) during background task execution.<br>🔗 [`problem: unmonitored hang`](src/fixes/subagent-hang/index.e2e.test.ts#L7)                                                                                                                                                              | Monitors telemetry activity and stderr panics to trigger process recycling without mutating upstream Python bytecode.<br>🔗 [`solution: hang telemetry recycling`](src/fixes/subagent-hang/index.e2e.test.ts#L22)                                                                                                                                  |
| [**Malformed Stream Syntax & LaTeX**](src/fixes/malformed-stream-syntax/index.ts)                                                 | **Problem**: LLM outputs unquoted node labels with parentheses (`id[Label (Prod)]`) and raw LaTeX math (`\\le`), crashing frontend Mermaid and markdown parsers.<br>🔗 [`problem: syntax normalization`](src/fixes/malformed-stream-syntax/index.e2e.test.ts#L42)                                                                                                                        | Wraps parenthetical labels in quotes `["..."`] and converts LaTeX escapes to clean Unicode characters (`≤`, `→`, `≠`) across streaming chunks.<br>🔗 [`solution: stream sanitizer`](src/fixes/malformed-stream-syntax/index.e2e.test.ts#L42)                                                                                                       |
| [**Active Foreground Turn Collision**](src/fixes/active-turn-collision/index.ts)                                                  | **Problem**: Sending a prompt while the model is executing tool calls either crashes or is rejected with _"A foreground turn is already active"_.<br>🔗 [`problem: foreground active collision`](src/fixes/active-turn-collision/index.e2e.test.ts#L13)                                                                                                                                  | Categorizes mid-turn inputs (side questions, course corrections, or stop requests) with non-destructive steering directives and prompt retries.<br>🔗 [`solution: user steering`](src/fixes/active-turn-collision/index.e2e.test.ts#L26)                                                                                                           |
| [**Interruption Cancellation Leak**](src/fixes/cancellation-leak/index.ts)                                                        | **Problem**: Interrupted turns leak raw internal Go/Python cancellation exception strings (_"context canceledThe request was cancelled by the client."_) directly into assistant message chunks.<br>🔗 [`problem: raw cancellation leak`](src/fixes/cancellation-leak/index.e2e.test.ts#L6)                                                                                              | Drops raw upstream cancellation error chunks so editor chat feeds remain clean on interruption.<br>🔗 [`solution: cancellation drop`](src/fixes/cancellation-leak/index.e2e.test.ts#L11)                                                                                                                                                           |
| [**Stale Ephemeral MCP Endpoints**](src/fixes/stale-mcp-endpoints/index.ts)                                                       | **Problem**: When a hung child process is recycled, resending initial `mcpServers` with outdated localhost ports fails because proxy endpoints have changed.<br>🔗 [`problem: stale proxy port`](src/fixes/stale-mcp-endpoints/index.e2e.test.ts#L20)                                                                                                                                    | Uses `McpProxyPool` to dynamically intercept, remap, and heal MCP tool URLs across process restarts.<br>🔗 [`solution: proxy URL remapping`](src/fixes/stale-mcp-endpoints/index.e2e.test.ts#L20)                                                                                                                                                  |
| [**Orphaned SQLite Checkpoints**](src/fixes/orphaned-checkpoints/index.ts)                                                        | **Problem**: Canceling a turn leaves in-progress checkpoints uncommitted in SQLite, causing fatal panics (_"could not find doneCh for checkpoint"_) on future turns.<br>🔗 [`problem: orphaned checkpoint`](src/fixes/orphaned-checkpoints/index.e2e.test.ts#L11)                                                                                                                        | Scans the session SQLite database on startup and teardown, updating orphaned in-progress checkpoints to `ABORTED` (status 5).<br>🔗 [`solution: checkpoint repair`](src/fixes/orphaned-checkpoints/index.e2e.test.ts#L42)                                                                                                                          |
| [**Out-of-Bounds Generation Metadata**](src/fixes/orphaned-checkpoints/index.ts)                                                  | **Problem**: Canceling or truncating turns leaves orphaned metadata in SQLite referencing future step indices, causing Go executor panics (_"earliest step index is out of bounds"_).<br>🔗 [`problem: out-of-bounds metadata`](src/fixes/orphaned-checkpoints/index.e2e.test.ts#L224)                                                                                                   | Automatically prunes orphaned executor and generation metadata referencing non-existent step indices on prompt and load.<br>🔗 [`solution: metadata pruning`](src/fixes/orphaned-checkpoints/index.e2e.test.ts#L268)                                                                                                                               |
| [**Unscoped Database Corruptions**](src/fixes/orphaned-checkpoints/index.ts)                                                      | **Problem**: Global database repair scans would mutate concurrent session databases across open tabs, corrupting active turns.<br>🔗 [`problem: concurrent tab safety`](src/fixes/orphaned-checkpoints/index.e2e.test.ts#L78)                                                                                                                                                            | Scopes checkpoint repair strictly to the target `sessionId.db`, isolating concurrent editor tabs.<br>🔗 [`solution: scoped session repair`](src/fixes/orphaned-checkpoints/index.e2e.test.ts#L117)                                                                                                                                                 |
| [**Database Concurrency Lockout**](src/fixes/orphaned-checkpoints/index.ts)                                                       | **Problem**: Raw `DatabaseSync` without busy timeout throws `SQLITE_BUSY: database is locked` when reading conversation steps during active writes.<br>🔗 [`problem: raw sqlite busy error`](src/fixes/orphaned-checkpoints/index.ts#L41)                                                                                                                                                | Configures all database connections with `timeout: 2000` to wait out locks during concurrent reads and writes.<br>🔗 [`solution: sqlite timeout wait`](src/fixes/orphaned-checkpoints/index.ts#L41)                                                                                                                                                |
| ~~[**Dropped History Chunks on Load**](src/fixes/dropped-history-chunks/index.ts)~~<br>🎉 **Retired in ACP 1.5.29**               | **Problem**: Legacy `agy_acp_server` dropped thought chains and agent message chunks during `session/load`, loading an incomplete history.<br>🔗 [`verified: upstream fix`](src/fixes/dropped-history-chunks/index.e2e.test.ts#L28)                                                                                                                                                      | **Resolved Upstream by Google in ACP 1.5.29**.<br>Upstream `session/load` now natively replays user messages, thought chains, tool calls, and agent message chunks. Patch retired from defaults so native replay passes through untouched.<br>🔗 [`solution: native replay passthrough`](src/fixes/dropped-history-chunks/index.e2e.test.ts#L57)   |
| [**Noisy WebSocket stderr Logs**](src/fixes/noisy-stderr-logs/index.ts)                                                           | **Problem**: Upstream binary dumps unbuffered `RAW WS MSG:` debug payloads to stderr, flooding editor logs.<br>🔗 [`problem: stderr noise`](src/fixes/noisy-stderr-logs/index.e2e.test.ts#L16)                                                                                                                                                                                           | Filters noisy websocket trace logs from stderr by default, exposing them only when `REFINED_AGY_TRACE=1` is explicitly set.<br>🔗 [`solution: stderr filter`](src/fixes/noisy-stderr-logs/index.e2e.test.ts#L16)                                                                                                                                   |
| [**Flattened Model Variants & Efforts**](src/fixes/flattened-model-efforts/index.ts)                                              | **Problem**: Upstream `models.availableModels` still returns flattened model variants (`gemini-4-neon-high`, `gemini-4-neon-xhigh`, etc.) alongside native `configOptions` (`thought_level` added in ACP 1.5.29).<br>🔗 [`problem: flattened models`](src/fixes/flattened-model-efforts/index.e2e.test.ts#L14)                                                                           | Collapses `models.availableModels` into clean base models, passes native `thought_level` and clean `model` config options through on ACP >= 1.5.29, and adapts composite IDs for legacy servers.<br>🔗 [`solution: model collapse & mapping`](src/fixes/flattened-model-efforts/index.e2e.test.ts#L37)                                             |
| ~~[**Client-Gated Third-Party Models**](src/fixes/gated-third-party-models/index.ts)~~<br>🎉 **Retired in ACP 1.5.29**            | **Problem**: Legacy `agy_acp_server` offered non-Gemini models (Claude, GPT-OSS) only when `initialize` `clientInfo.name` identified Zed, Xcode, or JetBrains.<br>🔗 [`verified: upstream fix`](src/fixes/gated-third-party-models/index.e2e.test.ts#L23)                                                                                                                                | **Resolved Upstream by Google in ACP 1.5.29**.<br>Upstream binary now exposes third-party models (Claude Opus/Sonnet) to all ACP clients regardless of `clientInfo.name`. Patch retired from defaults (kept exported for legacy binaries).<br>🔗 [`solution: native third-party models`](src/fixes/gated-third-party-models/index.e2e.test.ts#L36) |
| [**Non-Canonical Mode ID Rejection**](src/fixes/non-canonical-mode-ids/index.ts)                                                  | **Problem**: Upstream ACP 1.5.29 natively supports `accept-edits` and `plan`, but still rejects `dangerously-skip-permissions` (`-32602 Unknown mode`; legacy <= 1.5.2 also rejected `accept-edits` and `plan`).<br>🔗 [`problem: mode rejection`](src/fixes/non-canonical-mode-ids/index.e2e.test.ts#L15)                                                                               | Tracks `modes.availableModes` per session, passing natively supported modes (`accept-edits`, `plan`, `auto`) through unchanged while mapping `dangerously-skip-permissions` and legacy aliases to the engine's supported mode ID.<br>🔗 [`solution: mode normalization`](src/fixes/non-canonical-mode-ids/index.e2e.test.ts#L33)                   |
| [**Silent Background Task Execution**](src/fixes/silent-background-tasks/index.ts)                                                | **Problem**: Subagents and background tasks execute silently; upstream binary produces no stdout chunks during `STATE_WAITING_FOR_TASKS`, leaving editor UIs frozen.<br>🔗 [`problem: silent background tasks`](src/fixes/silent-background-tasks/index.e2e.test.ts#L6)                                                                                                                  | Synthesizes standard ACP `session/update` plan notifications (`sessionUpdate: "plan"`) tracking active subagent roles and background tasks with live progress and completion.<br>🔗 [`solution: plan synthesis`](src/fixes/silent-background-tasks/index.e2e.test.ts#L12)                                                                          |
| ~~[**Missing Usage & Token Metrics**](src/fixes/missing-usage-metrics/index.ts)~~<br>🎉 **Retired in ACP 1.3.0**                  | **Problem**: Upstream binary never emitted ACP `usage_update` notifications, leaving editor context window meters blank.<br>🔗 [`verified: upstream fix`](src/fixes/missing-usage-metrics/index.e2e.test.ts#L15)                                                                                                                                                                         | **Resolved Upstream by Google in ACP 1.3.0**.<br>Upstream binary now natively emits standard ACP `sessionUpdate: "usage_update"` with `used` and `size` context tokens. Patch retired.<br>🔗 [`solution: native usage passthrough`](src/fixes/missing-usage-metrics/index.e2e.test.ts#L36)                                                         |
| [**Dangling Running Tool Calls**](src/fixes/dangling-tool-calls/index.ts)                                                         | **Problem**: When commands are backgrounded, upstream never emits terminal `tool_call_update` with `status: "completed"`, leaving editor UIs with an infinite active running animation.<br>🔗 [`problem: dangling running tool call`](src/fixes/dangling-tool-calls/index.test.ts#L67)                                                                                                   | Tracks active tool calls and marks backgrounded tools completed immediately, before assistant text streams, and upon turn completion.<br>🔗 [`solution: tool call auto-completion`](src/fixes/dangling-tool-calls/index.test.ts#L79)                                                                                                               |
| [**Interleaved Stream Tool Calls**](src/fixes/interleaved-stream-tool-calls/index.ts)                                             | **Problem**: When background subagents or tasks execute concurrently while an assistant message is streaming, upstream pushes tool calls, plan updates, or notices directly into the middle of text chunks, splitting conversation bubbles and severing Markdown links mid-syntax.<br>🔗 [`problem: stream interleaving`](src/fixes/interleaved-stream-tool-calls/index.e2e.test.ts#L18) | Buffers concurrent tool calls and background plan updates while assistant text is actively streaming, flushing them in sequence upon stream settlement so messages remain continuous and unbroken.<br>🔗 [`solution: tool call stream buffering`](src/fixes/interleaved-stream-tool-calls/index.e2e.test.ts#L61)                                   |
| [**Interactive Question Deadlock**](src/fixes/missing-question-fallback/index.ts)<br>🎉 **`ask_question` resolved in ACP 1.5.29** | **Problem**: In legacy ACP <= 1.5.2, `ask_question` blocked on `session/request_permission` and rejected follow-up chat prompts with _"A foreground turn is already active"_. Upstream ACP 1.5.29 now settles `ask_question` cleanly with `end_turn`.<br>🔗 [`verified: ask_question settled`](src/fixes/missing-question-fallback/index.e2e.test.ts#L16)                                | Retains the permission-unblock safeguard so pending `session/request_permission` modals (e.g. tool approvals) are still auto-cancelled if the user sends a chat prompt or cancel.<br>🔗 [`solution: question & permission unblocking`](src/fixes/missing-question-fallback/index.e2e.test.ts#L42)                                                  |
| [**Premature Empty Turn Stop**](src/fixes/premature-turn-stop/index.ts)                                                           | **Problem**: Upstream binary prematurely concludes prompt turns with empty completions (`stopReason=16`) without emitting assistant message chunks, leaving editor UIs frozen in silence.<br>🔗 [`problem: premature turn termination`](src/fixes/premature-turn-stop/index.test.ts#L88)                                                                                                 | Injects system prompt steering and intercepts empty prompt turn completions to autonomously dispatch self-healing continuation directives without proxy text synthesis.<br>🔗 [`solution: self-healing continuation`](src/fixes/premature-turn-stop/index.test.ts#L131)                                                                            |
| [**Repetitive Tool Calling Loop**](src/fixes/repetitive-tool-loop/index.ts)                                                       | **Problem**: Upstream binary has no loop detector and will execute cyclic or identical tool calls indefinitely, burning thousands of tokens and freezing sessions.<br>🔗 [`problem: repetitive tool loop`](src/fixes/repetitive-tool-loop/index.e2e.test.ts#L25)                                                                                                                         | Tracks tool signatures and resource paths per turn using suffix cycle matching, sending `session/cancel` upstream, auto-completing tools, and steering the model to proceed e2e without polluting chat.<br>🔗 [`solution: loop circuit breaker`](src/fixes/repetitive-tool-loop/index.e2e.test.ts#L81)                                             |
| [**OpenTelemetry GenAI Observability**](src/otel/index.ts)                                                                        | **Problem**: Upstream binary sends no telemetry to external backends; ACP client sessions are completely invisible in observability tools like SigNoz.<br>🔗 [`problem: zero external telemetry`](src/otel/index.test.ts#L118)                                                                                                                                                           | Exports GenAI spans (`chat <model>`, `execute_tool`), `agy.user_prompt`, `agy.agent_response`, and per-turn SQLite token counts over standard background OTLP HTTP/JSON.<br>🔗 [`solution: otlp export`](src/otel/index.e2e.test.ts#L86)                                                                                                           |

## Setup

### Automatic Configuration (Recommended)

Run the one-line setup command to install and configure both Paseo and Zed:

```bash
pnpm add -g @simonepri/refined-antigravity-acp && refined-antigravity-acp setup
```

> [!NOTE]
> **Google Terms of Service**: The setup command checks if Google's official Antigravity ACP binary (`antigravity`) is installed. If missing, it displays a link to the [Google Antigravity Terms of Service](https://antigravity.google/terms) and prompts you to accept them before downloading the binary from Google (`storage.googleapis.com` via the ACP Registry). Pass `-y` (`--yes`) to accept automatically, or `-f` (`--force`) to reinstall/upgrade: `refined-antigravity-acp setup --force --yes`.

To configure a specific editor only:

```bash
refined-antigravity-acp setup paseo   # Configures ~/.paseo/config.json & restarts daemon
refined-antigravity-acp setup zed     # Configures Zed settings.json
```

The setup command resolves your active Node runtime (`process.execPath`) and global CLI path automatically, handles Zed JSONC comments safely, and restarts the Paseo daemon.

---

### Manual Configuration

Install globally:

```bash
pnpm add -g @simonepri/refined-antigravity-acp
```

Locate installed binary paths:

```bash
which node
which refined-antigravity-acp
which pnpm
```

> [!TIP]
> The wrapper downloads the official `antigravity` ACP binary if not already installed locally.

---

### 1. Paseo (ACP Agent Provider)

Register the wrapper in `~/.paseo/config.json` under `agents.providers`:

#### Global Binary (Recommended)

```json
{
  "agents": {
    "providers": {
      "refined-antigravity-acp": {
        "extends": "acp",
        "label": "Antigravity",
        "command": ["<node-path>", "<refined-antigravity-acp-path>"],
        "enabled": true
      }
    }
  }
}
```

> [!NOTE]
> The Paseo daemon runs outside the login shell environment. Providing absolute paths from `which node` and `which refined-antigravity-acp` prevents `env: node: No such file or directory` errors.

#### Zero-Install (pnpm dlx)

```json
{
  "agents": {
    "providers": {
      "refined-antigravity-acp": {
        "extends": "acp",
        "label": "Antigravity",
        "command": ["<pnpm-path>", "dlx", "@simonepri/refined-antigravity-acp"],
        "enabled": true
      }
    }
  }
}
```

Restart the Paseo daemon after modifying `config.json`:

```bash
paseo daemon restart
```

---

### 2. Zed Editor (ACP Agent)

Add `refined-antigravity-acp` to your Zed `settings.json` under `agent.profiles`:

#### Global Binary (Recommended)

```json
{
  "agent": {
    "profiles": {
      "antigravity": {
        "type": "acp",
        "command": "<node-path>",
        "args": ["<refined-antigravity-acp-path>"]
      }
    }
  }
}
```

> [!NOTE]
> Zed launches external agent processes without inheriting shell version manager PATH variables. Explicit paths from `which node` and `which refined-antigravity-acp` ensure reliable execution.

#### Zero-Install (pnpm dlx)

```json
{
  "agent": {
    "profiles": {
      "antigravity": {
        "type": "acp",
        "command": "<pnpm-path>",
        "args": ["dlx", "@simonepri/refined-antigravity-acp"]
      }
    }
  }
}
```

---

### 3. Standalone CLI and Other ACP Editors

Run directly from any terminal or editor speaking standard ACP over stdio:

```bash
refined-antigravity-acp
```

Zero-install alternative: `pnpm dlx @simonepri/refined-antigravity-acp`.

---

## Authentication

Google's ACP server handles authentication directly. On initialization, the server advertises standard ACP `authMethods` (Google OAuth, Gemini Enterprise, Gemini API keys, or Agent Platform).

For OAuth logins, the server runs a local browser login flow and saves credentials to the operating system keychain. The CLI requires no manual authentication step.

---

## Configuration & Environment Variables

| Variable                           | Default                   | Description                                                                                                                                                                                                                                                                                                                                                                                                |
| :--------------------------------- | :------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REFINED_AGY_OFFICIAL_ACP_VERSION` | `1.5.29`                  | Version of the official upstream Google Antigravity ACP binary (`antigravity`, or legacy `agy_acp_server.par` for `<= 1.5.2`) to download if not installed locally. (Falls back to `REFINED_AGY_VERSION` if set).                                                                                                                                                                                          |
| `REFINED_AGY_ACP_BIN`              | Auto-detected             | Custom path to an `antigravity` (or legacy `agy_acp_server.par`) binary.                                                                                                                                                                                                                                                                                                                                   |
| `REFINED_AGY_RECYCLE_TIMEOUT_MS`   | `10000`                   | Timeout (in ms) when respawning and resyncing a replacement process after an upstream Antigravity crash or deadlock (e.g. subagent channel panic). Caps how long internal initialization, session loading, and mode restoration requests can take before retrying.                                                                                                                                         |
| `REFINED_AGY_CLIENT_NAME`          | unset                     | Opt-in. Replaces the `clientInfo.name` this wrapper forwards in ACP `initialize`. Google's binary offers non-Gemini models (Claude, GPT-OSS) only to clients named Zed, Xcode or JetBrains, so `zed` unlocks them for other clients. This works around a deliberate upstream client check: it may stop working in a later release, and you should check that it fits the terms that apply to your account. |
| `REFINED_AGY_TRACE`                | `0`                       | Set to `1` to trace inbound/outbound ACP JSON-RPC message ids to stderr and restore the full upstream debug log (normally filtered).                                                                                                                                                                                                                                                                       |
| `REFINED_AGY_DATA_DIR`             | `~/.refined-antigravity`  | Base directory for the MCP proxy's remembered-port configuration.                                                                                                                                                                                                                                                                                                                                          |
| `OTEL_EXPORTER_OTLP_ENDPOINT`      | unset                     | Opt-in. Target OTLP HTTP base endpoint (e.g. `http://localhost:4318`) for exporting GenAI traces and logs to observability backends like SigNoz. Export is completely disabled when neither this nor `OTEL_LOGS_EXPORTER`/`OTEL_TRACES_EXPORTER` is set.                                                                                                                                                   |
| `OTEL_EXPORTER_OTLP_HEADERS`       | unset                     | Key-value headers sent with OTLP requests, formatted as `key1=value1,key2=value2` (or JSON string). Useful for auth tokens (e.g. SigNoz `signoz-access-token=...`).                                                                                                                                                                                                                                        |
| `OTEL_EXPORTER_OTLP_PROTOCOL`      | `http/json`               | OTLP export protocol format (`http/protobuf`, `http/json`, `grpc`). Refined Antigravity ACP's zero-dependency exporter delivers structured JSON payloads directly over standard OTLP HTTP endpoints.                                                                                                                                                                                                       |
| `OTEL_SERVICE_NAME`                | `refined-antigravity-acp` | Service name reported on GenAI trace spans and log records.                                                                                                                                                                                                                                                                                                                                                |
| `OTEL_RESOURCE_ATTRIBUTES`         | unset                     | Additional resource attributes sent with OTLP payloads formatted as comma-separated key-value pairs (`key1=val1,key2=val2`).                                                                                                                                                                                                                                                                               |
| `OTEL_LOG_USER_PROMPTS`            | `0`                       | Opt-in. When set to `1`, includes prompt text in `agy.user_prompt` log records (truncated safely at 64 KiB). By default, only prompt length is reported for privacy.                                                                                                                                                                                                                                       |
| `OTEL_LOG_ASSISTANT_RESPONSES`     | `0`                       | Opt-in. When set to `1`, includes model response text in `agy.agent_response` log records (truncated safely at 64 KiB). By default, only response length is reported for privacy.                                                                                                                                                                                                                          |

### OpenTelemetry GenAI Observability

Refined Antigravity ACP includes a lightweight, zero-dependency background OpenTelemetry exporter compatible with backends such as SigNoz, Jaeger, and Datadog.

- **GenAI Semantic Conventions**: Each user turn produces a `chat <model>` span (`gen_ai.operation.name: "chat"`) with child spans for every tool call (`execute_tool <name>`).
- **Antigravity CLI Log Events**: Emits `agy.user_prompt` and `agy.agent_response` events matching the Antigravity CLI and Claude Code conventions.
- **Privacy First**: Prompt and response contents are excluded by default unless explicitly enabled via `OTEL_LOG_USER_PROMPTS=1` and `OTEL_LOG_ASSISTANT_RESPONSES=1`. Text is truncated at 64 KiB on valid UTF-8 character boundaries.
- **Zero Overhead & Safety**: Telemetry is dispatched in the background and drops payloads if the collector is unreachable. It never writes to `stdout` (which is strictly reserved for ACP JSON-RPC) and does not block or slow down the editing stream.
- **Token Metrics & Upstream Behavior**: Upstream Google ACP streams report context-window occupancy (`used` and `size`) via `session/update` (`usage_update`), while detailed per-turn token metrics (`promptTokens`, `candidateTokens`, and `cachedTokens`) are persisted in the local session SQLite store (`~/.gemini/antigravity-acp/conversations/<sessionId>.db`). The wrapper extracts and maps per-turn tokens to `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, and `gen_ai.usage.cache_read.input_tokens` on turn completion. When SQLite step metadata is unavailable, only context occupancy is tracked without fabricating artificial token counts.

---

## Protocol Coverage

Refined Antigravity ACP implements the **[Agent Client Protocol (ACP)](https://agentclientprotocol.com)** specification across two layers:

- **Direct Passthrough**: Requests and notifications requiring no modification pass through unchanged: client filesystem operations (`fs/*`), terminals (`terminal/*`), authentication (`authenticate`, `logout`), permission requests (`session/request_permission`), and MCP bridge channels.
- **Hardening and Telemetry**: The wrapper intercepts session methods to prevent deadlocks, repair database state, and synthesize missing ACP notifications (`usage_update` token metrics and `plan` subagent tracking).

> [!NOTE]
> All synthesized and modified messages are verified against the canonical ACP JSON Schema (Draft 2020-12) and type-checked against `@agentclientprotocol/sdk` in [`src/core/acp-conformance.test.ts`](src/core/acp-conformance.test.ts).

> [!IMPORTANT]
> When a process recycle exhausts its attempts the wrapper closes the ACP stream and exits, so the client observes a disconnect and reloads the agent. Every session multiplexed on that agent process restarts with it.

---

## Development

```bash
pnpm install
pnpm run check       # runs format:check, lint, typecheck, and dead-code
pnpm run test        # fast, hermetic unit tests (no auth required)
pnpm run test:e2e    # end-to-end integration tests (requires local agy login)
```

---

## Contributing

Every fix pull request must follow this structure:

1. **Reproduction First (E2E)**: Before writing any fix or changing code, you must first reproduce the issue with an end-to-end test in `src/fixes/<bug-name>/index.e2e.test.ts`. The test must fail against the raw upstream binary (`spawnRawAgy()`) labeled with `problem: <description>`.
2. **Deterministic Over System Prompts**: Prefer programmatic stream transformation, message adaptation, or process supervision over prompt injection. Keep injected system prompts to the absolute minimum necessary; if an issue can be solved deterministically in code without adding or modifying system prompts, that is always preferred.
3. **Directory**: Place the fix in `src/fixes/<bug-name>/`, named after the bug (for example, `dangling-tool-calls`). Do not prefix with issue numbers.
4. **Header**: Add a JSDoc block with `Problem:` and `Solution:` sections at the top of `src/fixes/<bug-name>/index.ts`.
5. **Tests**: Include both an upstream reproduction (`problem: <description>`) and a fix verification (`solution: <description>`) in `src/fixes/<bug-name>/index.e2e.test.ts` (tested against `spawnRawAgy()` vs `spawnWrapped()`), alongside fast hermetic unit tests in `src/fixes/<bug-name>/index.test.ts`.
6. **Exports**: Export the fix from [`src/fixes/index.ts`](src/fixes/index.ts) and register it in [`src/index.ts`](src/index.ts).
7. **Documentation**: Add a row to the table in [`readme.md`](readme.md) linking the fix and tests.
8. **Verification**: Run quality checks before submitting:
   ```bash
   pnpm run check && pnpm run build && pnpm test
   ```

---

## Terms of Service Notice

Google's [Antigravity Additional Terms of Service](https://antigravity.google/terms) restrict using the Service in connection with unauthorized third-party software.

Refined Antigravity ACP operates as a local proxy between ACP clients (Paseo, Zed) and Google's official Antigravity ACP binary (`antigravity acp`, formerly `agy_acp_server`):

- **What it does**: It supervises the local child process to recover from upstream deadlocks and crashes, repairs orphaned SQLite checkpoints, sanitizes streaming Markdown and diagrams, and injects workspace context and slash skills.
- **What it does not do**: It does not make direct calls to Google cloud APIs, does not touch, store, or extract OAuth credentials or API keys, and does not bypass server-side quotas or rate limits.

As with any third-party editor integration for official binaries, please review Google's Terms of Service to ensure your use complies with the policies applicable to your account.

---

## Disclaimer

This is an independent open-source project and is not affiliated with, authorized, or endorsed by Google LLC. "Antigravity", "Gemini", and Google are trademarks of Google LLC.

---

## License

MIT © [Simone Primarosa](https://github.com/simonepri)
