#!/usr/bin/env node
import { root, required } from './config.mjs';
// Safe Antigravity (agy) runner with:
// 1. Global single-flight lock (max 1 agy process at a time on this Mac)
// 2. Randomized 35-65s inter-run pacing (no rapid bursts)
// 3. Consecutive-failure circuit breaker (2 failures -> 15m backoff)
// 4. Instant 3rd-party -> Gemini Neon fallback
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { loadActiveHandoff, markHandoffConsumed } from "./failover-handoff.mjs";

const API_URL = required("PAPERCLIP_API_URL");
const API_BASE = API_URL.endsWith("/api") ? API_URL : `${API_URL}/api`;
const API_KEY = process.env.PAPERCLIP_API_KEY || "";
const COMPANY_ID = required("PAPERCLIP_COMPANY_ID");
const AGENT_ID = process.env.PAPERCLIP_AGENT_ID || "";
const TASK_ID = process.env.PAPERCLIP_TASK_ID || "";
const WAKE_REASON = process.env.PAPERCLIP_WAKE_REASON || "heartbeat";
const RUN_ID = process.env.PAPERCLIP_RUN_ID || "";
const WORKSPACE = process.env.PAPERCLIP_WORKSPACE_CWD || `${root}`;
const INSTRUCTIONS_PATH = process.env.AGENT_INSTRUCTIONS_PATH || `${root}/agents/antigravity.md`;
const AGENT_ROLE_LABEL = process.env.AGENT_ROLE_LABEL || "antigravity";
const AGY_BIN = process.env.AGY_BIN || "agy";
const STATE_DIR = `${root}/.state`;
const PACE_DIR = path.join(STATE_DIR, "pacing");
const LOCK_DIR = path.join(PACE_DIR, "agy.lock");
const PACE_FILE = path.join(PACE_DIR, "agy-pace.json");
const ROUTING_LOG = path.join(STATE_DIR, "model-routing.log");
const THIRD_PARTY_COOLDOWN_FILE = path.join(STATE_DIR, "agy-3p-cooldown.json");

const MIN_GAP_MS = 35_000;
const JITTER_MS = 30_000;
const MAX_CONSEC_FAILS = 2;
const BREAKER_COOLDOWN_MS = 15 * 60 * 1000;

fs.mkdirSync(PACE_DIR, { recursive: true });

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}
function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function isPidAlive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }

async function acquireLock() {
  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    try {
      fs.mkdirSync(LOCK_DIR);
      fs.writeFileSync(path.join(LOCK_DIR, "pid"), String(process.pid));
      return;
    } catch {
      try {
        const pid = Number(fs.readFileSync(path.join(LOCK_DIR, "pid"), "utf8").trim());
        if (pid && !isPidAlive(pid)) {
          fs.rmSync(LOCK_DIR, { recursive: true, force: true });
          continue;
        }
      } catch {}
      await sleep(2000);
    }
  }
  console.error("[agy-safe] Timed out waiting for single-flight lock.");
  process.exit(1);
}

function releaseLock() {
  try { fs.rmSync(LOCK_DIR, { recursive: true, force: true }); } catch {}
}

process.on("SIGINT", () => { releaseLock(); process.exit(130); });
process.on("SIGTERM", () => { releaseLock(); process.exit(143); });

// Circuit breaker check
const preState = readJson(PACE_FILE, { lastEndedAt: 0, consecutiveFails: 0, breakerUntil: 0 });
if (preState.breakerUntil && preState.breakerUntil > Date.now()) {
  const minsLeft = Math.ceil((preState.breakerUntil - Date.now()) / 60000);
  console.error(`[agy-safe] Circuit breaker active after repeated failures; cooling down (~${minsLeft}m left) to protect account.`);
  process.exit(1);
}

function isThirdPartyAgyModel(model) { return /^claude-/i.test(model || ""); }
function geminiFallbackFor(model) { return /opus/i.test(model || "") ? "gemini-4-neon-high" : "gemini-4-neon-medium"; }
function isThirdPartyCooledDown() {
  const c = readJson(THIRD_PARTY_COOLDOWN_FILE, null);
  return Boolean(c && c.until && c.until > Date.now());
}
function parseResetMs(text) {
  const m = text.match(/Resets?\s+in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i);
  if (m && (m[1] || m[2] || m[3])) {
    return (Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) + 60) * 1000;
  }
  return 60 * 60 * 1000;
}

async function apiGet(p) {
  const headers = { "Content-Type": "application/json" };
  if (API_KEY) headers.Authorization = `Bearer ${API_KEY}`;
  if (RUN_ID) headers["X-Paperclip-Run-Id"] = RUN_ID;
  const res = await fetch(`${API_BASE}${p}`, { headers });
  if (!res.ok) return null;
  return res.json();
}

function selectAgyModel(issue) {
  let chosen;
  if (process.env.AGY_MODEL_PINNED) {
    chosen = { model: process.env.AGY_MODEL_PINNED, reason: `pinned (${AGENT_ROLE_LABEL})` };
  } else {
    const text = `${issue?.title || ""}\n${issue?.description || ""}`;
    const explicitTag = text.match(/\[TIER:(S|M|L|XL)\]/i);
    const map = { S: "gemini-helium-medium", M: "gemini-4-neon-medium", L: "gemini-4-neon-high", XL: "gemini-4-neon-xhigh" };
    if (explicitTag) {
      chosen = { model: map[explicitTag[1].toUpperCase()], reason: `issue tag [TIER:${explicitTag[1].toUpperCase()}]` };
    } else if (process.env.AGY_TIER_EXPLICIT && process.env.AGY_MODEL) {
      chosen = { model: process.env.AGY_MODEL, reason: `routed tier=${process.env.AGY_TIER_EXPLICIT}` };
    } else if (!issue) {
      chosen = { model: "gemini-helium-low", reason: "idle heartbeat" };
    } else {
      const prio = (issue.priority || "medium").toLowerCase();
      const hardKeywords = /(架构|重构|攻坚|死循环|疑难|可视化|图表|数学|算法|多页面|设计系统|redesign|refactor|architecture)/i;
      const tinyKeywords = /(文案|错别字|微调|颜色|间距|typo|copy)/i;
      if (prio === "urgent") chosen = { model: "gemini-4-neon-xhigh", reason: "priority=urgent" };
      else if (prio === "high" || hardKeywords.test(text) || text.length > 1500) chosen = { model: "gemini-4-neon-high", reason: "high priority or complex scope" };
      else if (prio === "low" || (tinyKeywords.test(text) && text.length < 400)) chosen = { model: "gemini-helium-medium", reason: "low priority / tiny tweak" };
      else chosen = { model: process.env.AGY_MODEL || "gemini-4-neon-medium", reason: "standard medium task" };
    }
  }
  if (isThirdPartyAgyModel(chosen.model) && isThirdPartyCooledDown()) {
    return { model: geminiFallbackFor(chosen.model), reason: `${chosen.reason} -> Gemini fallback` };
  }
  return chosen;
}

async function gatherContext() {
  const sections = [];
  if (fs.existsSync(INSTRUCTIONS_PATH)) sections.push(fs.readFileSync(INSTRUCTIONS_PATH, "utf8"));
  sections.push(
    [
      "## 当前 Paperclip 运行上下文",
      `- PAPERCLIP_API_URL: ${API_BASE}`,
      `- PAPERCLIP_COMPANY_ID: ${COMPANY_ID}`,
      `- PAPERCLIP_AGENT_ID: ${AGENT_ID}`,
      `- PAPERCLIP_TASK_ID: ${TASK_ID || "(none)"}`,
      `- PAPERCLIP_WAKE_REASON: ${WAKE_REASON}`,
      `- WORKSPACE: ${WORKSPACE}`,
      `- 提示：更新 Issue 或发表评论请调用 ${API_BASE}/issues/<issueId> (PATCH) 与 ${API_BASE}/issues/<issueId>/comments (POST)，带上 Authorization: Bearer $PAPERCLIP_API_KEY（如有）。`,
    ].join("\n")
  );

  let activeIssue = null;
  if (TASK_ID) {
    activeIssue = await apiGet(`/issues/${TASK_ID}`);
    if (activeIssue) {
      sections.push([`## 指派任务 (${activeIssue.identifier || activeIssue.id})`, `- 标题: ${activeIssue.title}`, `- 优先级: ${activeIssue.priority || "medium"}`, `- 状态: ${activeIssue.status}`, `- 描述:\n${activeIssue.description || "(无)"}`].join("\n"));
      const comments = await apiGet(`/issues/${TASK_ID}/comments`);
      if (Array.isArray(comments) && comments.length > 0) {
        sections.push(`## 最近评论\n${comments.slice(-6).map((c) => `- [${c.createdAt}] ${c.body}`).join("\n")}`);
      }
    }
  } else if (AGENT_ID) {
    const issues = await apiGet(`/companies/${COMPANY_ID}/issues?assigneeAgentId=${encodeURIComponent(AGENT_ID)}&status=todo,in_progress,blocked`);
    if (Array.isArray(issues) && issues.length > 0) {
      activeIssue = issues.find((i) => i.status === "in_progress") || issues[0];
      sections.push(`## 待处理任务列表\n${issues.slice(0, 5).map((i) => `- ${i.identifier || i.id} [${i.status}]: ${i.title}`).join("\n")}`);
      const comments = await apiGet(`/issues/${activeIssue.id}/comments`);
      if (Array.isArray(comments) && comments.length > 0) {
        sections.push(`## 当前主任务 (${activeIssue.identifier || activeIssue.id}) 最近评论\n${comments.slice(-6).map((c) => `- [${c.createdAt}] ${c.body}`).join("\n")}`);
      }
    } else {
      // Zero-cost skip: no actionable work, don't even call the LLM API!
      return { prompt: null, activeIssue: null };
    }
  }

  // Peek mid-task failover handoff envelope if present & unconsumed for this issue
  let activeHandoff = null;
  if (activeIssue?.id) {
    activeHandoff = loadActiveHandoff(activeIssue.id);
    if (activeHandoff?.markdown) {
      sections.push(
        `## ⚠️ 上一棒 Harness 交接摘要（必须优先阅读并从中断点继续，严禁新建重复任务）\n${activeHandoff.markdown}`
      );
    }
  }
  return { prompt: sections.join("\n\n---\n\n"), activeIssue, activeHandoff };
}

function runAgyOnce(model, prompt) {
  return new Promise((resolve) => {
    const args = ["-p", prompt, "--model", model, "--dangerously-skip-permissions", "--output-format", "text"];
    const child = spawn(AGY_BIN, args, {
      cwd: WORKSPACE,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    });
    let stderrBuf = "";
    child.stdout.on("data", (d) => process.stdout.write(d));
    child.stderr.on("data", (d) => { stderrBuf += d.toString(); process.stderr.write(d); });
    child.on("error", (err) => resolve({ code: 1, stderr: err.message }));
    child.on("exit", (code) => resolve({ code: code ?? 1, stderr: stderrBuf }));
  });
}

const { prompt, activeIssue, activeHandoff } = await gatherContext();
if (!prompt) {
  console.log("HEARTBEAT_IDLE (no actionable tasks; skipped LLM call)");
  process.exit(0);
}

await acquireLock();
try {
  const state = readJson(PACE_FILE, { lastEndedAt: 0, consecutiveFails: 0, breakerUntil: 0 });
  const elapsed = Date.now() - (state.lastEndedAt || 0);
  const targetGap = MIN_GAP_MS + Math.floor(Math.random() * JITTER_MS);
  if (state.lastEndedAt && elapsed < targetGap) {
    await sleep(targetGap - elapsed);
  }

  const { model: selectedModel, reason: routeReason } = selectAgyModel(activeIssue);
  try {
    fs.appendFileSync(ROUTING_LOG, `[${new Date().toISOString()}] ${AGENT_ROLE_LABEL} (agy-safe) -> ${selectedModel} (${routeReason}) for ${activeIssue?.identifier || "heartbeat"}\n`);
  } catch {}

  let res = await runAgyOnce(selectedModel, prompt);

  if (res.code !== 0 && isThirdPartyAgyModel(selectedModel) && /(third-party|RESOURCE_EXHAUSTED|429|limit|quota)/i.test(res.stderr)) {
    const until = Date.now() + parseResetMs(res.stderr);
    writeJson(THIRD_PARTY_COOLDOWN_FILE, { until, resetAt: new Date(until).toISOString(), reason: "agy 3rd-party 429" });
    const fbModel = geminiFallbackFor(selectedModel);
    await sleep(5000);
    res = await runAgyOnce(fbModel, prompt);
  }

  // Peek-then-Consume: only mark the handoff envelope consumed after the relay run succeeds
  if (res.code === 0 && activeIssue?.id && activeHandoff?.handoffKey) {
    markHandoffConsumed(activeIssue.id, { handoffKey: activeHandoff.handoffKey, runId: RUN_ID || undefined });
  }

  const nextFails = res.code === 0 ? 0 : (state.consecutiveFails || 0) + 1;
  const breakerUntil = nextFails >= MAX_CONSEC_FAILS ? Date.now() + BREAKER_COOLDOWN_MS : 0;
  writeJson(PACE_FILE, { lastEndedAt: Date.now(), consecutiveFails: nextFails, breakerUntil });

  releaseLock();
  process.exit(res.code);
} catch (err) {
  releaseLock();
  console.error("[agy-safe] unexpected error:", err.message);
  process.exit(1);
}
