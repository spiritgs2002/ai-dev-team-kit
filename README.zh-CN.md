[English](./README.md) | 简体中文

# ai-dev-team-kit

> **独立配套项目 · 非官方声明**
>
> 本仓库为独立维护的社区配套工具集，用于配合上游开源项目 [Paperclip](https://github.com/paperclipai/paperclip)（MIT 协议）运行多模型研发团队与异构容灾。本仓库**未修改、未打包、未再分发**任何 Paperclip 源码、二进制文件或官方品牌视觉素材，与 **Paperclip Labs, Inc.** 无任何隶属、赞助或官方背书关系。
>
> 文中提及的所有第三方产品与品牌名称（包括 Paperclip、Codex、Antigravity、Gemini、Claude、Ollama、Qwen、飞书/Lark、OpenClaw、n8n、App Store 等）其商标权益均归各自权利人所有，仅作兼容性说明之指示性引用。

一个**零第三方依赖**、可自托管的 AI 研发团队配套套件，基于 [Paperclip](https://github.com/paperclipai/paperclip) 运行 **6+1 多模型自动化研发流水线**——内置 `S/M/L/XL` 动态成本路由、支持中途无损交接的双向热备容灾、100% 离线本地 Ollama 隐私隔离通道、可插拔消息通知（内置飞书/Lark，支持通过适配器零代码替换 Slack/Telegram/Discord/Email），以及可选的 App Store 差评自动派单修复闭环。

---

## 目录

- [系统架构](#系统架构)
- [5 分钟快速开始](#5-分钟快速开始)
- [一、LLM / 大模型选择与自助配置](#一llm--大模型选择与自助配置)
  - [1.1 当前参考生产配置 vs. 替换为自有模型](#11-当前参考生产配置-vs-替换为自有模型)
  - [1.2 替换为您自己的大模型与 API Key](#12-替换为您自己的大模型与-api-key)
  - [1.3 角色与模型映射及 S/M/L/XL 动态成本路由](#13-角色与模型映射及-smlxl-动态成本路由)
  - [1.4 本地 Ollama 隐私分流选项（100% 离线）](#14-本地-ollama-隐私分流选项100-离线)
- [二、平台配置（Paperclip + 编排 + 容灾）](#二平台配置paperclip--编排--容灾)
  - [2.1 Paperclip 安装与初始化](#21-paperclip-安装与初始化)
  - [2.2 导入 6+1 角色定义](#22-导入-61-角色定义)
  - [2.3 派单队列、桥接与单飞安全包装器](#23-派单队列桥接与单飞安全包装器)
  - [2.4 双向热备容灾看门狗（开启、关闭与单模型模式）](#24-双向热备容灾看门狗开启关闭与单模型模式)
  - [2.5 macOS launchd 常驻服务配置](#25-macos-launchd-常驻服务配置)
- [三、飞书 / Lark 完整配置指南](#三飞书--lark-完整配置指南)
  - [3.1 创建企业自建应用并开启机器人能力](#31-创建企业自建应用并开启机器人能力)
  - [3.2 权限配置与机器人凭据（兼容飞书国内版与 Lark 国际版）](#32-权限配置与机器人凭据兼容飞书国内版与-lark-国际版)
  - [3.3 长连接（WebSocket）与本地 HTTP 中继配置](#33-长连接websocket与本地-http-中继配置)
  - [3.4 群通知与文件推送配置](#34-群通知与文件推送配置)
- [四、其他通信方式替换指南（去飞书化扩展接口）](#四其他通信方式替换指南去飞书化扩展接口)
  - [4.1 消息抽象接口契约](#41-消息抽象接口契约)
  - [4.2 替换为 Slack](#42-替换为-slack)
  - [4.3 替换为 Telegram](#43-替换为-telegram)
  - [4.4 替换为 Discord](#44-替换为-discord)
  - [4.5 替换为 Email（Resend API / SMTP）](#45-替换为-emailresend-api--smtp)
- [五、真实生产案例、仓库结构、协议与致谢](#五真实生产案例仓库结构协议与致谢)
  - [5.1 真实生产案例：单台 Mac mini 跑通并上线 4 款原生 iOS/macOS App](#51-真实生产案例单台-mac-mini-跑通并上线-4-款原生-iosmacos-app)
  - [5.2 仓库目录结构](#52-仓库目录结构)
  - [5.3 本地自检与验证命令](#53-本地自检与验证命令)
  - [5.4 开源协议](#54-开源协议)
  - [5.5 致谢与第三方协议声明](#55-致谢与第三方协议声明)

---

## 系统架构

```mermaid
flowchart TD
    Owner["Product Owner / IM 渠道<br/>(飞书/Lark 或 Slack/Telegram/Discord/Email)"]
    ReviewMon["可选 n8n 差评监控工作流<br/>(workflows/review-monitor.workflow.json)"]
    Relay["本地中继与桥接层<br/>(scripts/feishu_relay.py & paperclip-bridge.mjs)"]
    Paperclip["Paperclip 调度中心<br/>(http://127.0.0.1:3100/api)"]

    Owner -->|"派单 / 查进度"| Relay
    ReviewMon -->|"1-3 星差评 (Bearer Token)"| Relay
    Relay -->|"创建 Issue / 隐私关键词分流"| Paperclip

    subgraph CloudPipeline["6 人云端研发流水线 (S/M/L/XL 动态成本路由)"]
        CEO["CEO-PM<br/>(PRD 拆解与调度)"]
        Arch["Architect<br/>(架构设计与脚手架)"]
        FS["Fullstack-Engineer<br/>(核心逻辑与单测)"]
        UI["antigravity<br/>(UI/UX 精修与疑难攻坚)"]
        QA["QA-Reviewer<br/>(异构独立验收 build/test/curl)"]
        Ops["DevOps-Deployer<br/>(发布与 HTTP 200 探测)"]
        CEO --> Arch --> FS --> UI --> QA --> Ops
    end

    subgraph Failover["云端双模型双向热备容灾"]
        WD["provider-failover-watchdog.mjs<br/>+ failover-handoff.mjs"]
        Agy["Antigravity Gemini CLI<br/>(run-antigravity-agent.mjs)"]
        Codex["OpenAI Codex CLI<br/>(codex-safe-wrapper.mjs)"]
        WD <-->|"429/超时/熔断 自动接力"| Agy
        WD <-->|"Workspace-Wins 交接摘要"| Codex
    end

    subgraph LocalPrivacy["100% 离线本地隐私通道 (零云端外发)"]
        PrivAgent["Local-Privacy-32B<br/>(run-local-ollama-agent.mjs)"]
        Ollama["本机 Ollama 回环接口<br/>(127.0.0.1:11434 / qwen3:32b)"]
        PrivOut[".state/private/ (权限 600)"]
        PrivAgent --> Ollama --> PrivOut
    end

    Paperclip -->|"常规研发任务"| CloudPipeline
    Paperclip -->|"隐私 / [LOCAL] 任务"| PrivAgent
    CloudPipeline <--> Failover
    Ops -->|"里程碑通知 (notify-feishu.mjs / IM_ADAPTER)"| Owner
```

---

## 5 分钟快速开始

### 前置条件

- **Node.js 24.2+**（仅使用内置 `node:test`、`--env-file`、`fetch`、`openAsBlob`，**无需安装任何 npm 依赖**）
- **Python 3.10+**（`scripts/feishu_relay.py` 仅使用标准库，**无需安装任何 PyPI 依赖**）
- 通过 `npx paperclipai@latest` 独立安装的 **Paperclip**
- 至少一套已登录或已配置 API Key 的大模型 CLI / 接口（见[第一章](#一llm--大模型选择与自助配置)）
- *(可选)* **Ollama**（用于 100% 离线隐私任务）、**n8n**（用于 App Store 差评自动监控）、**macOS `launchd`**（用于后台常驻）

### 快速配置步骤

1. **在独立终端安装并初始化上游 Paperclip**：
   ```sh
   npx paperclipai@latest onboard
   ```

2. **复制并配置本地 `.env` 文件**（建议严格限制权限）：
   ```sh
   umask 077
   cp -n .env.example .env
   chmod 600 .env
   ```
   编辑 `.env`，填写 `AUTODEV_WORKSPACE`、`PAPERCLIP_API_URL`、`PAPERCLIP_COMPANY_ID`、`PAPERCLIP_API_KEY`、`PAPERCLIP_CEO_ID`，以及按需启用的服务配置。

3. **执行本地语法校验与单元测试**（完全离线可跑，无需先配齐外部服务）：
   ```sh
   npm run build && npm test
   ```

4. **验证 Paperclip 连通性**：
   ```sh
   node --env-file=.env scripts/paperclip-bridge.mjs status
   ```

> **环境变量提示：** Node 的 `--env-file=.env` 不会覆盖当前 shell 中已导出的同名环境变量。运行 Python 或 Bash 脚本时，建议在干净 shell 中使用 `set -a; source ./.env; set +a` 加载配置。切勿将 `.env` 提交到 Git 或在 Issue 评论中泄露密钥。

---

## 一、LLM / 大模型选择与自助配置

### 1.1 当前参考生产配置 vs. 替换为自有模型

> **坦诚说明：** 本仓库的参考生产配置当前仅使用两家云端主力模型——**Google Antigravity (Gemini)** 与 **OpenAI Codex**——再配合可选的本地 **Ollama**（默认 `qwen3:32b`）。这代表作者本人在生产环境中实际可用的两家云端订阅组合，**并非强制绑定**。

本套件所有调度脚本均通过 Paperclip 标准 REST API 与进程/CLI 适配器解耦，您可以自由组合：
- **单云端模型运行**（例如仅用 Anthropic Claude、仅用 OpenAI、仅用 Gemini 或仅用 OpenRouter），关闭双向容灾即可；
- **任意双模型互备组合**，只需修改 Paperclip 角色适配器与 `ROLE_PROFILES`；
- **云端研发 + 本地 Ollama 隐私分流**的混合部署。

### 1.2 替换为您自己的大模型与 API Key

根据您拥有的模型服务或 API Key，可按以下方式替换 Paperclip 中各角色的执行器：

| 目标模型 / 服务商 | 推荐接入方式 | 关键环境变量 |
| :--- | :--- | :--- |
| **Anthropic Claude** | 使用 Paperclip 原生 Claude Code 适配器（`claude_local`），或通过 `process` 适配器调用 Anthropic Messages API | `ANTHROPIC_API_KEY`、`ANTHROPIC_MODEL` |
| **OpenAI API / Codex** | Codex CLI 使用 `codex_local` + `scripts/codex-safe-wrapper.mjs`；纯 API 用户可用轻量 `process` 脚本直连 `/v1/responses` 或 `/v1/chat/completions` | `OPENAI_API_KEY`、`CODEX_BIN` |
| **Google Gemini API / Antigravity** | 使用 `scripts/run-antigravity-agent.mjs`（对接 `agy` CLI）或通过 `process` 脚本调用 Gemini REST API（`generativelanguage.googleapis.com`） | `GEMINI_API_KEY` 或 `AGY_BIN` / `AGY_MODEL` |
| **OpenRouter / 任意 OpenAI 兼容接口** | 编写一个极简 Node.js `process` 执行器（见下方模板），指向目标 Base URL 与模型 ID | `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL` |

#### 接入 OpenRouter / 任意 OpenAI 兼容接口的最小模板

如果您不使用 `agy` 或 `codex`，可参考 `scripts/run-local-ollama-agent.mjs` 读取 Paperclip 上下文的方式，新建一个轻量脚本（如 `scripts/run-openai-compat-agent.mjs`）并在 Paperclip 中配置为 `process` 适配器：

```js
// 示例：对接 OpenRouter、OpenAI、Gemini OpenAI 兼容端点、DeepSeek 等
const res = await fetch(`${process.env.LLM_BASE_URL}/chat/completions`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${process.env.LLM_API_KEY}`,
  },
  body: JSON.stringify({
    model: process.env.LLM_MODEL, // 例如 "anthropic/claude-sonnet-4" 或 "openai/gpt-4.1"
    messages: [
      { role: "system", content: roleInstructionsMarkdown },
      { role: "user", content: issueContextPrompt },
    ],
  }),
});
```

随后在 Paperclip 中将目标 Agent 的 `adapterType` 设为 `"process"`、`command` 设为 `"node"`、`args` 设为 `["/绝对路径/scripts/run-openai-compat-agent.mjs"]`，通过 Paperclip Secrets 或 `.env` 注入 `LLM_BASE_URL`、`LLM_API_KEY` 与 `LLM_MODEL` 即可。

### 1.3 角色与模型映射及 S/M/L/XL 动态成本路由

角色分工与模型映射由以下三处配置共同驱动：

1. **团队宪章（`AGENTS.md`）与角色规范（`agents/*.md`）**：定义全部 6+1 角色的职责边界、交接纪律与通知时效规则。
2. **复杂度动态路由脚本（`scripts/route-model.mjs`）**：`CEO-PM` 在派发子任务前评估任务复杂度（`S` / `M` / `L` / `XL`），通过 Paperclip `PATCH /api/agents/:id` 动态切换目标 Agent 的模型与推理深度：
   ```sh
   node --env-file=.env scripts/route-model.mjs Fullstack-Engineer L "复杂多模块 API 重构"
   node --env-file=.env scripts/route-model.mjs DevOps-Deployer S "本地端口常规部署"
   ```
   `scripts/route-model.mjs` 中的默认 `TIER_MAP` 映射表如下（启用前请替换为您账号实际可用的模型 ID）：

   | 档位 | 适用场景 | 默认 `codex_local` 配置 | 默认 `antigravity` 配置 |
   | :---: | :--- | :--- | :--- |
   | **`S`** | 改文案、小配置微调、简单脚本、常规本地部署 | 轻量模型（`reasoning: low`） | 快速轻量档（`gemini-helium-medium`） |
   | **`M`** | 常规功能开发、常规 UI/UX 视觉精修、常规 QA 复测 | 标准模型（`reasoning: medium`） | 标准主力档（`gemini-4-neon-medium`） |
   | **`L`** | 中大型系统架构设计、复杂全栈联调、深度安全 QA 审计 | 高配编码模型（`reasoning: low`） | 高推理档（`gemini-4-neon-high`） |
   | **`XL`** | QA 打回 ≥ 2 轮的疑难 Bug、大型重构与根因排查 | 高配编码模型（`reasoning: medium`） | 顶配推理档（`gemini-4-neon-xhigh`） |

   > **重要提示：** 启用自动路由或容灾前，请务必核对 `scripts/route-model.mjs` 中的 `TIER_MAP` 以及 `scripts/provider-failover-watchdog.mjs` 中的 `ROLE_PROFILES`，将模型名称替换为您本地 CLI 或服务商支持的有效模型标识。
3. **容灾角色映射表（`scripts/provider-failover-watchdog.mjs` 中的 `ROLE_PROFILES`）**：配置每个角色的 `primary`（主力服务商）、`fallbackOrder`（备选顺序）及对应模型参数，可按需自由增删或调整。

### 1.4 本地 Ollama 隐私分流选项（100% 离线）

涉及隐私或敏感信息的任务（个人身份信息 PII、教务/成绩数据、财务账单、密钥、机密文档等）通过 `Local-Privacy-32B`（`scripts/run-local-ollama-agent.mjs` + `agents/Local-Privacy-32B.md`）全程在本地离线处理，**绝不经过云端模型**。

1. **安装 Ollama 并提前拉取本地模型**：
   ```sh
   ollama pull qwen3:32b
   ```
   如需更换为其他本地模型（例如适配更小显存/内存的机型），拉取目标模型后修改 `.env` 即可：
   ```env
   OLLAMA_BASE_URL=http://127.0.0.1:11434
   OLLAMA_MODEL=qwen2.5-coder:14b
   OLLAMA_NO_CLOUD=1
   ```
   *(注：`scripts/run-local-ollama-agent.mjs` 同时兼容 `OLLAMA_BASE_URL` 与旧变量名 `OLLAMA_URL`。)*

2. **代码级隐私红线保障**：
   - **强制本机回环地址**：`scripts/config.mjs` 的 `local()` 校验强制要求 `OLLAMA_BASE_URL` 与 `PAPERCLIP_API_URL` 必须是 `http://127.0.0.1` 或 `http://[::1]`，拒绝一切外部地址。
   - **云端模型拦截**：若 `OLLAMA_MODEL` 含 `cloud` 字样，`run-local-ollama-agent.mjs` 会直接抛错终止；`route-model.mjs` 也会拒绝给 `Local-Privacy-32B` 切换云端路由。
   - **严禁云端容灾**：`Local-Privacy-32B` 刻意不列入 `provider-failover-watchdog.mjs` 的 `ROLE_PROFILES`，绝不会被自动切到云端模型。
   - **结果仅本地落盘**：推理结果写入 `.state/private/<issueId>-<timestamp>.md`（目录权限 `0700`、文件权限 `0600`），Issue 评论仅回写本地文件路径引用，不外泄原文。
   - **运维建议**：在 Ollama 服务端设置 `OLLAMA_NO_CLOUD=1`，切勿在云端 IM 或命令行参数中明文传入原始敏感数据；高敏场景建议使用独立断网/受限访问的本地 Paperclip 实例。

---

## 二、平台配置（Paperclip + 编排 + 容灾）

### 2.1 Paperclip 安装与初始化

1. **安装并初始化上游 Paperclip**：
   ```sh
   npx paperclipai@latest onboard
   ```
   默认情况下，Paperclip 会在本地启动 API 服务：`http://127.0.0.1:3100/api`。
2. **创建公司（Company）并获取配置项**，填入 `.env`：
   - `PAPERCLIP_API_URL=http://127.0.0.1:3100`
   - `PAPERCLIP_COMPANY_ID=<您的 Company UUID>`
   - `PAPERCLIP_API_KEY=<如开启鉴权则填写 Bearer Token>`
3. **创建下方 6+1 角色后，记录两个核心 Agent ID** 写入 `.env`：
   - `PAPERCLIP_CEO_ID=<CEO-PM 的 Agent UUID>`（常规需求与中继派单默认入口）
   - `PAPERCLIP_LOCAL_PRIVACY_ID=<Local-Privacy-32B 的 Agent UUID>`（隐私任务自动分流入口）

### 2.2 导入 6+1 角色定义

在 Paperclip 控制台创建以下 7 个同名 Agent，分别绑定 `agents/` 目录下对应的 Markdown 角色规范（工作区根目录的 `AGENTS.md` 作为团队全局协作宪章）：

| Agent 名称 | 职责与流水线位置 | 角色指令文件 | 参考适配器配置 |
| :--- | :--- | :--- | :--- |
| **`CEO-PM`** | 需求拆解、编写 `docs/PRD.md`、`S/M/L/XL` 路由与里程碑汇报 | `agents/CEO-PM.md` | `process` -> `node .../scripts/run-antigravity-agent.mjs` |
| **`Architect`** | 输出 `docs/ARCHITECTURE.md`（YAGNI 极简选型）与工程脚手架 | `agents/Architect.md` | `process` -> `node .../scripts/run-antigravity-agent.mjs` |
| **`Fullstack-Engineer`** | 核心业务逻辑、后端 API、数据持久化与单元测试 | `agents/Fullstack-Engineer.md` | `codex_local` -> `.../scripts/codex-safe-wrapper.mjs` |
| **`antigravity`** | 前端 UI/UX 视觉精修、响应式布局、复杂可视化与疑难攻坚 | `agents/antigravity.md` | `process` -> `node .../scripts/run-antigravity-agent.mjs` |
| **`QA-Reviewer`** | 异构独立验收（真实 `build` / `test` / `curl` 探测）并签发 `QA_PASS` | `agents/QA-Reviewer.md` | `process` -> `node .../scripts/run-antigravity-agent.mjs` |
| **`DevOps-Deployer`** | 生产构建、Git 提交、常驻部署与 HTTP 200 验收 | `agents/DevOps-Deployer.md` | `codex_local` -> `.../scripts/codex-safe-wrapper.mjs` |
| **`Local-Privacy-32B`** | 100% 离线敏感数据处理与脱敏（无云端备用） | `agents/Local-Privacy-32B.md` | `process` -> `node .../scripts/run-local-ollama-agent.mjs` |

使用 `scripts/run-antigravity-agent.mjs` 的 `process` 类型 Agent 需在 Paperclip `adapterConfig.env` 中设置：
- `AGENT_ROLE_LABEL`：如 `CEO-PM`、`Architect`、`QA-Reviewer`、`antigravity`
- `AGENT_INSTRUCTIONS_PATH`：对应 `agents/<角色名>.md` 的绝对路径
- `AGY_MODEL`（固定档位角色可额外设置 `AGY_MODEL_PINNED` 关闭自动分档）

### 2.3 派单队列、桥接与单飞安全包装器

- **需求派单与进度查询（`scripts/paperclip-bridge.mjs`）**：
  ```sh
  # 向 CEO-PM 提交标准研发需求
  node --env-file=.env scripts/paperclip-bridge.mjs submit-idea "开发一个轻量 Markdown 发票生成器"

  # 带 [LOCAL] 前缀或隐私关键词的任务会自动路由至 Local-Privacy-32B
  node --env-file=.env scripts/paperclip-bridge.mjs submit-idea "[LOCAL] 对本地 CSV 中的手机号做脱敏处理"

  # 查看所有 Agent 状态与最近 10 条 Issue
  node --env-file=.env scripts/paperclip-bridge.mjs status
  ```
- **单飞锁、节奏控制与熔断保护**：
  - `scripts/codex-safe-wrapper.mjs` 与 `scripts/run-antigravity-agent.mjs` 均内置**全局单飞锁**（`.state/pacing/*.lock`，同机最多同时跑 1 个同源 CLI 进程）、**35–65 秒随机调用间隔**（避免突发请求触发风控）与**连续失败熔断器**（连续失败 2 次自动冷却 15 分钟）。
  - `scripts/run-antigravity-agent.mjs` 在无待办任务时执行**零成本心跳跳过**（不调用 LLM），并在存在未消费的容灾交接信封时自动将其注入 Prompt。
- **可选 OpenClaw 技能**：`skills/paperclip-autodev/SKILL.md` 提供了开箱即用的 OpenClaw 对话派单与进度查询技能定义。

### 2.4 双向热备容灾看门狗（开启、关闭与单模型模式）

`scripts/provider-failover-watchdog.mjs` 与 `scripts/failover-handoff.mjs` 实现了无人值守的**跨模型双向热备容灾与中途上下文接力**：

- **智能故障分类（`classifyFailure`）**：
  - **可切换故障**（立即切换备用模型并进入冷却）：HTTP 429 / 限额耗尽（`hard_rate_limit`）、503/529 服务过载（`overload`）、401/登录过期（`auth_expired`）、执行超时（`timeout`）、包装器熔断（`circuit_breaker`）及窗口期内连续通用失败。
  - **不可切换 `stay` 故障**（留在当前模型，绝不浪费备用额度）：`context_overflow`（上下文超长）、`policy_refusal`（策略拒绝）、`invalid_request`（HTTP 400）及 `local_env`（工作目录缺失/人工取消）。
- **中途无损接力机制**：
  - **`Workspace-Wins` 纪律**：要求接棒模型以工作区真实文件与 Git diff 为唯一事实源，严禁新建重复 Issue。
  - **结构化交接预算与防乒乓熔断**：交接摘要硬上限 8,000 字符（`MAX_HANDOFF_CHARS`），评论带幂等标记 `<!-- handoff-key: ... -->` 去重；同一 Issue 2 小时内切换超过 4 次自动触发循环熔断并人工告警。
  - **`Peek-then-Consume` 与原子写**：本地交接信封（`.state/handoffs/`）通过临时文件 `renameSync` 原子落盘，仅在接棒运行成功后才标记已消费。
  - **严格串行唤醒队列**：每轮最多唤醒 1 个 Agent，且仅在全团队无 `running` 任务时执行。
  - **通知防打扰纪律**：仅真实硬切换发送带北京时间与预计恢复时间的告警（同服务商 2 小时去重，恢复时发闭环通知）；5 小时估算预算触发的软分流保持静默只记日志。

#### 看门狗常用 CLI 命令

```sh
# 查看 5 小时用量统计、冷却状态、当前覆盖路由与待唤醒队列
node --env-file=.env scripts/provider-failover-watchdog.mjs status

# 演练模拟 429 限额切换（不实际唤醒 Agent）
node --env-file=.env scripts/provider-failover-watchdog.mjs simulate-limit codex 15 --no-wake

# 演练指定 Issue 的中途交接摘要生成
node --env-file=.env scripts/provider-failover-watchdog.mjs simulate-handoff codex <issue-uuid> 10 --no-wake

# 清除冷却并将所有角色恢复回主力模型
node --env-file=.env scripts/provider-failover-watchdog.mjs restore
```

#### 如何关闭看门狗 / 单模型用户如何禁用容灾

如果您仅配置了**单一模型服务商**，或希望完全手动控制模型切换：
1. 在 `.env` 中设置 `FAILOVER_ENABLED=false`（或在 `.state/provider-failover-config.json` 中写入 `{"enabled": false}`）；
2. **不要加载** `templates/launchd/com.autodev.provider-failover.plist`；
3. 将 Paperclip 中 6 个云端角色全部指向您自己的单一模型适配器即可。其余脚本（`paperclip-bridge.mjs`、`route-model.mjs`、`notify-feishu.mjs`、`run-local-ollama-agent.mjs`）均可独立正常运行。

### 2.5 macOS `launchd` 常驻服务配置

仓库在 `templates/launchd/` 目录下提供 4 份脱敏的 macOS LaunchAgent 模板：

| 模板文件 | Label | 调度方式 | 用途说明 |
| :--- | :--- | :--- | :--- |
| `templates/launchd/com.example.paperclip-local.plist` | `com.example.paperclip-local` | `KeepAlive` | 常驻运行本地 Paperclip 服务 *(注：您也可以直接使用官方 `npx paperclipai@latest onboard` 向导生成并托管服务配置)* |
| `templates/launchd/com.autodev.provider-failover.plist` | `com.autodev.provider-failover` | 每 120 秒 | 运行 `scripts/provider-failover-watchdog.mjs` 容灾看门狗 |
| `templates/launchd/com.autodev.feishu-relay.plist` | `com.autodev.feishu-relay` | `KeepAlive` | 常驻运行 `scripts/feishu_relay.py`（`127.0.0.1:8080`） |
| `templates/launchd/com.autodev.feishu-watchdog.plist` | `com.autodev.feishu-watchdog` | 每 60 秒 | 运行 `scripts/feishu-watchdog.sh`（仅使用 OpenClaw 飞书通道时需要） |

使用前请复制模板并替换其中的 `/path/to/workspace` 与 `/Users/yourname`，校验语法后加载：

```sh
job=com.autodev.provider-failover.plist
plutil -lint "templates/launchd/$job"
install -m 600 "templates/launchd/$job" "$HOME/Library/LaunchAgents/$job"
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/$job"
```

> **安全提示：** 建议为每个后台服务仅提供其必需的最小化环境变量文件（权限 `600`），并避免同时运行多个重复的 Paperclip 进程或重复 Label。

---

## 三、飞书 / Lark 完整配置指南

本套件通过零依赖 REST 客户端（`scripts/feishu.mjs`）原生兼容**飞书国内版（`open.feishu.cn`）**与 **Lark 国际版（`open.larksuite.com`）**。

### 3.1 创建企业自建应用并开启机器人能力

1. 登录[飞书开放平台](https://open.feishu.cn/)（国内版）或 [Lark Open Platform](https://open.larksuite.com/)（国际版）。
2. 点击**创建企业自建应用**，填写应用名称（如 `AI 研发团队助手`）并进入应用后台。
3. 在左侧 **添加应用能力** 中开启 **机器人（Bot）** 能力。

### 3.2 权限配置与机器人凭据（兼容飞书国内版与 Lark 国际版）

1. 在 **权限管理** 中至少开通以下应用权限：
   - `im:message` / `im:message:send_as_bot`（以机器人身份发送文本与通知消息）
   - `im:resource`（上传文件，供 `scripts/send-feishu-file.mjs` 使用）
   - `im:chat:readonly`（可选，用于查询目标群组 `chat_id`）
2. 在 **版本管理与发布** 中创建版本并发布上线（个人/企业内部生效即可）。
3. 在 **凭证与基础信息** 中复制 **App ID** 与 **App Secret** 写入 `.env`：
   ```env
   # 飞书国内版
   FEISHU_APP_ID=cli_xxxxxxxxxxxxxxxx
   FEISHU_APP_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
   FEISHU_BASE_URL=https://open.feishu.cn
   FEISHU_REGION=cn

   # 如使用 Lark 国际版，请改配为：
   # FEISHU_BASE_URL=https://open.larksuite.com
   # FEISHU_REGION=global
   ```
   *(若显式设置 `FEISHU_BASE_URL`，将优先使用该地址且强制要求 `https:` 协议；未设置时根据 `FEISHU_REGION=global` 或 `cn` 自动选择对应开放平台域名。)*

### 3.3 长连接（WebSocket）与本地 HTTP 中继配置

1. **飞书长连接（WebSocket）双向交互配置**：
   - 在飞书/Lark 开放平台 **事件与回调 -> 事件配置** 中选择 **使用长连接接收事件（WebSocket）**——无需公网 IP、域名或内网穿透。
   - 如对接对话式网关（如 OpenClaw）接收群聊/私聊派单，订阅 `im.message.receive_v1` 事件即可。
   - 使用 OpenClaw 飞书通道时，可启用 `scripts/feishu-watchdog.sh`（配合 `templates/launchd/com.autodev.feishu-watchdog.plist`），每 60 秒自动巡检连接状态，断连时自动重启网关恢复。
2. **本地 HTTP 中继服务（`scripts/feishu_relay.py`）**：
   - 用于承接 n8n 等本地自动化工作流（如 `workflows/review-monitor.workflow.json`），在不向第三方工作流暴露 Paperclip/飞书原始凭据的前提下转发任务和通知。
   - 生成强随机 Bearer Token 并写入 `.env`：
     ```sh
     openssl rand -hex 32
     ```
     ```env
     RELAY_HOST=127.0.0.1
     RELAY_PORT=8080
     RELAY_URL=http://127.0.0.1:8080
     RELAY_TOKEN=<生成的随机十六进制密钥>
     ```
   - 本地启动中继服务：
     ```sh
     set -a; source ./.env; set +a
     python3 scripts/feishu_relay.py
     ```
   - 已鉴权路由（要求请求头 `Authorization: Bearer $RELAY_TOKEN`，单请求上限 64 KB）：
     - `POST /task`（请求体 `{"title": "...", "body": "..."}`）：自动在 Paperclip 创建高优先级 Issue 并指派给 `PAPERCLIP_CEO_ID`。
     - `POST /feishu`（请求体 `{"subject": "...", "text": "..."}`）：调用 `scripts/notify-feishu.mjs` 推送通知（若您配置了 `IM_ADAPTER`，也会自动路由至您替换的通信通道）。

### 3.4 群通知与文件推送配置

1. 将机器人拉入您的目标研发通知群（或直接私聊机器人）。
2. 获取群 `chat_id`（`oc_` 开头）或个人 `open_id`（`ou_` 开头）填入 `.env`：
   ```env
   FEISHU_CHAT_ID=oc_xxxxxxxxxxxxxxxxxxxxxxxx
   # 同样兼容 FEISHU_RECEIVE_ID（自动识别 oc_ 为群聊 chat_id，ou_ 为单聊 open_id）
   ```
3. **验证消息推送与文件发送**：
   ```sh
   # 发送里程碑文本通知
   node --env-file=.env scripts/notify-feishu.mjs "上线交付" "本地服务已通过 HTTP 200 验收。"

   # 上传并推送文档/报告文件
   node --env-file=.env scripts/send-feishu-file.mjs ./docs/release-notes.md
   ```

---

## 四、其他通信方式替换指南（去飞书化扩展接口）

### 4.1 消息抽象接口契约

本套件**不强绑定飞书**。所有里程碑汇报、容灾告警及中继通知均统一经由 `scripts/notify-feishu.mjs` 发出，底层抽象非常简洁：

- **默认模式（未设置 `IM_ADAPTER`）**：调用 `scripts/feishu.mjs`（读取 `scripts/config.mjs` 与 `FEISHU_*` 环境变量）。
- **自定义适配器模式（设置 `IM_ADAPTER=/绝对路径/您的适配器脚本`）**：
  - `scripts/notify-feishu.mjs` 以 `shell: false`、12 秒超时直接拉起您的可执行脚本；
  - 通过 **`stdin`** 传入 UTF-8 JSON 对象：
    ```json
    {"title": "通知标题", "body": "通知正文内容"}
    ```
  - 脚本退出码为 **`0`** 即视为发送成功，非 `0` 则抛出失败异常。

只需为适配器脚本加上可执行权限（`chmod +x`），并在 `.env` 中指向该脚本路径，即可零侵入替换全仓库的通知渠道：

```env
IM_ADAPTER=/abs/path/to/workspace/scripts/adapters/notify-slack.mjs
```

以下提供 **Slack**、**Telegram**、**Discord** 与 **Email** 的开箱即用配置示例与零依赖最小适配器代码。

### 4.2 替换为 Slack

**环境变量（`.env`）**：
```env
IM_ADAPTER=/abs/path/to/workspace/scripts/adapters/notify-slack.mjs
SLACK_WEBHOOK_URL=https://hooks.slack.com/services/<TEAM_ID>/<CHANNEL_ID>/<WEBHOOK_TOKEN>
# 或使用 Bot Token 模式：SLACK_BOT_TOKEN=xoxb-... 且 SLACK_CHANNEL_ID=C0123456789
```

**最小适配器（`scripts/adapters/notify-slack.mjs`）**：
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

### 4.3 替换为 Telegram

**环境变量（`.env`）**：
```env
IM_ADAPTER=/abs/path/to/workspace/scripts/adapters/notify-telegram.mjs
TELEGRAM_BOT_TOKEN=123456789:AAxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TELEGRAM_CHAT_ID=-1001234567890
```

**最小适配器（`scripts/adapters/notify-telegram.mjs`）**：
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

### 4.4 替换为 Discord

**环境变量（`.env`）**：
```env
IM_ADAPTER=/abs/path/to/workspace/scripts/adapters/notify-discord.mjs
DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/000000000000000000/xxxxxxxxxxxxxxxxxxxx
```

**最小适配器（`scripts/adapters/notify-discord.mjs`）**：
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

### 4.5 替换为 Email（Resend API / SMTP）

**方案 A — Resend HTTP API（`.env`）**：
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

**方案 B — 标准 SMTP（Python 3 标准库，零外部依赖）**：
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

## 五、真实生产案例、仓库结构、协议与致谢

### 5.1 真实生产案例：单台 Mac mini 跑通并上线 4 款原生 iOS/macOS App

这套 6+1 AI 研发团队流水线已在**单台 Mac mini** 上连续实战运行，从一句话想法出发，累计完整跑通并上线了 **4 款原生 iOS/macOS 工具与消费级 App**，覆盖需求拆解、架构设计、核心编码、视觉精修、独立 QA、发布准备与线上差评闭环全流程：

| 生产阶段 | 6+1 团队协作方式 | 实战收益与指标体现 |
| :--- | :--- | :--- |
| **1. 需求克制与架构先行** | `CEO-PM` 坚持 YAGNI 原则产出极简 `docs/PRD.md`，`Architect` 输出 `docs/ARCHITECTURE.md` 与可运行脚手架。 | 在写业务代码前锁定范围，避免过度抽象与返工。 |
| **2. 核心编码与视觉精修解耦** | `Fullstack-Engineer` 专注数据模型、持久化与单元测试（单款 App 覆盖 `40+` 自动化单测）；`antigravity` 在不破坏测试钩子的前提下接手配色、排版、暗黑/浅色模式与空态/异常态精修。 | 职责边界清晰，UI 升级不再引发核心业务逻辑回归。 |
| **3. 异构模型独立 QA** | `QA-Reviewer` 使用与核心编码异构的模型族，真实执行 `build`、`test` 与接口探测，发现 P0/P1 缺陷坚决打回直至签发 `QA_PASS`。 | 有效拦截单一模型自审容易遗漏的边界条件与异常路径。 |
| **4. 夜间无人值守容灾接力** | `provider-failover-watchdog.mjs` + `failover-handoff.mjs` 配合 35–65 秒单飞节流与循环熔断，在遇到 429 限额或超时后自动生成交接摘要并串行唤醒备用模型。 | 多小时构建与测试流水线在限额窗口内不中断、不产生重复 Issue，无需人工盯守。 |
| **5. 成本路由与防打扰汇报** | `route-model.mjs` 按 `S/M/L/XL` 档位动态匹配推理深度；日常报错团队内部消化，仅在 `ARCH_READY`、`QA_PASS`、`DEPLOYED` 三个里程碑和真实硬容灾时通知负责人。 | 大幅降低常规运维与小改动的顶配 Token 消耗，同时保持通知高信噪比。 |
| **6. 上线后差评监控闭环** | `workflows/review-monitor.workflow.json`（n8n）每 6 小时抓取 App Store 评论并去重，将 1–3 星反馈经 `scripts/feishu_relay.py` 自动转化为排查修复 Issue，而最终提审严格保留人工审批门禁。 | 将线上用户差评自动转化为已验证修复构建，兼顾迭代速度与发布安全。 |

### 5.2 仓库目录结构

```text
ai-dev-team-kit/
├── AGENTS.md                                       # 6+1 团队宪章与通知时效规则
├── LICENSE                                         # MIT 开源协议
├── README.md                                       # 英文主文档
├── README.zh-CN.md                                 # 简体中文完整同步文档
├── .env.example                                    # 脱敏环境变量配置模板
├── package.json                                    # 零依赖 build / test 校验脚本
├── agents/                                         # 7 个角色的独立指令文件
│   ├── CEO-PM.md
│   ├── Architect.md
│   ├── Fullstack-Engineer.md
│   ├── antigravity.md
│   ├── QA-Reviewer.md
│   ├── DevOps-Deployer.md
│   └── Local-Privacy-32B.md
├── scripts/                                        # 零依赖 Node.js / Python / Bash 编排工具
│   ├── config.mjs                                  # 工作区路径与本地回环地址校验
│   ├── paperclip-bridge.mjs                        # 需求立项与团队状态查询桥接
│   ├── route-model.mjs                             # S/M/L/XL 动态成本路由脚本
│   ├── codex-safe-wrapper.mjs                      # Codex 单飞锁、节流与熔断包装器
│   ├── run-antigravity-agent.mjs                   # Antigravity 安全执行器与交接消费器
│   ├── run-local-ollama-agent.mjs                  # 100% 离线 Ollama 本地隐私执行器
│   ├── provider-failover-watchdog.mjs              # 双向热备容灾巡检与自动切换引擎
│   ├── failover-handoff.mjs                        # 故障分类器与 Workspace-Wins 交接引擎
│   ├── failover-handoff.test.mjs                   # 单元测试套件（node:test）
│   ├── feishu.mjs                                  # 飞书 / Lark 零依赖 REST 客户端
│   ├── notify-feishu.mjs                           # 统一通知入口（支持飞书或 IM_ADAPTER）
│   ├── send-feishu-file.mjs                        # 飞书 / Lark 文件上传推送脚本
│   ├── feishu_relay.py                             # 带 Bearer 鉴权的本地 HTTP 中继（/task, /feishu）
│   └── feishu-watchdog.sh                          # OpenClaw 飞书长连接守护脚本
├── skills/paperclip-autodev/SKILL.md               # 可选 OpenClaw 自动派单技能
├── templates/launchd/                              # 脱敏 macOS LaunchAgent 常驻模板
│   ├── com.example.paperclip-local.plist
│   ├── com.autodev.provider-failover.plist
│   ├── com.autodev.feishu-relay.plist
│   └── com.autodev.feishu-watchdog.plist
└── workflows/review-monitor.workflow.json          # 可选 n8n App Store 差评监控工作流
```

### 5.3 本地自检与验证命令

```sh
# 校验全部 JS / Python / Bash / JSON 语法并运行单元测试
npm run build && npm test

# 校验 macOS launchd plist 模板语法（macOS）
plutil -lint templates/launchd/*.plist
```

### 5.4 开源协议

本仓库采用 **MIT License** 开源，详见 [LICENSE](./LICENSE)。

### 5.5 致谢与第三方协议声明

- **上游核心编排引擎 — [Paperclip](https://github.com/paperclipai/paperclip)（MIT License）：** 本套件面向独立安装的 Paperclip 实例提供外围脚本、角色规范与容灾增强，**不修改、不打包、不分发**任何 Paperclip 源码或二进制文件。
- **容灾交接设计思路启发 — [makecindy/cindy](https://github.com/makecindy/cindy)（Apache-2.0）：** 本仓容灾交接机制（`stay` vs `switch` 故障分类、`Workspace-Wins` 纪律、受限交接账本、`Peek-then-Consume` 与原子落盘）受 `makecindy/cindy` 架构理念启发，全部代码均基于 Node.js ESM 独立干净重写（clean-room implementation）。
- **可选工作流引擎 — [n8n](https://github.com/n8n-io/n8n)（Sustainable Use License）：** `workflows/review-monitor.workflow.json` 为原创纯数据 JSON 工作流定义，本仓不分发任何 n8n 源码；运行 n8n 的用户需自行遵守 n8n 的 Sustainable Use License。
- **本地推理运行时 — [Ollama](https://github.com/ollama/ollama)（MIT License）与 Qwen3（Apache-2.0）：** `Local-Privacy-32B` 仅调用本机 Ollama HTTP API，不打包任何模型权重或 Ollama 二进制文件。
- **第三方商标免责声明：** Paperclip、OpenAI、Codex、Google、Antigravity、Gemini、Anthropic、Claude、Slack、Telegram、Discord、飞书/Lark、Ollama、Qwen、n8n、OpenClaw、macOS、iOS 与 App Store 等商标及产品名称均归各自权利人所有，仅作兼容性说明使用。
