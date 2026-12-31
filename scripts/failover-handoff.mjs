#!/usr/bin/env node
import { root } from './config.mjs';
// Failover handoff summary generator, failure classifier, and relay state helpers.
// Incorporates mechanisms (stay-vs-switch policy, workspace-wins rule,
// work ledger with failed attempts, handoff budget cap, peek-then-consume, atomic writes),
// implemented cleanly for ops-console's serial 2-provider (Antigravity <-> Codex) architecture.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

export const WORKSPACE = `${root}`;
export const STATE_DIR = path.join(WORKSPACE, ".state");
export const HANDOFF_DIR = path.join(STATE_DIR, "handoffs");
export const MAX_HANDOFF_CHARS = 8000;

export const RATE_LIMIT_RE =
  /(rate[_\s-]?limit|usage\s+limit|hit\s+your\s+limit|quota\s+exceeded|too\s+many\s+requests|\b429\b|limit\s+reached|credit\s+balance|out\s+of\s+quota|exhausted|RESOURCE_EXHAUSTED|provider_quota|resets\s+(?:at|in))/i;

export const OVERLOAD_RE =
  /(\b503\b|\b529\b|service\s+unavailable|overloaded_error|model\s+is\s+overloaded|temporarily\s+overloaded|upstream\s+overloaded)/i;

export const AUTH_RE =
  /(\b401\b|authentication[_\s-](?:failed|error)|invalid[_\s-]?(?:x-)?api[_\s-]?key|unauthorized|not\s+(?:logged\s+in|authenticated)|login\s+(?:has\s+)?expired|oauth\s+token\s+(?:has\s+)?expired|token\s+(?:has\s+been\s+)?revoked)/i;

export const TIMEOUT_RE =
  /(timed?\s*out|timeout\s+exceeded|ETIMEDOUT|SIGTERM.*timeout|execution\s+timeout)/i;

export const BREAKER_RE = /Circuit breaker active/i;

// Non-switchable ("stay") error patterns: switching harness won't fix these and wastes fallback quota.
const STAY_PATTERNS = [
  {
    reason: "context_overflow",
    re: /(context[_\s-]?window[_\s-]?exceeded|context[_\s-]?length[_\s-]?exceeded|prompt\s+is\s+too\s+long|maximum\s+context\s+length|codex_history_oversized|max_output_tokens)/i,
  },
  {
    reason: "policy_refusal",
    re: /(content_filter|safety[_\s-]?refusal|policy[_\s-]?violation|cyberPolicy|misalignmentPolicyViolation)/i,
  },
  {
    reason: "invalid_request",
    re: /(invalid_request_error|\bbadRequest\b|\bHTTP\s*400\b|invalid\s+params|schema\s+validation\s+failed)/i,
  },
  {
    reason: "local_env",
    re: /(working\s+directory\s+is\s+missing|WORKDIR_MISSING|permission\s+denied\s+by\s+(?:the\s+)?user|user\s+(?:denied|rejected|cancelled)|cancelled-before-dispatch)/i,
  },
];

export function formatBeijingTime(ts = Date.now()) {
  return new Date(ts).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour12: false,
  });
}

/**
 * Crash-safe atomic file write (write temp file in same dir, then rename).
 */
export function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`
  );
  try {
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

/**
 * Classify a failed/timed_out heartbeat run.
 * Returns one of:
 * - "ignore_3p"        (agy 3rd-party model limit, handled internally)
 * - "stay"             (non-switchable error: context/policy/invalid-request/local env)
 * - "hard_rate_limit"  (429 / quota / usage limit -> immediate switch + cooldown)
 * - "overload"         (503 / 529 / overloaded -> immediate switch + short cooldown)
 * - "auth_expired"     (401 / auth failed -> immediate switch + cooldown)
 * - "timeout"          (timed_out -> immediate switch + short cooldown)
 * - "circuit_breaker"  (wrapper breaker active -> immediate switch + cooldown)
 * - "generic_failure"  (counted toward consecutive failure threshold)
 */
export function classifyFailure(run, errBlob = "", provider = null) {
  const status = String(run?.status || "").toLowerCase();
  const text = `${run?.errorCode || ""} ${run?.error || ""} ${run?.stderrExcerpt || ""} ${errBlob || ""}`;

  // Antigravity handles 3rd-party model limits in-process via Gemini Neon fallback
  if (provider === "antigravity" && /third-party usage limit/i.test(text)) {
    return { kind: "ignore_3p", label: "agy 3rd-party internal fallback" };
  }

  // Hard provider-side switchable faults take precedence
  if (RATE_LIMIT_RE.test(text)) {
    return { kind: "hard_rate_limit", label: `hard rate-limit (${run?.errorCode || "429"})` };
  }

  if (OVERLOAD_RE.test(text)) {
    return { kind: "overload", label: `provider overloaded (${run?.errorCode || "503/529"})` };
  }

  if (AUTH_RE.test(text)) {
    return { kind: "auth_expired", label: `provider auth failed (${run?.errorCode || "401"})` };
  }

  if (status === "timed_out" || TIMEOUT_RE.test(text)) {
    return { kind: "timeout", label: `execution timeout (${run?.errorCode || status || "timeout"})` };
  }

  if (BREAKER_RE.test(text)) {
    return { kind: "circuit_breaker", label: "wrapper circuit breaker active" };
  }

  // Non-switchable errors: stay on current harness rather than burning fallback quota
  for (const rule of STAY_PATTERNS) {
    if (rule.re.test(text)) {
      return {
        kind: "stay",
        stayReason: rule.reason,
        label: `non-switchable failure (${rule.reason})`,
      };
    }
  }

  return { kind: "generic_failure", label: `run failed (${run?.errorCode || status || "error"})` };
}

/**
 * Extract the target issueId from a heartbeat run object.
 */
export function extractRunIssueId(run) {
  const snap = run?.contextSnapshot || {};
  return snap.issueId || snap.taskId || run?.issueId || run?.taskId || null;
}

/**
 * Collect git working-tree changes safely (read-only, 3s timeout).
 */
export function collectChangedFiles(cwd = WORKSPACE) {
  const targetDir = cwd && fs.existsSync(cwd) ? cwd : WORKSPACE;
  try {
    const toplevel = execFileSync("git", ["-C", targetDir, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const resolvedTarget = path.resolve(targetDir);
    const resolvedTop = path.resolve(toplevel);
    // Avoid climbing up to an unrelated ancestor repo (e.g. the user home dir)
    if (!resolvedTop || resolvedTop === process.env.HOME || resolvedTop === "/") {
      return { isGit: false, files: [], diffStat: "" };
    }
    const statusOut = execFileSync("git", ["-C", resolvedTarget, "status", "--short", "--", "."], {
      encoding: "utf8",
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const diffStat = execFileSync("git", ["-C", resolvedTarget, "diff", "--stat", "--", "."], {
      encoding: "utf8",
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const files = statusOut
      ? statusOut.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 25)
      : [];
    return { isGit: true, files, diffStat };
  } catch {
    return { isGit: false, files: [], diffStat: "" };
  }
}

function truncateText(text, maxLen = 500) {
  if (!text) return "";
  const cleaned = String(text).replace(/\r\n/g, "\n").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen)}...(已截断)`;
}

function extractRecentLogLines(logTail, maxLines = 10) {
  if (!logTail) return [];
  return String(logTail)
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => (l && !/^\[?\d{4}-\d{2}-\d{2}T/.test(l) ? true : l.length > 25))
    .slice(-maxLines);
}

/**
 * Extract concise failed-attempt / error lines from the interrupted run log
 * so the next harness avoids repeating the same failure.
 */
function extractFailedAttempts(failedRun, runLogTail, triggerReason) {
  const attempts = [];
  if (failedRun?.error) {
    attempts.push(`- 失败错误: ${truncateText(failedRun.error, 200)}`);
  }
  const errLines = String(runLogTail || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /(error|failed|exception|429|503|529|timeout|RESOURCE_EXHAUSTED|ENOENT|SyntaxError|TypeError)/i.test(l))
    .slice(-4);
  for (const line of errLines) {
    attempts.push(`- 日志报错线索: \`${truncateText(line, 180)}\``);
  }
  if (attempts.length === 0) {
    attempts.push(`- 上一棒在执行中因 \`${triggerReason}\` 中断。`);
  }
  return attempts;
}

/**
 * Build deterministic idempotency key for a handoff event.
 */
export function makeHandoffKey({ issueId, failedRunId, fromProvider, toProvider }) {
  return `${issueId || "unknown"}:${failedRunId || "manual"}:${fromProvider}->${toProvider}`;
}

/**
 * Enforce a hard character budget on the final handoff markdown while preserving the closing instructions.
 */
function enforceHandoffBudget(markdown, maxChars = MAX_HANDOFF_CHARS) {
  if (!markdown || markdown.length <= maxChars) return markdown;
  const suffix = "\n\n...(交接单超出长度预算已裁剪，请以真实工作区文件与 Issue 历史评论为准)";
  return `${markdown.slice(0, Math.max(200, maxChars - suffix.length)).trimEnd()}${suffix}`;
}

/**
 * Build a structured Markdown handoff summary for mid-task harness relay.
 */
export function buildHandoffSummary({
  issue,
  agentName,
  fromProvider,
  toProvider,
  toModel,
  triggerReason,
  failedRun = null,
  runLogTail = "",
  workspaceCwd = WORKSPACE,
  existingComments = [],
  now = Date.now(),
  maxChars = MAX_HANDOFF_CHARS,
}) {
  const issueId = issue?.id || "unknown";
  const issueRef = issue?.identifier || issueId;
  const failedRunId = failedRun?.id || "n/a";
  const handoffKey = makeHandoffKey({ issueId, failedRunId, fromProvider, toProvider });
  const bjNow = formatBeijingTime(now);

  // 1. Task goal
  const goalTitle = issue?.title || "(无标题)";
  const goalDesc = truncateText(issue?.description || "(无详细描述)", 360);

  // 2. Completed progress (from recent non-handoff comments + failed run tail)
  const nonHandoffComments = (Array.isArray(existingComments) ? existingComments : [])
    .filter((c) => c?.body && !c.body.includes("[FAILOVER_HANDOFF]"))
    .slice(-3);
  const completedItems = [];
  for (const c of nonHandoffComments) {
    completedItems.push(
      `- 历史进展 (${formatBeijingTime(Date.parse(c.createdAt || now))}): ${truncateText(c.body.replace(/\n+/g, " "), 180)}`
    );
  }
  const logLines = extractRecentLogLines(runLogTail, 8);
  if (logLines.length > 0) {
    completedItems.push(`- 中断前最后输出摘要:\n  \`\`\`\n  ${logLines.join("\n  ").slice(0, 600)}\n  \`\`\``);
  }
  if (completedItems.length === 0) {
    completedItems.push("- 尚未产生可记录的阶段性输出（可能在启动或调用模型初期即触发异常）。");
  }

  // 3. Changed files (Work Ledger)
  const gitInfo = collectChangedFiles(workspaceCwd);
  let changedFilesBlock;
  if (!gitInfo.isGit) {
    changedFilesBlock = `- 工作目录 \`${workspaceCwd}\` 非 Git 仓库（请直接检查项目目录内文件状态）。`;
  } else if (gitInfo.files.length === 0) {
    changedFilesBlock = "- 当前 Git 工作区无未提交改动。";
  } else {
    changedFilesBlock = gitInfo.files.map((f) => `- \`${f}\``).join("\n");
    if (gitInfo.diffStat) {
      changedFilesBlock += `\n- Diff 统计:\n  \`\`\`\n  ${truncateText(gitInfo.diffStat, 400)}\n  \`\`\``;
    }
  }

  // 4. Failed attempts (avoid repeating the same pitfall)
  const failedAttempts = extractFailedAttempts(failedRun, runLogTail, triggerReason);

  // 5. Unfinished & Next steps (Workspace-Wins rule)
  const issueStatus = issue?.status || "in_progress";
  const rawMarkdown = [
    `[FAILOVER_HANDOFF] **中途切换 Harness 接力交接单**`,
    `<!-- handoff-key: ${handoffKey} -->`,
    ``,
    `- **北京时间**: ${bjNow}`,
    `- **岗位**: ${agentName}`,
    `- **切换路径**: \`${fromProvider}\` → \`${toProvider}\` (\`${toModel}\`)`,
    `- **触发原因**: ${triggerReason}`,
    `- **中断 Run ID**: \`${failedRunId}\``,
    `- **当前 Issue**: ${issueRef}（状态: \`${issueStatus}\`，继续同一 Issue，不新建重复任务）`,
    ``,
    `### 1. 任务目标`,
    `- **标题**: ${goalTitle}`,
    `- **摘要**: ${goalDesc}`,
    ``,
    `### 2. 已完成进展`,
    ...completedItems,
    ``,
    `### 3. 改动文件（工作区快照）`,
    changedFilesBlock,
    ``,
    `### 4. 中断与失败线索（避免重复踩坑）`,
    ...failedAttempts,
    ``,
    `### 5. 未完成事项`,
    `- 上一棒在 \`${fromProvider}\` 上因 \`${triggerReason}\` 中断，当前 Issue（${issueRef}）尚未关闭，需核对上述改动与验收标准并补全剩余实现/测试。`,
    ``,
    `### 6. 下一步（接力指令 · Workspace-Wins 原则）`,
    `1. **继续处理本 Issue（${issueRef}）**，严禁新建重复 Issue。`,
    `2. **工作区优先原则（Workspace-Wins）**：动手前先核查真实工作区状态（\`git status\` / \`git diff\` / 读取实际文件）；当交接摘要与真实工作区冲突时，**一律以真实工作区为准**，不要从零重做或盲目覆盖已有有效修改。`,
    `3. 从中断点继续推进，完成实现、测试验证与本岗位交付。`,
  ].join("\n");

  const markdown = enforceHandoffBudget(rawMarkdown, maxChars);

  return {
    handoffKey,
    markdown,
    meta: {
      handoffKey,
      issueId,
      issueRef,
      agentName,
      fromProvider,
      toProvider,
      toModel,
      triggerReason,
      failedRunId,
      createdAt: new Date(now).toISOString(),
      beijingTime: bjNow,
      changedFilesCount: gitInfo.files.length,
      handoffChars: markdown.length,
    },
  };
}

/**
 * Persist handoff artifact atomically so both Antigravity and Codex runners can inspect it.
 * Uses Peek-then-Consume semantics: consumed starts false and is only flipped after a successful run.
 */
export function saveHandoffEnvelope(issueId, agentName, summaryObj) {
  fs.mkdirSync(HANDOFF_DIR, { recursive: true });
  const safeIssue = String(issueId || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeAgent = String(agentName || "agent").replace(/[^a-zA-Z0-9_-]/g, "_");
  const mdPath = path.join(HANDOFF_DIR, `${safeIssue}.md`);
  const jsonPath = path.join(HANDOFF_DIR, `${safeIssue}.json`);
  const agentLatestPath = path.join(HANDOFF_DIR, `latest-${safeAgent}.json`);

  const envelopeData = {
    ...summaryObj.meta,
    mdPath,
    markdown: summaryObj.markdown,
    consumed: false,
    consumedAt: null,
    consumedByRunId: null,
  };

  writeFileAtomic(mdPath, summaryObj.markdown);
  writeFileAtomic(jsonPath, JSON.stringify(envelopeData, null, 2));
  writeFileAtomic(agentLatestPath, JSON.stringify({ ...summaryObj.meta, mdPath, consumed: false }, null, 2));
  return { mdPath, jsonPath, agentLatestPath };
}

/**
 * Peek an unexpired, unconsumed handoff envelope for a given issueId (default TTL: 6 hours).
 */
export function loadActiveHandoff(issueId, maxAgeMs = 6 * 3600 * 1000) {
  if (!issueId) return null;
  const safeIssue = String(issueId).replace(/[^a-zA-Z0-9_-]/g, "_");
  const jsonPath = path.join(HANDOFF_DIR, `${safeIssue}.json`);
  try {
    const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    if (data.consumed === true) return null;
    const age = Date.now() - Date.parse(data.createdAt || 0);
    if (!Number.isFinite(age) || age > maxAgeMs) return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * Mark a handoff envelope as consumed ONLY after the next harness has succeeded.
 * If handoffKey is supplied, only consumes when keys match (prevents clobbering a newer relay).
 */
export function markHandoffConsumed(issueId, { handoffKey = null, runId = null, now = Date.now() } = {}) {
  if (!issueId) return false;
  const safeIssue = String(issueId).replace(/[^a-zA-Z0-9_-]/g, "_");
  const jsonPath = path.join(HANDOFF_DIR, `${safeIssue}.json`);
  try {
    const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    if (data.consumed === true) return false;
    if (handoffKey && data.handoffKey && data.handoffKey !== handoffKey) return false;
    data.consumed = true;
    data.consumedAt = new Date(now).toISOString();
    data.consumedByRunId = runId || null;
    writeFileAtomic(jsonPath, JSON.stringify(data, null, 2));
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if a handoffKey was already recorded in issue comments or state history.
 */
export function isDuplicateHandoff(handoffKey, existingComments = [], historyList = []) {
  if (!handoffKey) return false;
  if (Array.isArray(historyList) && historyList.some((h) => h?.handoffKey === handoffKey)) {
    return true;
  }
  const marker = `<!-- handoff-key: ${handoffKey} -->`;
  if (Array.isArray(existingComments) && existingComments.some((c) => typeof c?.body === "string" && c.body.includes(marker))) {
    return true;
  }
  return false;
}

/**
 * Count recent handoffs for an issue within a sliding window (default 2 hours) to prevent ping-pong loops.
 */
export function countRecentIssueHandoffs(issueId, historyList = [], windowMs = 2 * 3600 * 1000, now = Date.now()) {
  if (!issueId || !Array.isArray(historyList)) return 0;
  return historyList.filter((h) => {
    if (h?.issueId !== issueId) return false;
    const ts = Date.parse(h.createdAt || 0);
    return ts && now - ts <= windowMs;
  }).length;
}
