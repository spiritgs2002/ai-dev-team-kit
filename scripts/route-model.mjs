#!/usr/bin/env node
import { root, required } from './config.mjs';
import fs from "node:fs";
import path from "node:path";

const API_BASE = (required("PAPERCLIP_API_URL")).replace(/\/api$/, "") + "/api";
const COMPANY_ID = required("PAPERCLIP_COMPANY_ID");
const STATE_DIR = `${root}/.state`;
const LOG_FILE = path.join(STATE_DIR, "model-routing.log");
fs.mkdirSync(STATE_DIR, { recursive: true });

// Quality-first, token-saving model matrix per adapter family & difficulty tier
// Tiers: S (tiny/copy/config), M (standard feature/UI/deploy), L (complex arch/fullstack/audit), XL (hard bug/deep refactor)
const TIER_MAP = {
  codex_local: {
    S:  { model: "gpt-6.2-sol",   modelReasoningEffort: "low" },
    M:  { model: "gpt-6.2-sol",   modelReasoningEffort: "medium" },
    L:  { model: "gpt-6.3-astra", modelReasoningEffort: "low" },
    XL: { model: "gpt-6.3-astra", modelReasoningEffort: "medium" },
  },
  antigravity: {
    S:  { agyModel: "gemini-helium-medium" },
    M:  { agyModel: "gemini-4-neon-medium" },
    L:  { agyModel: "gemini-4-neon-high" },
    XL: { agyModel: "gemini-4-neon-xhigh" },
  },
};

async function api(method, endpoint, body) {
  const headers = { "Content-Type": "application/json" };
  if (process.env.PAPERCLIP_API_KEY) headers.Authorization = `Bearer ${process.env.PAPERCLIP_API_KEY}`;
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

const [, , agentNameArg, tierArg, ...reasonParts] = process.argv;
if (!agentNameArg || !tierArg) {
  console.error("Usage: route-model.mjs <agentName> <S|M|L|XL> [reason]");
  process.exit(1);
}

const tier = tierArg.toUpperCase();
if (!["S", "M", "L", "XL"].includes(tier)) {
  console.error(`Invalid tier "${tierArg}". Must be S, M, L, or XL.`);
  process.exit(1);
}

const reason = reasonParts.join(" ") || "manual/ceo-pm routing";
const agents = await api("GET", `/companies/${COMPANY_ID}/agents`);
const target = agents.find((a) => a.name.toLowerCase() === agentNameArg.toLowerCase());
if (!target) {
  console.error(`Agent "${agentNameArg}" not found. Available: ${agents.map((a) => a.name).join(", ")}`);
  process.exit(1);
}

if (target.name.toLowerCase() === 'local-privacy-32b' ||
    target.id === process.env.PAPERCLIP_LOCAL_PRIVACY_ID ||
    target.adapterConfig?.args?.some(arg => String(arg).endsWith('run-local-ollama-agent.mjs'))) {
  throw new Error('Local privacy tasks cannot use cloud routing');
}
const currentConfig = target.adapterConfig || {};
let patchBody;
let summary;
let alreadyRouted;

if (target.adapterType === "codex_local") {
  const chosen = TIER_MAP.codex_local[tier];
  patchBody = {
    adapterConfig: { model: chosen.model, modelReasoningEffort: chosen.modelReasoningEffort },
  };
  summary = `${chosen.model} (reasoning=${chosen.modelReasoningEffort})`;
  alreadyRouted = currentConfig.model === chosen.model
    && currentConfig.modelReasoningEffort === chosen.modelReasoningEffort;
} else if (target.adapterType === "process") { // Antigravity-backed process roles (CEO-PM/Architect/QA/antigravity)
  const chosen = TIER_MAP.antigravity[tier];
  patchBody = {
    adapterConfig: {
      env: { ...(currentConfig.env || {}), AGY_MODEL: chosen.agyModel, AGY_TIER_EXPLICIT: tier },
    },
  };
  summary = `${chosen.agyModel}`;
  alreadyRouted = currentConfig.env?.AGY_MODEL === chosen.agyModel
    && currentConfig.env?.AGY_TIER_EXPLICIT === tier;
} else {
  console.error(`Unsupported agent adapterType: ${target.adapterType}`);
  process.exit(1);
}

const updated = alreadyRouted ? target : await api("PATCH", `/agents/${target.id}`, patchBody);
const logLine = `[${new Date().toISOString()}] ${updated.name} -> tier=${tier} (${summary}) | reason=${reason}\n`;
fs.appendFileSync(LOG_FILE, logLine);
console.log(JSON.stringify({ ok: true, agent: updated.name, tier, model: summary, status: updated.status }));
