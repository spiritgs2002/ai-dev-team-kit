#!/usr/bin/env node
import { root } from './config.mjs';
// Safe wrapper for Codex CLI:
// 1. Global single-flight lock (max 1 codex process at a time on this Mac)
// 2. Randomized 35-65s inter-run pacing (prevents burst/bot-like patterns)
// 3. Consecutive-failure circuit breaker (2 failures -> 15m backoff, never hammers API)
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const STATE_DIR = `${root}/.state/pacing`;
const LOCK_DIR = path.join(STATE_DIR, "codex.lock");
const PACE_FILE = path.join(STATE_DIR, "codex-pace.json");
const REAL_CODEX = process.env.CODEX_BIN || "codex";
const MIN_GAP_MS = 35_000;
const JITTER_MS = 30_000;
const MAX_CONSEC_FAILS = 2;
const BREAKER_COOLDOWN_MS = 15 * 60 * 1000;

fs.mkdirSync(STATE_DIR, { recursive: true });

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isPidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function acquireLock() {
  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    try {
      fs.mkdirSync(LOCK_DIR);
      fs.writeFileSync(path.join(LOCK_DIR, "pid"), String(process.pid));
      return;
    } catch {
      // Clear stale lock if owning process died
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
  console.error("[codex-safe] Timed out waiting for single-flight lock.");
  process.exit(1);
}

function releaseLock() {
  try { fs.rmSync(LOCK_DIR, { recursive: true, force: true }); } catch {}
}

process.on("SIGINT", () => { releaseLock(); process.exit(130); });
process.on("SIGTERM", () => { releaseLock(); process.exit(143); });

// Check circuit breaker before even acquiring lock
const preState = readJson(PACE_FILE, { lastEndedAt: 0, consecutiveFails: 0, breakerUntil: 0 });
if (preState.breakerUntil && preState.breakerUntil > Date.now()) {
  const minsLeft = Math.ceil((preState.breakerUntil - Date.now()) / 60000);
  console.error(`[codex-safe] Circuit breaker active after repeated failures; cooling down (~${minsLeft}m left) to protect account.`);
  process.exit(1);
}

await acquireLock();

try {
  // Enforce human-like randomized pacing gap since last Codex run ended
  const state = readJson(PACE_FILE, { lastEndedAt: 0, consecutiveFails: 0, breakerUntil: 0 });
  const elapsed = Date.now() - (state.lastEndedAt || 0);
  const targetGap = MIN_GAP_MS + Math.floor(Math.random() * JITTER_MS);
  if (state.lastEndedAt && elapsed < targetGap) {
    await sleep(targetGap - elapsed);
  }

  const exitCode = await new Promise((resolve) => {
    const child = spawn(REAL_CODEX, process.argv.slice(2), {
      stdio: "inherit",
      env: process.env,
    });
    child.on("error", (err) => {
      console.error("[codex-safe] spawn error:", err.message);
      resolve(1);
    });
    child.on("exit", (code, sig) => resolve(sig ? 1 : (code ?? 0)));
  });

  const nextFails = exitCode === 0 ? 0 : (state.consecutiveFails || 0) + 1;
  const breakerUntil = nextFails >= MAX_CONSEC_FAILS ? Date.now() + BREAKER_COOLDOWN_MS : 0;
  writeJson(PACE_FILE, {
    lastEndedAt: Date.now(),
    consecutiveFails: nextFails,
    breakerUntil,
    ...(exitCode !== 0
      ? {
          lastFailedAt: new Date().toISOString(),
          lastExitCode: exitCode,
          lastTaskId: process.env.PAPERCLIP_TASK_ID || null,
          lastAgentId: process.env.PAPERCLIP_AGENT_ID || null,
        }
      : {}),
  });

  releaseLock();
  process.exit(exitCode);
} catch (err) {
  releaseLock();
  console.error("[codex-safe] unexpected error:", err.message);
  process.exit(1);
}
