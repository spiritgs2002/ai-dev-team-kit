#!/usr/bin/env node
import { root, required } from './config.mjs';
// Provider Failover Watchdog with Mid-Task Harness Relay
// - 2-provider hot-standby: Antigravity (Gemini Native) <-> Codex (Claude fully exited 2026-12-28)
// - Triggers on: hard rate-limit (429/RESOURCE_EXHAUSTED), execution timeout, circuit breaker / consecutive failures
// - Mid-task handoff: generates structured handoff summary, posts idempotent comment on the same issue,
//   persists local handoff envelope, and serial-wakes the fallback harness without creating duplicate issues.
// - Notification policy: hard switches only, Beijing time, 2h dedupe, restore closure for hard switches only.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  WORKSPACE,
  STATE_DIR,
  formatBeijingTime,
  writeFileAtomic,
  classifyFailure,
  extractRunIssueId,
  buildHandoffSummary,
  saveHandoffEnvelope,
  loadActiveHandoff,
  markHandoffConsumed,
  isDuplicateHandoff,
  countRecentIssueHandoffs,
} from "./failover-handoff.mjs";

const API_BASE = required("PAPERCLIP_API_URL").replace(/\/api$/, "") + "/api";
const COMPANY_ID = required("PAPERCLIP_COMPANY_ID");
const CONFIG_FILE = path.join(STATE_DIR, "provider-failover-config.json");
const STATE_FILE = path.join(STATE_DIR, "provider-failover-state.json");
const LOG_FILE = path.join(STATE_DIR, "provider-failover.log");
const FULL_PATH = process.env.PATH;
const PROVIDERS = ["codex", "antigravity"];

fs.mkdirSync(STATE_DIR, { recursive: true });

// 2-provider hot-standby: Antigravity (Gemini Native) <-> Codex.
// Local-Privacy-32B (Ollama) is intentionally excluded from cloud failover.
const ROLE_PROFILES = {
  "CEO-PM": {
    instructions: `${WORKSPACE}/agents/CEO-PM.md`,
    primary: "antigravity",
    providers: {
      antigravity: { kind: "antigravity", agyModel: "gemini-4-neon-medium" },
      codex:       { kind: "codex", model: "gpt-6.2-sol", reasoning: "medium" },
    },
    fallbackOrder: ["codex"],
  },
  "Architect": {
    instructions: `${WORKSPACE}/agents/Architect.md`,
    primary: "antigravity",
    providers: {
      antigravity: { kind: "antigravity", agyModel: "gemini-4-neon-high" },
      codex:       { kind: "codex", model: "gpt-6.3-astra", reasoning: "medium" },
    },
    fallbackOrder: ["codex"],
  },
  "Fullstack-Engineer": {
    instructions: `${WORKSPACE}/agents/Fullstack-Engineer.md`,
    primary: "codex",
    providers: {
      codex:       { kind: "codex", model: "gpt-6.3-astra", reasoning: "low" },
      antigravity: { kind: "antigravity", agyModel: "gemini-4-neon-high" },
    },
    fallbackOrder: ["antigravity"],
  },
  "antigravity": {
    instructions: `${WORKSPACE}/agents/antigravity.md`,
    primary: "antigravity",
    providers: {
      antigravity: { kind: "antigravity", agyModel: "gemini-4-neon-medium", autoTier: true },
      codex:       { kind: "codex", model: "gpt-6.3-astra", reasoning: "low" },
    },
    fallbackOrder: ["codex"],
  },
  "QA-Reviewer": {
    instructions: `${WORKSPACE}/agents/QA-Reviewer.md`,
    primary: "antigravity",
    providers: {
      antigravity: { kind: "antigravity", agyModel: "gemini-4-neon-high" },
      codex:       { kind: "codex", model: "gpt-6.2-sol", reasoning: "medium" },
    },
    fallbackOrder: ["codex"],
  },
  "DevOps-Deployer": {
    instructions: `${WORKSPACE}/agents/DevOps-Deployer.md`,
    primary: "codex",
    providers: {
      codex:       { kind: "codex", model: "gpt-6.2-sol", reasoning: "low" },
      antigravity: { kind: "antigravity", agyModel: "gemini-helium-medium" },
    },
    fallbackOrder: ["antigravity"],
  },
};

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  fs.appendFileSync(LOG_FILE, line);
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeJson(file, data) {
  writeFileAtomic(file, JSON.stringify(data, null, 2));
}

async function api(method, endpoint, body) {
  const headers = { ...(process.env.PAPERCLIP_API_KEY && {Authorization: "Bearer " + process.env.PAPERCLIP_API_KEY}), "Content-Type": "application/json" };
  const res = await fetch(`${API_BASE}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) throw new Error(`${method} ${endpoint} -> ${res.status}: ${typeof json === "string" ? json : JSON.stringify(json)}`);
  return json;
}

function notifyFeishu(title, body, enabled) {
  if (!enabled) return;
  try {
    execFileSync(process.execPath, [`${WORKSPACE}/scripts/notify-feishu.mjs`, title, body], {
      timeout: 15000,
      stdio: "ignore",
    });
  } catch (e) {
    log(`WARN: Feishu notify failed: ${e.message}`);
  }
}

function detectCurrentProvider(agent) {
  if (agent.adapterType === "codex_local") return "codex";
  if (agent.adapterType === "process") return "antigravity";
  return "unknown";
}

function buildPatchBody(agentName, spec) {
  const role = ROLE_PROFILES[agentName];
  if (spec.kind === "codex") {
    return {
      runner: "legacy",
      adapterType: "codex_local",
      adapterConfig: {
        engine: "cli",
        command: `${root}/scripts/codex-safe-wrapper.mjs`,
        cwd: WORKSPACE,
        instructionsFilePath: role.instructions,
        model: spec.model,
        modelReasoningEffort: spec.reasoning || "medium",
        dangerouslyBypassApprovalsAndSandbox: true,
        extraArgs: ["--skip-git-repo-check", "-c", "mcp_servers={}", "-c", "notify=[]"],
        timeoutSec: 900,
        graceSec: 15,
        env: { PATH: FULL_PATH, HOME: process.env.HOME },
      },
    };
  }
  if (spec.kind === "antigravity") {
    const env = {
      PATH: FULL_PATH,
      HOME: process.env.HOME,
      AGY_BIN: process.env.AGY_BIN || "agy",
      AGY_MODEL: spec.agyModel,
      AGENT_INSTRUCTIONS_PATH: role.instructions,
      AGENT_ROLE_LABEL: agentName,
    };
    if (!spec.autoTier) {
      env.AGY_MODEL_PINNED = spec.agyModel;
    }
    return {
      adapterType: "process",
      adapterConfig: {
        command: process.execPath,
        args: [`${WORKSPACE}/scripts/run-antigravity-agent.mjs`],
        cwd: WORKSPACE,
        timeoutSec: 900,
        graceSec: 15,
        env,
      },
    };
  }
  throw new Error(`Unsupported provider kind: ${spec.kind}`);
}

function parseCooldownMinutes(errText, defaultMins) {
  const minMatch = errText.match(/in\s+(\d+)\s*(?:m|min|minute)/i);
  if (minMatch) return Math.max(5, Math.min(300, Number(minMatch[1]) + 2));
  const hrMatch = errText.match(/in\s+(\d+)\s*(?:h|hr|hour)/i);
  if (hrMatch) return Math.max(15, Math.min(360, Number(hrMatch[1]) * 60 + 5));
  return defaultMins;
}

function resolveRunProvider(run, agentMap) {
  const runAdapter = run.adapterType || run.adapter || run.contextSnapshot?.adapterType;
  if (runAdapter === "codex_local") return "codex";
  if (runAdapter === "process") return "antigravity";
  const a = agentMap.get(run.agentId);
  if (!a) return null;
  if (!ROLE_PROFILES[a.name]) return null; // skip Local-Privacy-32B etc.
  return detectCurrentProvider(a);
}

async function computeUsage5h(agents, runs, windowHours) {
  const cutoff = Date.now() - windowHours * 3600 * 1000;
  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const stats = {
    codex: { runs: 0, tokens: 0 },
    antigravity: { runs: 0, tokens: 0 },
  };
  for (const r of runs) {
    const ts = Date.parse(r.createdAt || r.startedAt || 0);
    if (!ts || ts < cutoff) continue;
    const prov = resolveRunProvider(r, agentMap);
    if (!prov || !stats[prov]) continue;
    stats[prov].runs += 1;
    const u = r.usageJson || r.usage || {};
    const tok = Number(
      u.totalTokens ||
      u.total_tokens ||
      ((u.inputTokens || u.input_tokens || 0) + (u.outputTokens || u.output_tokens || 0)) ||
      0
    );
    stats[prov].tokens += tok;
  }
  return stats;
}

function enqueueWake(state, item) {
  state.pendingWakeQueue = Array.isArray(state.pendingWakeQueue) ? state.pendingWakeQueue : [];
  const exists = state.pendingWakeQueue.some(
    (q) => q.issueId === item.issueId && q.agentId === item.agentId
  );
  if (!exists) {
    state.pendingWakeQueue.push(item);
  }
}

async function pickTargetIssueForAgent(agent, cooldownMeta) {
  // 1. Prefer the exact issue that failed on the previous harness
  if (cooldownMeta?.failedIssueId && (!cooldownMeta.failedAgentId || cooldownMeta.failedAgentId === agent.id)) {
    try {
      const issue = await api("GET", `/issues/${cooldownMeta.failedIssueId}`);
      if (
        issue &&
        issue.assigneeAgentId === agent.id &&
        ["todo", "in_progress"].includes(issue.status)
      ) {
        return issue;
      }
    } catch {}
  }

  // 2. Fallback: pick agent's active in_progress issue first, then todo
  try {
    const pending = await api("GET", `/companies/${COMPANY_ID}/issues?assigneeAgentId=${agent.id}&status=in_progress,todo`);
    if (Array.isArray(pending) && pending.length > 0) {
      const inProg = pending.find((i) => i.status === "in_progress");
      return inProg || pending[0];
    }
  } catch {}
  return null;
}

async function performHandoffForSwitch({
  agent,
  agentName,
  fromProvider,
  toProvider,
  toModel,
  reason,
  cooldownMeta,
  state,
  cfg,
  now,
  opts,
}) {
  const issue = await pickTargetIssueForAgent(agent, cooldownMeta);
  if (!issue) return null;

  const maxHandoffs = cfg.maxHandoffsPerIssue2h || 4;
  const recentCount = countRecentIssueHandoffs(issue.id, state.handoffHistory, 2 * 3600 * 1000, now);
  if (recentCount >= maxHandoffs) {
    const loopMsg = `[FAILOVER_HANDOFF] ⚠️ 熔断保护：Issue ${issue.identifier || issue.id} 在 2 小时内已触发 ${recentCount} 次 harness 切换接力（上限 ${maxHandoffs} 次），已停止自动乒乓切换，请人工介入排查。`;
    log(`HANDOFF LOOP GUARD triggered for ${issue.identifier || issue.id} (count=${recentCount})`);
    try {
      await api("POST", `/issues/${issue.id}/comments`, { body: loopMsg });
    } catch {}
    notifyFeishu(
      "接力切换熔断 · 需人工介入",
      `北京时间 ${formatBeijingTime(now)}\nIssue ${issue.identifier || issue.id}（岗位 ${agentName}）2 小时内已切换接力 ${recentCount} 次，已停止自动重试，避免重复消耗。`,
      cfg.notifyFeishu !== false && !opts.silent
    );
    return { issue, blockedByLoopGuard: true };
  }

  let existingComments = [];
  try {
    const c = await api("GET", `/issues/${issue.id}/comments`);
    if (Array.isArray(c)) existingComments = c;
  } catch {}

  const workspaceCwd = issue.currentExecutionWorkspace?.cwd || WORKSPACE;
  const failedRun = cooldownMeta?.failedRunId
    ? { id: cooldownMeta.failedRunId, status: cooldownMeta.triggerType }
    : null;

  const summary = buildHandoffSummary({
    issue,
    agentName,
    fromProvider,
    toProvider,
    toModel,
    triggerReason: reason,
    failedRun,
    runLogTail: cooldownMeta?.logSnippet || "",
    workspaceCwd,
    existingComments,
    now,
  });

  const duplicate = isDuplicateHandoff(summary.handoffKey, existingComments, state.handoffHistory);
  let envelope = null;
  if (!duplicate) {
    envelope = saveHandoffEnvelope(issue.id, agentName, summary);
    try {
      await api("POST", `/issues/${issue.id}/comments`, { body: summary.markdown });
      log(`HANDOFF COMMENT posted on ${issue.identifier || issue.id} (${summary.handoffKey})`);
    } catch (e) {
      log(`WARN: failed to post handoff comment on ${issue.identifier || issue.id}: ${e.message}`);
    }
    state.handoffHistory = [...(state.handoffHistory || []), summary.meta].slice(-100);
  } else {
    log(`HANDOFF DEDUPED for ${issue.identifier || issue.id} (${summary.handoffKey})`);
  }

  const wakeReason = envelope
    ? `Resuming after provider failover (${fromProvider} -> ${toProvider}). Read handoff summary in issue comments or ${envelope.mdPath} and continue the same issue without recreating it.`
    : `Resuming after provider failover (${fromProvider} -> ${toProvider}). Continue the same issue.`;

  enqueueWake(state, {
    agentId: agent.id,
    agentName,
    issueId: issue.id,
    issueRef: issue.identifier || issue.id,
    handoffKey: summary.handoffKey,
    reason: wakeReason,
    enqueuedAt: new Date(now).toISOString(),
  });

  return { issue, summary, envelope, duplicate };
}

async function processSerialWakeQueue(agents, state, opts = {}) {
  state.pendingWakeQueue = Array.isArray(state.pendingWakeQueue) ? state.pendingWakeQueue : [];
  if (state.pendingWakeQueue.length === 0) return [];
  if (opts.noWake) return [];

  // Enforce strict serial execution: never wake another agent if ANY agent is running
  const runningAgents = agents.filter((a) => a.status === "running");
  if (runningAgents.length > 0) {
    log(`SERIAL GUARD: ${runningAgents.map((a) => a.name).join(", ")} currently running; deferring ${state.pendingWakeQueue.length} queued wake(s).`);
    return [];
  }

  const woke = [];
  while (state.pendingWakeQueue.length > 0) {
    const next = state.pendingWakeQueue.shift();
    try {
      const issue = await api("GET", `/issues/${next.issueId}`);
      if (!issue || !["todo", "in_progress"].includes(issue.status) || issue.assigneeAgentId !== next.agentId) {
        log(`WAKE SKIPPED (issue closed or reassigned): ${next.agentName} on ${next.issueRef}`);
        continue;
      }
      await api("POST", `/agents/${next.agentId}/heartbeat/invoke`, {
        reason: next.reason,
        issueId: next.issueId,
      });
      log(`SERIAL RE-WOKE ${next.agentName} on ${next.issueRef} (handoff=${next.handoffKey || "n/a"})`);
      woke.push(next);
      // Only wake 1 agent per watchdog cycle to preserve strict serial execution
      break;
    } catch (e) {
      log(`WARN: wake failed for ${next.agentName} on ${next.issueRef}: ${e.message}`);
    }
  }
  return woke;
}

export async function reconcile(opts = {}) {
  const cfg = readJson(CONFIG_FILE, {
    enabled: true,
    windowHours: 5,
    softThresholdRatio: 0.90,
    restoreThresholdRatio: 0.70,
    defaultCooldownMinutes: 90,
    timeoutCooldownMinutes: 20,
    consecutiveFailureThreshold: 2,
    consecutiveFailureWindowMinutes: 30,
    consecutiveFailureCooldownMinutes: 30,
    maxHandoffsPerIssue2h: 4,
    notifyFeishu: true,
    providerBudgets5h: {
      codex: { maxRuns: 30, maxTokens: 6000000 },
      antigravity: { maxRuns: 120, maxTokens: 24000000 },
    },
  });

  const envFlag = (process.env.FAILOVER_ENABLED || "").trim().toLowerCase();
  const failoverEnabled = envFlag ? !["0", "false", "no", "off"].includes(envFlag) : cfg.enabled !== false;
  if (!failoverEnabled && !opts.statusOnly) {
    log("INFO: provider failover disabled via FAILOVER_ENABLED=false or config.enabled=false; skipping reconcile.");
    return { disabled: true, switched: [], switchedHard: [], restored: [], restoredHard: [], woke: [] };
  }

  const state = readJson(STATE_FILE, {
    cooldowns: {},
    seenRunIds: [],
    activeOverrides: {},
    recentFailures: {},
    handoffHistory: [],
    pendingWakeQueue: [],
    lastNotifyAt: {},
  });
  state.cooldowns = state.cooldowns || {};
  state.activeOverrides = state.activeOverrides || {};
  state.recentFailures = state.recentFailures || {};
  state.handoffHistory = state.handoffHistory || [];
  state.pendingWakeQueue = state.pendingWakeQueue || [];
  state.lastNotifyAt = state.lastNotifyAt || {};

  // Clean up any legacy claude keys from state
  delete state.cooldowns.claude;
  delete state.recentFailures.claude;
  delete state.lastNotifyAt.claude;

  const [agents, runsRaw] = await Promise.all([
    api("GET", `/companies/${COMPANY_ID}/agents`),
    api("GET", `/companies/${COMPANY_ID}/heartbeat-runs?limit=80`),
  ]);
  const runs = Array.isArray(runsRaw) ? runsRaw : (runsRaw.runs || []);
  const agentById = new Map(agents.map((a) => [a.id, a]));
  const agentByName = new Map(agents.map((a) => [a.name, a]));
  const now = Date.now();

  // Track latest succeeded run timestamp per provider so consecutive-failure counter resets on success,
  // and mark any active handoff envelope for that issue as consumed (Peek-then-Consume closure for Codex & Agy).
  const latestSuccessTs = {};
  for (const r of runs) {
    if (r.status !== "succeeded") continue;
    const prov = resolveRunProvider(r, agentById);
    if (!prov || !PROVIDERS.includes(prov)) continue;
    const ts = Date.parse(r.finishedAt || r.updatedAt || r.createdAt || 0);
    if (ts && ts > (latestSuccessTs[prov] || 0)) latestSuccessTs[prov] = ts;
    const succeededIssueId = extractRunIssueId(r);
    if (succeededIssueId && ts) {
      const activeHandoff = loadActiveHandoff(succeededIssueId);
      if (activeHandoff && ts >= Date.parse(activeHandoff.createdAt || 0)) {
        if (markHandoffConsumed(succeededIssueId, { handoffKey: activeHandoff.handoffKey, runId: r.id, now })) {
          log(`HANDOFF CONSUMED by succeeded run ${r.id} on ${succeededIssueId}`);
        }
      }
    }
  }

  // 1. Detect newly failed / timed_out runs: hard rate-limit, timeout, circuit breaker, consecutive failures
  const seen = new Set(state.seenRunIds || []);
  const failWindowMs = (cfg.consecutiveFailureWindowMinutes || 30) * 60 * 1000;
  const failThreshold = cfg.consecutiveFailureThreshold || 2;

  // Sort ascending by time so consecutive failure tracking is chronological
  const recentRuns = [...runs].sort(
    (a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0)
  );

  for (const r of recentRuns) {
    if (seen.has(r.id)) continue;
    if (r.status !== "failed" && r.status !== "error" && r.status !== "timed_out") continue;
    seen.add(r.id);

    const runTs = Date.parse(r.finishedAt || r.updatedAt || r.createdAt || 0);
    if (runTs && now - runTs > 20 * 60 * 1000) continue; // stale failure: ignore

    const prov = resolveRunProvider(r, agentById);
    if (!prov || !PROVIDERS.includes(prov)) continue;

    let logSnippet = "";
    try {
      const logRes = await fetch(`${API_BASE}/heartbeat-runs/${r.id}/log`);
      if (logRes.ok) logSnippet = (await logRes.text()).slice(-1500);
    } catch {}

    const errBlob = `${r.errorCode || ""} ${r.error || ""} ${r.stderrExcerpt || ""} ${logSnippet}`;
    const classified = classifyFailure(r, errBlob, prov);
    const a = agentById.get(r.agentId);
    const failedIssueId = extractRunIssueId(r);

    if (classified.kind === "ignore_3p") {
      log(`INFO: agy 3rd-party limit seen on run ${r.id}; handled in-process via Gemini Neon fallback.`);
      continue;
    }

    if (classified.kind === "stay") {
      log(`INFO: non-switchable failure on ${prov} (agent=${a?.name}, issue=${failedIssueId || "n/a"}, run=${r.id}, stay=${classified.stayReason}); staying on current harness.`);
      continue;
    }

    if (classified.kind === "hard_rate_limit") {
      const mins = parseCooldownMinutes(errBlob, cfg.defaultCooldownMinutes || 90);
      const until = now + mins * 60 * 1000;
      state.cooldowns[prov] = {
        until,
        reason: classified.label,
        triggerType: "hard_rate_limit",
        failedRunId: r.id,
        failedAgentId: r.agentId,
        failedIssueId,
        logSnippet: logSnippet.slice(-800),
        detectedAt: new Date(now).toISOString(),
      };
      log(`HARD LIMIT detected on ${prov} (agent=${a?.name}, issue=${failedIssueId || "n/a"}, run=${r.id}). Cooling down ${mins}m until ${new Date(until).toISOString()}`);
    } else if (classified.kind === "overload") {
      const mins = cfg.overloadCooldownMinutes || 20;
      const until = now + mins * 60 * 1000;
      state.cooldowns[prov] = {
        until,
        reason: classified.label,
        triggerType: "overload",
        failedRunId: r.id,
        failedAgentId: r.agentId,
        failedIssueId,
        logSnippet: logSnippet.slice(-800),
        detectedAt: new Date(now).toISOString(),
      };
      log(`OVERLOAD detected on ${prov} (agent=${a?.name}, issue=${failedIssueId || "n/a"}, run=${r.id}). Triggering relay cooldown ${mins}m.`);
    } else if (classified.kind === "auth_expired") {
      const mins = cfg.authCooldownMinutes || 60;
      const until = now + mins * 60 * 1000;
      state.cooldowns[prov] = {
        until,
        reason: classified.label,
        triggerType: "auth_expired",
        failedRunId: r.id,
        failedAgentId: r.agentId,
        failedIssueId,
        logSnippet: logSnippet.slice(-800),
        detectedAt: new Date(now).toISOString(),
      };
      log(`AUTH EXPIRED detected on ${prov} (agent=${a?.name}, issue=${failedIssueId || "n/a"}, run=${r.id}). Triggering relay cooldown ${mins}m.`);
    } else if (classified.kind === "timeout") {
      const mins = cfg.timeoutCooldownMinutes || 20;
      const until = now + mins * 60 * 1000;
      state.cooldowns[prov] = {
        until,
        reason: classified.label,
        triggerType: "timeout",
        failedRunId: r.id,
        failedAgentId: r.agentId,
        failedIssueId,
        logSnippet: logSnippet.slice(-800),
        detectedAt: new Date(now).toISOString(),
      };
      log(`TIMEOUT detected on ${prov} (agent=${a?.name}, issue=${failedIssueId || "n/a"}, run=${r.id}). Triggering relay cooldown ${mins}m.`);
    } else if (classified.kind === "circuit_breaker") {
      const mins = cfg.consecutiveFailureCooldownMinutes || 30;
      const until = now + mins * 60 * 1000;
      state.cooldowns[prov] = {
        until,
        reason: classified.label,
        triggerType: "circuit_breaker",
        failedRunId: r.id,
        failedAgentId: r.agentId,
        failedIssueId,
        logSnippet: logSnippet.slice(-800),
        detectedAt: new Date(now).toISOString(),
      };
      log(`CIRCUIT BREAKER detected on ${prov} (agent=${a?.name}, issue=${failedIssueId || "n/a"}, run=${r.id}). Triggering relay cooldown ${mins}m.`);
    } else {
      // Track consecutive generic failures within sliding window (ignoring failures before latest success)
      const prevList = (state.recentFailures[prov] || []).filter(
        (f) => now - f.ts <= failWindowMs && f.ts > (latestSuccessTs[prov] || 0)
      );
      if (runTs > (latestSuccessTs[prov] || 0)) {
        prevList.push({ ts: runTs || now, runId: r.id, agentId: r.agentId, issueId: failedIssueId });
      }
      state.recentFailures[prov] = prevList.slice(-10);

      if (prevList.length >= failThreshold) {
        const mins = cfg.consecutiveFailureCooldownMinutes || 30;
        const until = now + mins * 60 * 1000;
        state.cooldowns[prov] = {
          until,
          reason: `consecutive failures (${prevList.length}x in ${cfg.consecutiveFailureWindowMinutes || 30}m)`,
          triggerType: "consecutive_failure",
          failedRunId: r.id,
          failedAgentId: r.agentId,
          failedIssueId,
          logSnippet: logSnippet.slice(-800),
          detectedAt: new Date(now).toISOString(),
        };
        state.recentFailures[prov] = [];
        log(`CONSECUTIVE FAILURES (${prevList.length}x) on ${prov} (agent=${a?.name}, issue=${failedIssueId || "n/a"}). Triggering relay cooldown ${mins}m.`);
      }
    }
  }
  state.seenRunIds = [...seen].slice(-200);

  // 2. Expire finished cooldowns
  for (const prov of Object.keys(state.cooldowns)) {
    if (state.cooldowns[prov].until <= now) {
      log(`COOLDOWN EXPIRED for ${prov}, eligible to restore.`);
      delete state.cooldowns[prov];
    }
  }

  // 3. Compute 5h sliding window usage ratios (soft threshold - silent offload only)
  const usage5h = await computeUsage5h(agents, runs, cfg.windowHours || 5);
  const softOffload = {};
  for (const prov of PROVIDERS) {
    const budget = cfg.providerBudgets5h?.[prov] || { maxRuns: 50, maxTokens: 10000000 };
    const runRatio = usage5h[prov].runs / (budget.maxRuns || 50);
    const tokRatio = usage5h[prov].tokens / (budget.maxTokens || 10000000);
    const ratio = Math.max(runRatio, tokRatio);
    const currentlyOverridden = Object.values(state.activeOverrides).some((o) => o.from === prov);
    const threshold = currentlyOverridden ? (cfg.restoreThresholdRatio || 0.70) : (cfg.softThresholdRatio || 0.90);
    if (ratio >= threshold) {
      softOffload[prov] = { ratio: Number(ratio.toFixed(2)), runs: usage5h[prov].runs, tokens: usage5h[prov].tokens };
    }
  }

  const isUnavailable = (prov) => Boolean(state.cooldowns[prov] || softOffload[prov]);

  if (opts.statusOnly) {
    const statusObj = {
      enabled: failoverEnabled,
      usage5h,
      cooldowns: state.cooldowns,
      softOffload,
      activeOverrides: state.activeOverrides,
      pendingWakeQueue: state.pendingWakeQueue,
      lastRouteChange: state.lastRouteChange || null,
      recentHandoffs: state.handoffHistory.slice(-5),
      agents: agents.map((a) => ({
        name: a.name,
        provider: detectCurrentProvider(a),
        model: a.adapterConfig?.model || a.adapterConfig?.env?.AGY_MODEL || "(default)",
        status: a.status,
      })),
    };
    console.log(JSON.stringify(statusObj, null, 2));
    return statusObj;
  }

  // 4. Reconcile each agent: failover if primary unavailable, restore if primary healthy again
  const switched = [];
  const switchedHard = [];
  const handoffNotes = [];
  const restored = [];
  const restoredHard = [];

  for (const [name, role] of Object.entries(ROLE_PROFILES)) {
    const agent = agentByName.get(name);
    if (!agent) continue;
    // Never yank an actively running agent mid-turn
    if (agent.status === "running") continue;

    const currentProv = detectCurrentProvider(agent);
    const primaryHealthy = !isUnavailable(role.primary);

    if (primaryHealthy) {
      if (state.activeOverrides[name] && currentProv !== role.primary) {
        const wasHard = Boolean(state.activeOverrides[name].isHard);
        const spec = role.providers[role.primary];
        await api("PATCH", `/agents/${agent.id}`, buildPatchBody(name, spec));
        delete state.activeOverrides[name];
        state.lastRouteChange = {
          at: new Date(now).toISOString(),
          by: "failover-restore",
          agentName: name,
          reason: "cooldown-expired",
          from: { provider: currentProv },
          to: { provider: role.primary, model: spec.model || spec.agyModel },
        };
        const desc = `${name}: ${currentProv} -> ${role.primary} (${spec.model || spec.agyModel})`;
        restored.push(desc);
        if (wasHard) restoredHard.push(desc);
        log(`RESTORED ${desc} (wasHard=${wasHard})`);
      }
    } else {
      const targetProv = role.fallbackOrder.find((p) => !isUnavailable(p));
      if (!targetProv) continue;
      if (currentProv !== targetProv) {
        const spec = role.providers[targetProv];
        const cooldownMeta = state.cooldowns[role.primary] || null;
        const isHard = Boolean(cooldownMeta);
        const reason = isHard
          ? cooldownMeta.reason
          : `5h usage >= ${Math.round((softOffload[role.primary]?.ratio || 0.9) * 100)}%`;

        await api("PATCH", `/agents/${agent.id}`, buildPatchBody(name, spec));
        state.activeOverrides[name] = {
          from: role.primary,
          to: targetProv,
          model: spec.model || spec.agyModel,
          reason,
          isHard,
          triggerType: cooldownMeta?.triggerType || "soft_threshold",
          switchedAt: new Date(now).toISOString(),
        };
        state.lastRouteChange = {
          at: new Date(now).toISOString(),
          by: isHard ? "failover-hard" : "failover-soft",
          agentName: name,
          reason,
          issueId: cooldownMeta?.failedIssueId || null,
          from: { provider: role.primary },
          to: { provider: targetProv, model: spec.model || spec.agyModel },
        };

        const desc = `${name}: ${role.primary} -> ${targetProv} (${spec.model || spec.agyModel}) [${reason}]`;
        switched.push(desc);
        if (isHard) switchedHard.push(desc);
        log(`FAILOVER ${desc}`);

        // Mid-task handoff & serial wake queue
        const handoffResult = await performHandoffForSwitch({
          agent,
          agentName: name,
          fromProvider: role.primary,
          toProvider: targetProv,
          toModel: spec.model || spec.agyModel,
          reason,
          cooldownMeta,
          state,
          cfg,
          now,
          opts,
        });
        if (handoffResult?.issue && !handoffResult.blockedByLoopGuard) {
          handoffNotes.push(`${name} 接力 ${handoffResult.issue.identifier || handoffResult.issue.id}`);
        }
      }
    }
  }

  // 5. Process serial wake queue (strictly at most 1 agent woken if company is idle)
  const woke = await processSerialWakeQueue(agents, state, opts);

  // 6. Notification policy (owner 2026-12-28):
  // - Hard switches only (soft-threshold switches and their restores stay silent).
  // - Must include Beijing time, impact scope, and expected recovery time.
  // - 2h dedupe per provider; restore closure notification for hard switches only.
  if (switchedHard.length > 0) {
    const provs = [...new Set(switchedHard.map((d) => d.split(": ")[1].split(" ->")[0]))];
    const fresh = provs.filter((pr) => now - (state.lastNotifyAt[pr] || 0) > 2 * 3600 * 1000);
    if (fresh.length > 0) {
      const expiry = fresh
        .map((pr) =>
          state.cooldowns[pr]
            ? `${pr} 预计北京时间 ${formatBeijingTime(state.cooldowns[pr].until)} 恢复`
            : pr
        )
        .join("；");
      const relayLine = handoffNotes.length > 0 ? `\n交接接力：${handoffNotes.join("、")}（已写入 Issue 交接评论并串行接续）` : "";
      notifyFeishu(
        "模型故障/限额 · 已自动切换接力",
        `北京时间 ${formatBeijingTime(now)} 检测到主力模型触发硬切换，已切至备用 harness 继续推进（开发未停摆）：\n• ${switchedHard.join("\n• ")}${relayLine}\n${expiry}，到期自动回切。`,
        cfg.notifyFeishu !== false && !opts.silent
      );
      for (const pr of fresh) state.lastNotifyAt[pr] = now;
    } else {
      log(`NOTIFY SUPPRESSED (dedupe 2h): ${switchedHard.join(" | ")}`);
    }
  }

  if (switched.length > switchedHard.length) {
    log(`SOFT SWITCH (silent, estimate only): ${switched.filter((d) => !switchedHard.includes(d)).join(" | ")}`);
  }

  if (restoredHard.length > 0) {
    notifyFeishu(
      "模型配额/故障恢复 · 已自动回切",
      `北京时间 ${formatBeijingTime(now)} 冷却结束，以下岗位已切回主力 harness：\n• ${restoredHard.join("\n• ")}`,
      cfg.notifyFeishu !== false && !opts.silent
    );
  } else if (restored.length > 0) {
    log(`SOFT RESTORE (silent): ${restored.join(" | ")}`);
  }

  writeJson(STATE_FILE, state);
  return { switched, switchedHard, restored, restoredHard, woke };
}

// CLI entrypoint
const isMain = import.meta.main;
if (isMain) {
  const [, , cmd, arg1, arg2, arg3] = process.argv;
  if (cmd === "status") {
    await reconcile({ statusOnly: true });
  } else if (cmd === "simulate-limit") {
    const prov = arg1 || "codex";
    if (!PROVIDERS.includes(prov)) {
      console.error(`Unsupported provider "${prov}". Supported: ${PROVIDERS.join(", ")} (Claude has exited).`);
      process.exit(1);
    }
    const mins = Number(arg2 || 15);
    const state = readJson(STATE_FILE, { cooldowns: {}, seenRunIds: [], activeOverrides: {} });
    state.cooldowns = state.cooldowns || {};
    state.cooldowns[prov] = {
      until: Date.now() + mins * 60 * 1000,
      reason: "manual test simulation (hard rate-limit 429)",
      triggerType: "hard_rate_limit",
      failedRunId: `sim-${Date.now()}`,
      detectedAt: new Date().toISOString(),
    };
    writeJson(STATE_FILE, state);
    await reconcile({ silent: true, noWake: process.argv.includes("--no-wake") });
    await reconcile({ statusOnly: true });
  } else if (cmd === "simulate-handoff") {
    const prov = arg1 || "codex";
    const issueId = arg2;
    const mins = Number(arg3 || 10);
    if (!PROVIDERS.includes(prov) || !issueId) {
      console.error("Usage: provider-failover-watchdog.mjs simulate-handoff <codex|antigravity> <issueId> [mins] [--no-wake]");
      process.exit(1);
    }
    const state = readJson(STATE_FILE, { cooldowns: {}, seenRunIds: [], activeOverrides: {} });
    state.cooldowns = state.cooldowns || {};
    state.cooldowns[prov] = {
      until: Date.now() + mins * 60 * 1000,
      reason: "simulated hard rate-limit (429 RESOURCE_EXHAUSTED)",
      triggerType: "hard_rate_limit",
      failedRunId: `sim-handoff-${Date.now()}`,
      failedIssueId: issueId,
      logSnippet: "[simulated] Step 1 completed; encountered HTTP 429 RESOURCE_EXHAUSTED during step 2.",
      detectedAt: new Date().toISOString(),
    };
    writeJson(STATE_FILE, state);
    await reconcile({ silent: true, noWake: process.argv.includes("--no-wake") });
    await reconcile({ statusOnly: true });
  } else if (cmd === "restore") {
    const state = readJson(STATE_FILE, { cooldowns: {}, seenRunIds: [], activeOverrides: {} });
    state.cooldowns = {};
    state.pendingWakeQueue = [];
    writeJson(STATE_FILE, state);
    await reconcile({ silent: true, noWake: true });
    await reconcile({ statusOnly: true });
  } else {
    await reconcile();
  }
}
