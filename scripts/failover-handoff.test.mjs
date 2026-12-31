#!/usr/bin/env node
import { root } from './config.mjs';
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  HANDOFF_DIR,
  classifyFailure,
  extractRunIssueId,
  buildHandoffSummary,
  saveHandoffEnvelope,
  loadActiveHandoff,
  markHandoffConsumed,
  isDuplicateHandoff,
  countRecentIssueHandoffs,
  makeHandoffKey,
} from "./failover-handoff.mjs";

test("classifyFailure detects switchable faults (429, overload, auth, timeout, breaker) and non-switchable stay faults", () => {
  assert.equal(
    classifyFailure({ status: "failed", errorCode: "provider_quota" }, "HTTP 429 RESOURCE_EXHAUSTED", "codex").kind,
    "hard_rate_limit"
  );
  assert.equal(
    classifyFailure({ status: "failed" }, "HTTP 529 upstream overloaded", "antigravity").kind,
    "overload"
  );
  assert.equal(
    classifyFailure({ status: "failed" }, "401 unauthorized: oauth token has expired", "codex").kind,
    "auth_expired"
  );
  assert.equal(
    classifyFailure({ status: "timed_out" }, "Process terminated", "antigravity").kind,
    "timeout"
  );
  assert.equal(
    classifyFailure({ status: "failed" }, "ETIMEDOUT connecting to upstream", "codex").kind,
    "timeout"
  );
  assert.equal(
    classifyFailure({ status: "failed" }, "[codex-safe] Circuit breaker active after repeated failures", "codex").kind,
    "circuit_breaker"
  );
  assert.equal(
    classifyFailure({ status: "failed" }, "third-party usage limit reached", "antigravity").kind,
    "ignore_3p"
  );

  // Stay (non-switchable) cases
  const ctxOverflow = classifyFailure({ status: "failed" }, "context_window_exceeded: prompt is too long", "codex");
  assert.equal(ctxOverflow.kind, "stay");
  assert.equal(ctxOverflow.stayReason, "context_overflow");

  const policyRefusal = classifyFailure({ status: "failed" }, "content_filter: safety refusal", "antigravity");
  assert.equal(policyRefusal.kind, "stay");
  assert.equal(policyRefusal.stayReason, "policy_refusal");

  const badReq = classifyFailure({ status: "failed" }, "invalid_request_error: HTTP 400", "codex");
  assert.equal(badReq.kind, "stay");
  assert.equal(badReq.stayReason, "invalid_request");

  const localEnv = classifyFailure({ status: "failed" }, "working directory is missing", "codex");
  assert.equal(localEnv.kind, "stay");
  assert.equal(localEnv.stayReason, "local_env");

  assert.equal(
    classifyFailure({ status: "failed", errorCode: "adapter_failed" }, "SyntaxError: unexpected token", "codex").kind,
    "generic_failure"
  );
});

test("extractRunIssueId extracts from contextSnapshot or top-level fields", () => {
  assert.equal(extractRunIssueId({ contextSnapshot: { issueId: "iss-1" } }), "iss-1");
  assert.equal(extractRunIssueId({ contextSnapshot: { taskId: "iss-2" } }), "iss-2");
  assert.equal(extractRunIssueId({ issueId: "iss-3" }), "iss-3");
  assert.equal(extractRunIssueId({}), null);
});

test("buildHandoffSummary includes required sections, failed attempts, Workspace-Wins rule, and enforces budget cap", () => {
  const summary = buildHandoffSummary({
    issue: {
      id: "test-issue-uuid-001",
      identifier: "TEAM-TEST",
      title: "验证中途切换交接",
      description: "模拟限额触发并生成交接摘要",
      status: "in_progress",
    },
    agentName: "Fullstack-Engineer",
    fromProvider: "codex",
    toProvider: "antigravity",
    toModel: "gemini-4-neon-high",
    triggerReason: "hard rate-limit (429)",
    failedRun: { id: "run-999", error: "429 RESOURCE_EXHAUSTED" },
    runLogTail: "Implemented API route\nError: 429 RESOURCE_EXHAUSTED",
    workspaceCwd: `${root}`,
    existingComments: [{ createdAt: new Date().toISOString(), body: "已完成接口脚手架搭建" }],
  });

  assert.equal(summary.handoffKey, "test-issue-uuid-001:run-999:codex->antigravity");
  assert.match(summary.markdown, /\[FAILOVER_HANDOFF\]/);
  assert.match(summary.markdown, /<!-- handoff-key: test-issue-uuid-001:run-999:codex->antigravity -->/);
  assert.match(summary.markdown, /### 1\. 任务目标/);
  assert.match(summary.markdown, /### 2\. 已完成进展/);
  assert.match(summary.markdown, /### 3\. 改动文件/);
  assert.match(summary.markdown, /### 4\. 中断与失败线索/);
  assert.match(summary.markdown, /### 5\. 未完成事项/);
  assert.match(summary.markdown, /### 6\. 下一步/);
  assert.match(summary.markdown, /Workspace-Wins/);
  assert.match(summary.markdown, /严禁新建重复 Issue/);

  // Budget cap check
  const capped = buildHandoffSummary({
    issue: { id: "cap-1", identifier: "TEAM-CAP", title: "Cap test", description: "A".repeat(400), status: "in_progress" },
    agentName: "Fullstack-Engineer",
    fromProvider: "codex",
    toProvider: "antigravity",
    toModel: "gemini-4-neon-high",
    triggerReason: "timeout",
    maxChars: 500,
  });
  assert.ok(capped.markdown.length <= 500, `expected <= 500 chars, got ${capped.markdown.length}`);
});

test("saveHandoffEnvelope, loadActiveHandoff, and markHandoffConsumed implement Peek-then-Consume", () => {
  const testIssueId = `unit-test-${Date.now()}`;
  const summary = buildHandoffSummary({
    issue: { id: testIssueId, identifier: "TEAM-UNIT", title: "Envelope roundtrip", status: "in_progress" },
    agentName: "Fullstack-Engineer",
    fromProvider: "codex",
    toProvider: "antigravity",
    toModel: "gemini-4-neon-high",
    triggerReason: "timeout",
    failedRun: { id: "run-unit-1" },
  });

  const env = saveHandoffEnvelope(testIssueId, "Fullstack-Engineer", summary);

  // Peek succeeds before consumption (and remains available if next run fails)
  const loaded1 = loadActiveHandoff(testIssueId);
  assert.ok(loaded1);
  assert.equal(loaded1.handoffKey, summary.handoffKey);
  assert.equal(loaded1.consumed, false);

  // Mismatched handoffKey does NOT consume
  assert.equal(markHandoffConsumed(testIssueId, { handoffKey: "wrong-key", runId: "run-x" }), false);
  assert.ok(loadActiveHandoff(testIssueId));

  // Matching handoffKey consumes cleanly
  assert.equal(markHandoffConsumed(testIssueId, { handoffKey: summary.handoffKey, runId: "run-ok-2" }), true);
  assert.equal(loadActiveHandoff(testIssueId), null);

  // Cleanup test artifacts
  fs.rmSync(env.mdPath, { force: true });
  fs.rmSync(env.jsonPath, { force: true });
  fs.rmSync(path.join(HANDOFF_DIR, "latest-Fullstack-Engineer.json"), { force: true });
});

test("isDuplicateHandoff and countRecentIssueHandoffs prevent duplicate comments and ping-pong loops", () => {
  const key = makeHandoffKey({
    issueId: "iss-dup",
    failedRunId: "run-1",
    fromProvider: "codex",
    toProvider: "antigravity",
  });
  const comments = [{ body: `[FAILOVER_HANDOFF]\n<!-- handoff-key: ${key} -->` }];
  assert.equal(isDuplicateHandoff(key, comments, []), true);
  assert.equal(isDuplicateHandoff(key, [], [{ handoffKey: key }]), true);
  assert.equal(isDuplicateHandoff("other-key", comments, []), false);

  const now = Date.now();
  const history = [
    { issueId: "iss-loop", createdAt: new Date(now - 10 * 60 * 1000).toISOString() },
    { issueId: "iss-loop", createdAt: new Date(now - 30 * 60 * 1000).toISOString() },
    { issueId: "iss-loop", createdAt: new Date(now - 3 * 3600 * 1000).toISOString() }, // expired > 2h
  ];
  assert.equal(countRecentIssueHandoffs("iss-loop", history, 2 * 3600 * 1000, now), 2);
});
