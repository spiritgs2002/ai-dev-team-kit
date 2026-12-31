English | [简体中文](./README.zh-CN.md)

# ai-dev-team-kit

> **Independent Companion Project — Unofficial**
>
> This repository is an independent, community-maintained companion kit designed to work **with** [Paperclip](https://github.com/paperclipai/paperclip) (MIT License). It does **not** fork, modify, or redistribute any Paperclip source code, binaries, or brand assets, and is **not affiliated with, sponsored by, or endorsed by Paperclip Labs, Inc.**
>
> All third-party product names, logos, and trademarks mentioned in this repository (including Paperclip, OpenAI Codex, Google Antigravity, Gemini, Claude, Ollama, Qwen, Feishu/Lark, OpenClaw, n8n, and App Store) are the property of their respective owners and are used strictly for nominative compatibility identification.

A zero-dependency, self-hosted companion kit for running a **6+1 multi-model AI engineering team** on top of [Paperclip](https://github.com/paperclipai/paperclip) — complete with dynamic `S/M/L/XL` model cost routing, bidirectional provider failover with mid-task handoff, 100% offline local Ollama privacy isolation, pluggable IM notifications (Feishu/Lark built-in; Slack/Telegram/Discord/Email via adapter), and an optional App Store review-to-fix automation loop.

---

## Table of Contents

- [Architecture](#architecture)
- [5-Minute Quick Start](#5-minute-quick-start)
- [1. LLM Selection & Self-Service Configuration](#1-llm-selection--self-service-configuration)
  - [1.1 Reference Production Setup vs. Bring Your Own Models](#11-reference-production-setup-vs-bring-your-own-models)
  - [1.2 Replacing with Your Own Providers & API Keys](#12-replacing-with-your-own-providers--api-keys)
  - [1.3 Role-to-Model Mapping & Dynamic S/M/L/XL Cost Routing](#13-role-to-model-mapping--dynamic-smlxl-cost-routing)
  - [1.4 Local Ollama Privacy Offloading (100% Offline)](#14-local-ollama-privacy-offloading-100-offline)
- [2. Platform Configuration (Paperclip + Orchestration + Failover)](#2-platform-configuration-paperclip--orchestration--failover)
  - [2.1 Paperclip Installation & Initialization](#21-paperclip-installation--initialization)
  - [2.2 Importing the 6+1 Role Definitions](#22-importing-the-61-role-definitions)
  - [2.3 Dispatch Queue, Bridge & Single-Flight Safety Wrappers](#23-dispatch-queue-bridge--single-flight-safety-wrappers)
  - [2.4 Bidirectional Failover Watchdog (Enable, Disable & Single-Provider Mode)](#24-bidirectional-failover-watchdog-enable-disable--single-provider-mode)
  - [2.5 macOS launchd Background Services](#25-macos-launchd-background-services)
- [3. Feishu / Lark Complete Configuration Guide](#3-feishu--lark-complete-configuration-guide)
  - [3.1 Create a Self-Built App & Enable Bot](#31-create-a-self-built-app--enable-bot)
  - [3.2 Permissions & Bot Credentials (Feishu CN / Lark Global)](#32-permissions--bot-credentials-feishu-cn--lark-global)
  - [3.3 Long-Connection (WebSocket) & Local Relay](#33-long-connection-websocket--local-relay)
  - [3.4 Group Notifications & File Delivery](#34-group-notifications--file-delivery)
- [4. Replacing Feishu with Other Messaging Channels](#4-replacing-feishu-with-other-messaging-channels)
  - [4.1 Notification Adapter Contract](#41-notification-adapter-contract)
  - [4.2 Slack Adapter](#42-slack-adapter)
  - [4.3 Telegram Adapter](#43-telegram-adapter)
  - [4.4 Discord Adapter](#44-discord-adapter)
  - [4.5 Email Adapter (Resend API / SMTP)](#45-email-adapter-resend-api--smtp)
- [5. Real-World Case Study, Repository Layout, License & Acknowledgements](#5-real-world-case-study-repository-layout-license--acknowledgements)
  - [5.1 Real-World Case Study: 4 Native iOS/macOS Apps Shipped on One Mac mini](#51-real-world-case-study-4-native-iosmacos-apps-shipped-on-one-mac-mini)
  - [5.2 Repository Layout](#52-repository-layout)
  - [5.3 Local Verification Commands](#53-local-verification-commands)
  - [5.4 License](#54-license)
  - [5.5 Acknowledgements & Third-Party License Notices](#55-acknowledgements--third-party-license-notices)

---

## Architecture

```mermaid
flowchart TD
    Owner["Product Owner / IM<br/>(Feishu/Lark or Slack/Telegram/Discord/Email)"]
    ReviewMon["Optional n8n Workflow<br/>(workflows/review-monitor.workflow.json)"]
    Relay["Local Relay & Bridge<br/>(scripts/feishu_relay.py & paperclip-bridge.mjs)"]
    Paperclip["Paperclip Orchestration Hub<br/>(http://127.0.0.1:3100/api)"]

    Owner -->|"Idea / Status"| Relay
    ReviewMon -->|"1-3 Star Review (Bearer Token)"| Relay
    Relay -->|"Create Issue / Privacy Check"| Paperclip

    subgraph CloudPipeline["6-Role Cloud Engineering Pipeline (S/M/L/XL Cost Routing)"]
        CEO["CEO-PM<br/>(PRD & Dispatch)"]
        Arch["Architect<br/>(Design & Scaffold)"]
        FS["Fullstack-Engineer<br/>(Core Logic & Unit Tests)"]
        UI["antigravity<br/>(UI/UX Polish & Deep Debug)"]
        QA["QA-Reviewer<br/>(Cross-Model Build/Test/Curl)"]
        Ops["DevOps-Deployer<br/>(Release & HTTP 200 Check)"]
        CEO --> Arch --> FS --> UI --> QA --> Ops
    end

    subgraph Failover["Bidirectional Hot-Standby Failover"]
        WD["provider-failover-watchdog.mjs<br/>+ failover-handoff.mjs"]
        Agy["Antigravity Gemini CLI<br/>(run-antigravity-agent.mjs)"]
        Codex["OpenAI Codex CLI<br/>(codex-safe-wrapper.mjs)"]
        WD <-->|"429/Timeout/Breaker Relay"| Agy
        WD <-->|"Workspace-Wins Handoff"| Codex
    end

    subgraph LocalPrivacy["100% Offline Privacy Lane (Zero Cloud Egress)"]
        PrivAgent["Local-Privacy-32B<br/>(run-local-ollama-agent.mjs)"]
        Ollama["Local Ollama Loopback<br/>(127.0.0.1:11434 / qwen3:32b)"]
        PrivOut[".state/private/ (chmod 600)"]
        PrivAgent --> Ollama --> PrivOut
    end

    Paperclip -->|"Standard Tasks"| CloudPipeline
    Paperclip -->|"Privacy / [LOCAL] Tasks"| PrivAgent
    CloudPipeline <--> Failover
    Ops -->|"Milestone Alerts (notify-feishu.mjs / IM_ADAPTER)"| Owner
```

---

## 5-Minute Quick Start

### Prerequisites

- **Node.js 24.2+** (uses built-in `node:test`, `--env-file`, `fetch`, and `openAsBlob`; **zero npm dependencies required**)
- **Python 3.10+** (standard library only for `scripts/feishu_relay.py`; **zero PyPI dependencies required**)
- **Paperclip** installed independently via `npx paperclipai@latest`
- At least one authenticated LLM CLI or API key (see [Section 1](#1-llm-selection--self-service-configuration))
- *(Optional)* **Ollama** for 100% offline privacy tasks, **n8n** for App Store review monitoring, and **macOS `launchd`** for background daemons

### Setup Steps

1. **Install and initialize upstream Paperclip** in a separate terminal:
   ```sh
   npx paperclipai@latest onboard
   ```

2. **Configure environment variables** in this directory with strict file permissions:
   ```sh
   umask 077
   cp -n .env.example .env
   chmod 600 .env
   ```
   Edit `.env` to set `AUTODEV_WORKSPACE`, `PAPERCLIP_API_URL`, `PAPERCLIP_COMPANY_ID`, `PAPERCLIP_API_KEY`, `PAPERCLIP_CEO_ID`, and only the optional integrations you need.

3. **Run local validation & unit tests** (works offline before connecting any external service):
   ```sh
   npm run build && npm test
   ```

4. **Verify Paperclip connectivity**:
   ```sh
   node --env-file=.env scripts/paperclip-bridge.mjs status
   ```

> **Environment Tip:** Node's `--env-file=.env` does not override variables already exported in your shell. For Python or Bash scripts, load `.env` in a clean shell with `set -a; source ./.env; set +a`. Never commit `.env` or share secrets in issue comments.

---

## 1. LLM Selection & Self-Service Configuration

### 1.1 Reference Production Setup vs. Bring Your Own Models

> **Transparency Note:** The reference production setup in this kit uses **two primary cloud providers** — **Google Antigravity (Gemini)** and **OpenAI Codex** — plus an optional local **Ollama** runner (`qwen3:32b`). That reflects the exact two cloud providers used in our own production environment; **it is not a hard requirement**.

Every orchestration primitive in this repository communicates with Paperclip through standard REST endpoints and process/CLI adapters. You can run:
- **Any single cloud provider** (e.g., Anthropic Claude only, OpenAI only, Gemini only, or OpenRouter) with failover disabled;
- **Any dual-provider pair** of your choice by updating the adapter definitions and `ROLE_PROFILES`;
- **Hybrid cloud + local Ollama** for strict privacy workloads.

### 1.2 Replacing with Your Own Providers & API Keys

Depending on which provider you prefer, configure each Paperclip agent using one of the following patterns:

| Target Provider | Recommended Integration Path | Key Environment Variables |
| :--- | :--- | :--- |
| **Anthropic Claude** | Use Paperclip's built-in Claude Code CLI adapter (`claude_local`) or a process wrapper calling Anthropic Messages API | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` |
| **OpenAI API / Codex** | Use `codex_local` with `scripts/codex-safe-wrapper.mjs` (for Codex CLI) or a custom process runner calling `/v1/responses` or `/v1/chat/completions` | `OPENAI_API_KEY`, `CODEX_BIN` |
| **Google Gemini API / Antigravity** | Use `scripts/run-antigravity-agent.mjs` (for `agy` CLI) or call Gemini REST API (`generativelanguage.googleapis.com`) | `GEMINI_API_KEY` or `AGY_BIN` / `AGY_MODEL` |
| **OpenRouter / Any OpenAI-Compatible API** | Use a lightweight Node.js process runner (template below) pointing to your provider's base URL | `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` |

#### Minimal Drop-In Runner for OpenRouter / OpenAI-Compatible APIs

If you do not use `agy` or `codex`, create a custom runner (e.g., `scripts/run-openai-compat-agent.mjs`) following the exact Paperclip context-loading pattern in `scripts/run-local-ollama-agent.mjs`, and register it as a Paperclip `process` adapter:

```js
// Example: calling OpenRouter, OpenAI, Gemini OpenAI-compat, DeepSeek, or Together API
const res = await fetch(`${process.env.LLM_BASE_URL}/chat/completions`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${process.env.LLM_API_KEY}`,
  },
  body: JSON.stringify({
    model: process.env.LLM_MODEL, // e.g. "anthropic/claude-sonnet-4" or "openai/gpt-4.1"
    messages: [
      { role: "system", content: roleInstructionsMarkdown },
      { role: "user", content: issueContextPrompt },
    ],
  }),
});
```

Then configure your Paperclip agent's `adapterType` as `"process"` with `command: "node"` and `args: ["/abs/path/to/scripts/run-openai-compat-agent.mjs"]`, injecting `LLM_BASE_URL`, `LLM_API_KEY`, and `LLM_MODEL` via Paperclip Secrets or `.env`.

### 1.3 Role-to-Model Mapping & Dynamic S/M/L/XL Cost Routing

Team governance and role-to-model assignments live in three places:

1. **Team Charter (`AGENTS.md`) & Role Prompts (`agents/*.md`)**: Defines the responsibilities, handoff boundaries, and notification rules for all 6+1 roles.
2. **Dynamic Complexity Router (`scripts/route-model.mjs`)**: Before assigning a subtask, `CEO-PM` evaluates task difficulty (`S`, `M`, `L`, or `XL`) and switches the target agent's model & reasoning depth via Paperclip's `PATCH /api/agents/:id` endpoint:
   ```sh
   node --env-file=.env scripts/route-model.mjs Fullstack-Engineer L "multi-module API refactor"
   node --env-file=.env scripts/route-model.mjs DevOps-Deployer S "local port deployment"
   ```
   Default `TIER_MAP` in `scripts/route-model.mjs` (replace these model IDs with the exact models available on your account/CLI):

   | Tier | Typical Scope | Default `codex_local` Profile | Default `antigravity` Profile |
   | :---: | :--- | :--- | :--- |
   | **`S`** | Copy tweaks, tiny config fixes, routine local deploy | Lightweight model (`reasoning: low`) | Fast/light tier (`gemini-helium-medium`) |
   | **`M`** | Standard features, routine UI/UX polish, standard QA | Standard model (`reasoning: medium`) | Standard tier (`gemini-4-neon-medium`) |
   | **`L`** | System architecture, complex fullstack/API, deep QA audit | Frontier coding model (`reasoning: low`) | High reasoning tier (`gemini-4-neon-high`) |
   | **`XL`** | Stubborn bugs (>= 2 QA bounces), deep refactors | Frontier coding model (`reasoning: medium`) | Max reasoning tier (`gemini-4-neon-xhigh`) |

   > **Important:** Always verify model slugs in `TIER_MAP` (`scripts/route-model.mjs`) and `ROLE_PROFILES` (`scripts/provider-failover-watchdog.mjs`) against your installed CLI or provider catalog before enabling automated routing or failover.
3. **Failover Role Matrix (`ROLE_PROFILES` in `scripts/provider-failover-watchdog.mjs`)**: Maps each role's `primary` provider, `fallbackOrder`, and per-provider model config. Edit `ROLE_PROFILES` to match your own model names and fallback preferences.

### 1.4 Local Ollama Privacy Offloading (100% Offline)

Sensitive tasks (PII, academic/HR records, financial data, credentials, private documents) are strictly isolated from cloud models via `Local-Privacy-32B` (`scripts/run-local-ollama-agent.mjs` + `agents/Local-Privacy-32B.md`).

1. **Install Ollama and pull your local model** before going offline:
   ```sh
   ollama pull qwen3:32b
   ```
   To swap to a different local model (e.g., for smaller RAM footprints), pull your preferred model and update `.env`:
   ```env
   OLLAMA_BASE_URL=http://127.0.0.1:11434
   OLLAMA_MODEL=qwen2.5-coder:14b
   OLLAMA_NO_CLOUD=1
   ```
   *(Both `OLLAMA_BASE_URL` and legacy `OLLAMA_URL` are supported by `scripts/run-local-ollama-agent.mjs`.)*

2. **Enforced Privacy Redlines (Built Into Code)**:
   - **Loopback-Only Endpoints**: `scripts/config.mjs` (`local()`) rejects any non-loopback or non-`http:` URL for both `OLLAMA_BASE_URL` and `PAPERCLIP_API_URL` when running privacy tasks.
   - **Cloud Model Guard**: `scripts/run-local-ollama-agent.mjs` aborts immediately if `OLLAMA_MODEL` matches `/cloud/i`, and `scripts/route-model.mjs` refuses to apply cloud routing to `Local-Privacy-32B`.
   - **Excluded from Cloud Failover**: `Local-Privacy-32B` is intentionally excluded from `ROLE_PROFILES` in `provider-failover-watchdog.mjs` — it will **never** fail over to a cloud provider.
   - **Local-Only Output**: Inference output is written exclusively to `.state/private/<issueId>-<timestamp>.md` with `0700` directory / `0600` file permissions. Only the local file reference is posted to the Paperclip issue comment.
   - **Operational Best Practice**: Set `OLLAMA_NO_CLOUD=1` on the Ollama daemon, never paste raw PII into cloud IM chats or CLI arguments, and run a dedicated local Paperclip instance with restricted network access for regulated data.

---

## 2. Platform Configuration (Paperclip + Orchestration + Failover)

### 2.1 Paperclip Installation & Initialization

1. **Install & onboard upstream Paperclip**:
   ```sh
   npx paperclipai@latest onboard
   ```
   By default, Paperclip serves its local REST API at `http://127.0.0.1:3100/api`.
2. **Create a Company and retrieve IDs / API Key** from the Paperclip UI or API:
   - `PAPERCLIP_API_URL=http://127.0.0.1:3100`
   - `PAPERCLIP_COMPANY_ID=<your-company-uuid>`
   - `PAPERCLIP_API_KEY=<your-bearer-token-if-auth-enabled>`
3. **Record special agent IDs** in `.env` after creating the agents below:
   - `PAPERCLIP_CEO_ID=<CEO-PM agent UUID>` (default dispatch target for `paperclip-bridge.mjs` and `feishu_relay.py`)
   - `PAPERCLIP_LOCAL_PRIVACY_ID=<Local-Privacy-32B agent UUID>` (privacy dispatch target)

### 2.2 Importing the 6+1 Role Definitions

Create the seven named agents in Paperclip and point each agent to its corresponding Markdown instruction file under `agents/` (using `AGENTS.md` as your workspace-level team charter):

| Agent Name | Role & Pipeline Stage | Instruction File | Reference Adapter Configuration |
| :--- | :--- | :--- | :--- |
| **`CEO-PM`** | PRD authoring, task decomposition, `S/M/L/XL` routing, milestone reporting | `agents/CEO-PM.md` | `process` -> `node .../scripts/run-antigravity-agent.mjs` |
| **`Architect`** | `docs/ARCHITECTURE.md`, minimal YAGNI stack selection & project scaffold | `agents/Architect.md` | `process` -> `node .../scripts/run-antigravity-agent.mjs` |
| **`Fullstack-Engineer`** | Core business logic, backend APIs, persistence, unit tests | `agents/Fullstack-Engineer.md` | `codex_local` -> `.../scripts/codex-safe-wrapper.mjs` |
| **`antigravity`** | Frontend UI/UX polish, responsive layout, complex visualization & deep debugging | `agents/antigravity.md` | `process` -> `node .../scripts/run-antigravity-agent.mjs` |
| **`QA-Reviewer`** | Cross-model independent verification (`build`, `test`, live `curl` probes) -> `QA_PASS` | `agents/QA-Reviewer.md` | `process` -> `node .../scripts/run-antigravity-agent.mjs` |
| **`DevOps-Deployer`** | Production build, Git commit, local daemon/cloud deploy & HTTP 200 verification | `agents/DevOps-Deployer.md` | `codex_local` -> `.../scripts/codex-safe-wrapper.mjs` |
| **`Local-Privacy-32B`** | 100% offline sensitive data processing & redaction (no cloud fallback) | `agents/Local-Privacy-32B.md` | `process` -> `node .../scripts/run-local-ollama-agent.mjs` |

For `process` agents using `scripts/run-antigravity-agent.mjs`, set per-agent environment variables in Paperclip's `adapterConfig.env`:
- `AGENT_ROLE_LABEL`: e.g., `CEO-PM`, `Architect`, `QA-Reviewer`, or `antigravity`
- `AGENT_INSTRUCTIONS_PATH`: absolute path to `agents/<Role>.md`
- `AGY_MODEL` (and optional `AGY_MODEL_PINNED` to disable auto-tiering for fixed roles)

> **Language Note:** The included `agents/*.md` and `AGENTS.md` role prompts are written in Chinese (matching our battle-tested production prompts). You can translate or tailor them into English or any other language without changing any script.

### 2.3 Dispatch Queue, Bridge & Single-Flight Safety Wrappers

- **Submitting tasks & checking status (`scripts/paperclip-bridge.mjs`)**:
  ```sh
  # Submit a standard project idea to CEO-PM
  node --env-file=.env scripts/paperclip-bridge.mjs submit-idea "Build a lightweight Markdown invoice generator"

  # Prefix with [LOCAL] (or privacy keywords) to route directly to Local-Privacy-32B
  node --env-file=.env scripts/paperclip-bridge.mjs submit-idea "[LOCAL] Mask phone numbers in local CSV"

  # Inspect all agents and the 10 most recent issues
  node --env-file=.env scripts/paperclip-bridge.mjs status
  ```
- **Single-Flight Lock, Pacing & Circuit Breaker**:
  - `scripts/codex-safe-wrapper.mjs` and `scripts/run-antigravity-agent.mjs` enforce a **global single-flight lock** (`.state/pacing/*.lock`), a **randomized 35–65s inter-run pacing gap**, and a **consecutive-failure circuit breaker** (2 consecutive failures -> 15-minute cooldown) to prevent burst rate-limiting and runaway retry loops.
  - `scripts/run-antigravity-agent.mjs` performs a **zero-cost heartbeat skip** when an agent has no actionable issues, and automatically injects any active failover handoff envelope before invoking the model.
- **Optional OpenClaw Skill**: `skills/paperclip-autodev/SKILL.md` exposes `submit-idea` and `status` cleanly for OpenClaw-driven chat workflows.

### 2.4 Bidirectional Failover Watchdog (Enable, Disable & Single-Provider Mode)

`scripts/provider-failover-watchdog.mjs` + `scripts/failover-handoff.mjs` provide unattended **bidirectional hot-standby failover** with mid-task context relay:

- **Smart Failure Classification (`classifyFailure`)**:
  - **Switchable faults** (trigger immediate fallback + cooldown): HTTP 429 / quota (`hard_rate_limit`), 503/529 (`overload`), 401/expired login (`auth_expired`), `timed_out` (`timeout`), wrapper breaker (`circuit_breaker`), or consecutive generic failures.
  - **Non-switchable `stay` faults** (never waste fallback quota): `context_overflow`, `policy_refusal`, `invalid_request` (HTTP 400), and `local_env` (missing workdir / user cancelled).
- **Mid-Task Context Continuity**:
  - **Workspace-Wins Rule**: Tells the incoming provider to inspect actual workspace files and git diff as the source of truth rather than trusting stale assumptions.
  - **Structured Handoff Budget**: Caps handoff comments at 8,000 characters (`MAX_HANDOFF_CHARS`), posts idempotent comments tagged with `<!-- handoff-key: ... -->`, and enforces a **loop guard** (default max 4 handoffs per issue in 2 hours).
  - **Peek-then-Consume + Atomic Writes**: Local handoff envelopes (`.state/handoffs/`) are written via temp-file `renameSync` and only marked consumed once the fallback run succeeds.
  - **Strict Serial Wake Queue**: Re-wakes at most one agent per cycle and only when no other agent is currently `running`.
  - **Alert Hygiene**: Hard failovers send timestamped alerts (with 2-hour dedupe and recovery closure notices); soft 5-hour budget-estimate offloads run silently.

#### Useful Watchdog CLI Commands

```sh
# Inspect 5h usage, cooldowns, active overrides, and pending wake queue
node --env-file=.env scripts/provider-failover-watchdog.mjs status

# Dry-run / simulate a provider 429 limit without waking agents
node --env-file=.env scripts/provider-failover-watchdog.mjs simulate-limit codex 15 --no-wake

# Simulate a mid-task handoff for a specific Paperclip issue UUID
node --env-file=.env scripts/provider-failover-watchdog.mjs simulate-handoff codex <issue-uuid> 10 --no-wake

# Clear cooldowns and restore all agents back to their primary provider
node --env-file=.env scripts/provider-failover-watchdog.mjs restore
```

#### How to Turn Off Failover (or Run Single-Provider Mode)

If you only have **one LLM provider** (or prefer manual provider control):
1. Set `FAILOVER_ENABLED=false` in `.env` (or create `.state/provider-failover-config.json` with `{"enabled": false}`), **and**
2. Do **not** install or load `templates/launchd/com.autodev.provider-failover.plist`.
3. Configure all 6 cloud roles in Paperclip to use your single provider/adapter. All other scripts (`paperclip-bridge.mjs`, `route-model.mjs`, `notify-feishu.mjs`, `run-local-ollama-agent.mjs`) work independently without failover.

### 2.5 macOS `launchd` Background Services

Four sanitized plist templates are provided under `templates/launchd/`:

| Template File | Label | Schedule | Purpose |
| :--- | :--- | :--- | :--- |
| `templates/launchd/com.example.paperclip-local.plist` | `com.example.paperclip-local` | `KeepAlive` | Runs `paperclipai run --instance default` locally *(optional: you can also let the official `npx paperclipai@latest onboard` wizard generate and manage the Paperclip service for you)* |
| `templates/launchd/com.autodev.provider-failover.plist` | `com.autodev.provider-failover` | Every 120s | Runs `scripts/provider-failover-watchdog.mjs` |
| `templates/launchd/com.autodev.feishu-relay.plist` | `com.autodev.feishu-relay` | `KeepAlive` | Runs `scripts/feishu_relay.py` on `127.0.0.1:8080` |
| `templates/launchd/com.autodev.feishu-watchdog.plist` | `com.autodev.feishu-watchdog` | Every 60s | Runs `scripts/feishu-watchdog.sh` (only if using OpenClaw Feishu channel) |

Before installing a template, replace `/path/to/workspace` and `/Users/yourname` in a copy, verify syntax, and load via `launchctl`:

```sh
job=com.autodev.provider-failover.plist
plutil -lint "templates/launchd/$job"
install -m 600 "templates/launchd/$job" "$HOME/Library/LaunchAgents/$job"
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/$job"
```

> **Security Note:** Limit each daemon's env file to only the secrets that specific process needs, and avoid running duplicate Paperclip server instances or duplicate `launchd` labels.

---

## 3. Feishu / Lark Complete Configuration Guide

This kit supports both **Feishu (China, `open.feishu.cn`)** and **Lark (International, `open.larksuite.com`)** out of the box via zero-dependency REST calls (`scripts/feishu.mjs`).

### 3.1 Create a Self-Built App & Enable Bot

1. Sign in to the [Feishu Open Platform](https://open.feishu.cn/) (China) or [Lark Open Platform](https://open.larksuite.com/) (International).
2. Click **Create Custom App** (Enterprise Self-Built App / 企业自建应用), give it a name (e.g., `AI Dev Team Bot`), and open the app console.
3. Under **Add Features**, enable **Bot** (机器人).

### 3.2 Permissions & Bot Credentials (Feishu CN / Lark Global)

1. Under **Permissions & Scopes**, enable at least:
   - `im:message` / `im:message:send_as_bot` (send text & card messages as bot)
   - `im:resource` (upload files for `scripts/send-feishu-file.mjs`)
   - `im:chat:readonly` (optional, for looking up group `chat_id`)
2. Under **Version Management & Release**, create a version and publish it to your workspace/org.
3. Copy **App ID** and **App Secret** from **Credentials & Basic Info** into `.env`:
   ```env
   # Feishu (China)
   FEISHU_APP_ID=cli_xxxxxxxxxxxxxxxx
   FEISHU_APP_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
   FEISHU_BASE_URL=https://open.feishu.cn
   FEISHU_REGION=cn

   # For Lark International, use instead:
   # FEISHU_BASE_URL=https://open.larksuite.com
   # FEISHU_REGION=global
   ```
   *(If `FEISHU_BASE_URL` is set, it takes precedence and must use `https:`; otherwise `FEISHU_REGION=global` selects `https://open.larksuite.com` and `cn` selects `https://open.feishu.cn`.)*

### 3.3 Long-Connection (WebSocket) & Local Relay

1. **Feishu Long-Connection (WebSocket) for Inbound Chat**:
   - In the Feishu/Lark console under **Events & Callbacks -> Event Configuration**, choose **Receive events through persistent connection (WebSocket)** — no public webhook IP or reverse proxy required.
   - Subscribe to `im.message.receive_v1` if you connect an inbound chat gateway (such as OpenClaw).
   - If you run OpenClaw's Feishu channel, enable `scripts/feishu-watchdog.sh` (via `templates/launchd/com.autodev.feishu-watchdog.plist`) to detect disconnects every 60 seconds and automatically restart the gateway daemon.
2. **Local HTTP Relay (`scripts/feishu_relay.py`)**:
   - Bridges external local automations (like `workflows/review-monitor.workflow.json` in n8n) to Paperclip and notifications without exposing Paperclip or Feishu credentials to third-party workflows.
   - Generate a strong Bearer token and configure `.env`:
     ```sh
     openssl rand -hex 32
     ```
     ```env
     RELAY_HOST=127.0.0.1
     RELAY_PORT=8080
     RELAY_URL=http://127.0.0.1:8080
     RELAY_TOKEN=<your-generated-hex-token>
     ```
   - Start the relay locally:
     ```sh
     set -a; source ./.env; set +a
     python3 scripts/feishu_relay.py
     ```
   - Supported authenticated routes (`Authorization: Bearer $RELAY_TOKEN`, max body 64 KB):
     - `POST /task` with `{"title": "...", "body": "..."}` -> creates a high-priority Paperclip issue assigned to `PAPERCLIP_CEO_ID`.
     - `POST /feishu` with `{"subject": "...", "text": "..."}` -> dispatches a notification via `scripts/notify-feishu.mjs` (which also honors `IM_ADAPTER` if you replaced Feishu).

### 3.4 Group Notifications & File Delivery

1. Add your bot to your target Feishu/Lark group chat (or DM the bot directly).
2. Obtain the group `chat_id` (`oc_...`) or user `open_id` (`ou_...`) and set it in `.env`:
   ```env
   FEISHU_CHAT_ID=oc_xxxxxxxxxxxxxxxxxxxxxxxx
   # FEISHU_RECEIVE_ID is also accepted (either oc_... for group chat or ou_... for direct user message)
   ```
   `scripts/feishu.mjs` automatically detects `oc_` as `receive_id_type=chat_id` and any other ID as `receive_id_type=open_id`.
3. **Test text and file delivery**:
   ```sh
   # Send a milestone notification
   node --env-file=.env scripts/notify-feishu.mjs "Deployment Ready" "Staging service passed HTTP 200 verification."

   # Upload and send a report/artifact file
   node --env-file=.env scripts/send-feishu-file.mjs ./docs/release-notes.md
   ```

---

## 4. Replacing Feishu with Other Messaging Channels

### 4.1 Notification Adapter Contract

You do **not** need to use Feishu/Lark. Every milestone notification, failover alert, and relay alert goes through `scripts/notify-feishu.mjs`, which implements a clean, language-agnostic plug-in contract:

- **Built-in behavior (`IM_ADAPTER` unset)**: Calls `scripts/feishu.mjs` using `FEISHU_APP_ID`, `FEISHU_APP_SECRET`, `FEISHU_BASE_URL`/`FEISHU_REGION`, and `FEISHU_CHAT_ID`/`FEISHU_RECEIVE_ID`.
- **Custom adapter (`IM_ADAPTER=/abs/path/to/your-adapter`)**:
  - `scripts/notify-feishu.mjs` spawns your executable with `shell: false` and a 12-second timeout.
  - Passes a UTF-8 JSON object on **`stdin`**:
    ```json
    {"title": "Milestone Title", "body": "Detailed message body"}
    ```
  - Exit code **`0`** signals success; any non-zero exit code raises an error.

Make your adapter executable (`chmod +x /path/to/adapter.mjs`) and point `.env` to it:

```env
IM_ADAPTER=/abs/path/to/workspace/scripts/adapters/notify-slack.mjs
```

Below are minimal, zero-dependency adapters (Node.js 24+ / Python 3 stdlib) for **Slack**, **Telegram**, **Discord**, and **Email**.

### 4.2 Slack Adapter

**Environment variables (`.env`)**:
```env
IM_ADAPTER=/abs/path/to/workspace/scripts/adapters/notify-slack.mjs
SLACK_WEBHOOK_URL=https://hooks.slack.com/services/<TEAM_ID>/<CHANNEL_ID>/<WEBHOOK_TOKEN>
# Alternative (Bot Token mode): SLACK_BOT_TOKEN=xoxb-... and SLACK_CHANNEL_ID=C0123456789
```

**Minimal adapter (`scripts/adapters/notify-slack.mjs`)**:
```js
#!/usr/bin/env node
import fs from "node:fs";

const { title, body } = JSON.parse(fs.readFileSync(0, "utf8"));
const text = `*${title}*\n${body}`;

const res = process.env.SLACK_WEBHOOK_URL
  ? await fetch(process.env.SLACK_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    })
  : await fetch("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${process.env.SLACK_BOT_TOKEN}`,
      },
      body: JSON.stringify({ channel: process.env.SLACK_CHANNEL_ID, text }),
    });

if (!res.ok) process.exit(1);
```

### 4.3 Telegram Adapter

**Environment variables (`.env`)**:
```env
IM_ADAPTER=/abs/path/to/workspace/scripts/adapters/notify-telegram.mjs
TELEGRAM_BOT_TOKEN=123456789:AAxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TELEGRAM_CHAT_ID=-1001234567890
```

**Minimal adapter (`scripts/adapters/notify-telegram.mjs`)**:
```js
#!/usr/bin/env node
import fs from "node:fs";

const { title, body } = JSON.parse(fs.readFileSync(0, "utf8"));
const url = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`;
const res = await fetch(url, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    chat_id: process.env.TELEGRAM_CHAT_ID,
    text: `${title}\n\n${body}`,
    disable_web_page_preview: true,
  }),
});
if (!res.ok) process.exit(1);
```

### 4.4 Discord Adapter

**Environment variables (`.env`)**:
```env
IM_ADAPTER=/abs/path/to/workspace/scripts/adapters/notify-discord.mjs
DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/000000000000000000/xxxxxxxxxxxxxxxxxxxx
```

**Minimal adapter (`scripts/adapters/notify-discord.mjs`)**:
```js
#!/usr/bin/env node
import fs from "node:fs";

const { title, body } = JSON.parse(fs.readFileSync(0, "utf8"));
const content = `**${title}**\n${body}`.slice(0, 1990);
const res = await fetch(process.env.DISCORD_WEBHOOK_URL, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ content }),
});
if (!res.ok) process.exit(1);
```

### 4.5 Email Adapter (Resend API / SMTP)

**Option A — Resend HTTP API (`.env`)**:
```env
IM_ADAPTER=/abs/path/to/workspace/scripts/adapters/notify-email-resend.mjs
RESEND_API_KEY=re_xxxxxxxxxxxxxxxxxxxxxxxx
EMAIL_FROM=ai-team@example.com
EMAIL_TO=owner@example.com
```

```js
#!/usr/bin/env node
import fs from "node:fs";

const { title, body } = JSON.parse(fs.readFileSync(0, "utf8"));
const res = await fetch("https://api.resend.com/emails", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${process.env.RESEND_API_KEY}`,
  },
  body: JSON.stringify({
    from: process.env.EMAIL_FROM,
    to: [process.env.EMAIL_TO],
    subject: `[ai-dev-team-kit] ${title}`,
    text: body,
  }),
});
if (!res.ok) process.exit(1);
```

**Option B — Standard SMTP (Python stdlib, zero external packages)**:
```env
IM_ADAPTER=/abs/path/to/workspace/scripts/adapters/notify-email-smtp.py
SMTP_HOST=smtp.example.com
SMTP_PORT=465
SMTP_USER=bot@example.com
SMTP_PASS=app-specific-password
EMAIL_TO=owner@example.com
```

```python
#!/usr/bin/env python3
import json, os, smtplib, sys
from email.message import EmailMessage

data = json.load(sys.stdin)
msg = EmailMessage()
msg["Subject"] = f"[ai-dev-team-kit] {data['title']}"
msg["From"] = os.environ["SMTP_USER"]
msg["To"] = os.environ["EMAIL_TO"]
msg.set_content(data["body"])

with smtplib.SMTP_SSL(os.environ["SMTP_HOST"], int(os.environ.get("SMTP_PORT", "465")), timeout=10) as s:
    s.login(os.environ["SMTP_USER"], os.environ["SMTP_PASS"])
    s.send_message(msg)
```

---

## 5. Real-World Case Study, Repository Layout, License & Acknowledgements

### 5.1 Real-World Case Study: 4 Native iOS/macOS Apps Shipped on One Mac mini

This exact 6+1 team workflow was battle-tested in production on a **single Mac mini**, taking **4 native iOS/macOS utility & consumer apps** from initial one-sentence ideas all the way through architecture, implementation, UI/UX polish, automated test suites, release-kit preparation, and App Store launch:

| Production Stage | How the 6+1 Team Operated | Operational Impact |
| :--- | :--- | :--- |
| **1. Scoping & Architecture** | `CEO-PM` drafted concise YAGNI PRDs (`docs/PRD.md`); `Architect` produced `docs/ARCHITECTURE.md` and minimal runnable scaffolds. | Eliminated scope creep and over-engineering before writing feature code. |
| **2. Core Build + UI/UX Split** | `Fullstack-Engineer` implemented core models, persistence, and unit tests (`40+` unit tests per app); `antigravity` refined visual hierarchy, dark/light palettes, empty/error states, and responsive layouts without breaking test hooks. | Clean separation of concerns; visual polish no longer regressed core business logic. |
| **3. Cross-Model Independent QA** | `QA-Reviewer` ran on a different model family than core coding, executing real `build`, `test`, and live endpoint probes and rejecting P0/P1 defects until `QA_PASS`. | Caught edge-case regressions and incomplete error paths that single-model self-review missed. |
| **4. Unattended Night-Shift Continuity** | `provider-failover-watchdog.mjs` + `failover-handoff.mjs` automatically relayed tasks across providers on 429/timeout faults with single-flight pacing (`35-65s` jitter) and loop guards. | Multi-hour release pipelines continued smoothly through provider rate-limit windows without duplicate issues or manual babysitting. |
| **5. Cost & Alert Discipline** | `route-model.mjs` dynamically scaled tasks across `S/M/L/XL` tiers; notifications fired only on three milestones (`ARCH_READY`, `QA_PASS`, `DEPLOYED`) and real hard failovers. | Reduced frontier-model spend on routine ops while keeping owner signal-to-noise ratio high. |
| **6. Post-Launch Maintenance Loop** | `workflows/review-monitor.workflow.json` (n8n) polled App Store reviews every 6 hours, deduplicated 1–3 star feedback, and dispatched investigation issues through `scripts/feishu_relay.py` while keeping App Store submission behind mandatory human approval. | Turned user bug reports into verified fix PRs/builds automatically without risking unauthorized releases. |

### 5.2 Repository Layout

```text
ai-dev-team-kit/
├── AGENTS.md                                       # 6+1 team charter & notification policy
├── LICENSE                                         # MIT License
├── README.md                                       # English guide (primary)
├── README.zh-CN.md                                 # Simplified Chinese guide (synchronized)
├── .env.example                                    # Sanitized configuration template
├── package.json                                    # Zero-dependency build/test scripts
├── agents/                                         # Role instructions for all 7 agents
│   ├── CEO-PM.md
│   ├── Architect.md
│   ├── Fullstack-Engineer.md
│   ├── antigravity.md
│   ├── QA-Reviewer.md
│   ├── DevOps-Deployer.md
│   └── Local-Privacy-32B.md
├── scripts/                                        # Zero-dependency Node.js / Python / Bash tooling
│   ├── config.mjs                                  # Workspace & loopback URL validators
│   ├── paperclip-bridge.mjs                        # Task submission & status CLI
│   ├── route-model.mjs                             # Dynamic S/M/L/XL complexity router
│   ├── codex-safe-wrapper.mjs                      # Single-flight lock, pacing & breaker for Codex
│   ├── run-antigravity-agent.mjs                   # Safe runner + handoff consumer for Antigravity
│   ├── run-local-ollama-agent.mjs                  # 100% offline Ollama local privacy runner
│   ├── provider-failover-watchdog.mjs              # Bidirectional hot-standby failover reconciler
│   ├── failover-handoff.mjs                        # Failure classifier & Workspace-Wins handoff engine
│   ├── failover-handoff.test.mjs                   # Unit test suite (node:test)
│   ├── feishu.mjs                                  # Feishu / Lark REST client
│   ├── notify-feishu.mjs                           # Notification entrypoint (Feishu or IM_ADAPTER)
│   ├── send-feishu-file.mjs                        # Feishu / Lark file uploader
│   ├── feishu_relay.py                             # Authenticated local HTTP relay (/task, /feishu)
│   └── feishu-watchdog.sh                          # OpenClaw Feishu connection watchdog
├── skills/paperclip-autodev/SKILL.md               # Optional OpenClaw dispatch skill
├── templates/launchd/                              # Sanitized macOS LaunchAgent templates
│   ├── com.example.paperclip-local.plist
│   ├── com.autodev.provider-failover.plist
│   ├── com.autodev.feishu-relay.plist
│   └── com.autodev.feishu-watchdog.plist
└── workflows/review-monitor.workflow.json          # Optional n8n App Store review monitor workflow
```

### 5.3 Local Verification Commands

```sh
# Syntax-check all JS, Python, Bash, and JSON assets + run unit tests
npm run build && npm test

# Validate macOS launchd plist templates (macOS)
plutil -lint templates/launchd/*.plist
```

### 5.4 License

This repository is licensed under the **MIT License**. See [LICENSE](./LICENSE) for details.

### 5.5 Acknowledgements & Third-Party License Notices

- **Upstream Orchestration Engine — [Paperclip](https://github.com/paperclipai/paperclip) (MIT License):** This kit is built to run alongside an independently installed Paperclip instance. It does **not** modify, bundle, or redistribute any Paperclip source code or binaries.
- **Failover Handoff Architectural Inspiration — [makecindy/cindy](https://github.com/makecindy/cindy) (Apache-2.0):** Failover handoff patterns (`stay`-vs-`switch` failure classification, `Workspace-Wins` continuity rule, bounded work ledger, `Peek-then-Consume`, and atomic writes) were inspired by architectural ideas from `makecindy/cindy`. All code in this repository is an independent clean-room implementation in Node.js ESM.
- **Optional Workflow Runtime — [n8n](https://github.com/n8n-io/n8n) (Sustainable Use License):** `workflows/review-monitor.workflow.json` is an original JSON workflow definition intended to be imported into your own n8n instance. This repository does not distribute any n8n source code; users running n8n must comply with n8n's Sustainable Use License.
- **Local Inference Runtime — [Ollama](https://github.com/ollama/ollama) (MIT License) & Qwen3 (Apache-2.0):** `Local-Privacy-32B` invokes your local Ollama HTTP API without bundling model weights or Ollama binaries.
- **Trademarks:** Paperclip, OpenAI, Codex, Google, Antigravity, Gemini, Anthropic, Claude, Slack, Telegram, Discord, Feishu/Lark, Ollama, Qwen, n8n, OpenClaw, macOS, iOS, and App Store are trademarks or registered trademarks of their respective owners.
