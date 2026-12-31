#!/usr/bin/env node
import { root, required, local } from './config.mjs';
// 100% Local Ollama qwen3:32b runner for Paperclip (ZERO cloud egress!)
// Supports reading assigned Paperclip issues, running local qwen3:32b reasoning,
// writing private local results, posting summary comments, and marking done.
import fs from "node:fs";
import path from "node:path";

const API_URL = required("PAPERCLIP_API_URL");
const API_BASE = API_URL.endsWith("/api") ? API_URL : `${API_URL}/api`;
const API_KEY = process.env.PAPERCLIP_API_KEY || "";
const COMPANY_ID = required("PAPERCLIP_COMPANY_ID");
const AGENT_ID = process.env.PAPERCLIP_AGENT_ID || "";
const TASK_ID = process.env.PAPERCLIP_TASK_ID || "";
const RUN_ID = process.env.PAPERCLIP_RUN_ID || "";
const WORKSPACE = process.env.PAPERCLIP_WORKSPACE_CWD || `${root}`;
const OLLAMA_URL = process.env.OLLAMA_BASE_URL || process.env.OLLAMA_URL || "http://127.0.0.1:11434";
local(API_URL); local(OLLAMA_URL);
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "qwen3:32b";
if (/cloud/i.test(OLLAMA_MODEL)) throw new Error('Cloud models are disabled');
const INSTRUCTIONS_PATH = `${root}/agents/Local-Privacy-32B.md`;
const ROUTING_LOG = `${root}/.state/model-routing.log`;

async function api(method, p, body) {
  const headers = { "Content-Type": "application/json" };
  if (API_KEY) headers.Authorization = `Bearer ${API_KEY}`;
  if (RUN_ID) headers["X-Paperclip-Run-Id"] = RUN_ID;
  const res = await fetch(`${API_BASE}${p}`, {
    method, redirect: "error",
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) return null;
  return res.json();
}

let activeIssue = null;
if (TASK_ID) {
  activeIssue = await api("GET", `/issues/${TASK_ID}`);
} else if (AGENT_ID) {
  const list = await api("GET", `/companies/${COMPANY_ID}/issues?assigneeAgentId=${encodeURIComponent(AGENT_ID)}&status=todo,in_progress`);
  if (Array.isArray(list) && list.length > 0) activeIssue = list[0];
}

if (!activeIssue) {
  console.log("LOCAL_PRIVACY_IDLE (no pending privacy tasks; skipped local LLM call)");
  process.exit(0);
}

const sop = fs.existsSync(INSTRUCTIONS_PATH) ? fs.readFileSync(INSTRUCTIONS_PATH, "utf8") : "";
const comments = (await api("GET", `/issues/${activeIssue.id}/comments`)) || [];
const recentComments = Array.isArray(comments)
  ? comments.slice(-5).map((c) => `- [${c.createdAt}] ${c.body}`).join("\n")
  : "";

const userPrompt = [
  `任务编号：${activeIssue.identifier || activeIssue.id}`,
  `标题：${activeIssue.title}`,
  `状态：${activeIssue.status}`,
  `工作目录：${WORKSPACE}`,
  `任务描述：\n${activeIssue.description || "(无)"}`,
  recentComments ? `最近评论：\n${recentComments}` : "",
  `\n请严格在本地完成分析、脱敏方案、脚本或处理结果（不要输出任何明文敏感个人隐私），给出清晰可执行的本地结果摘要。`,
].filter(Boolean).join("\n\n");

try {
  fs.mkdirSync(path.dirname(ROUTING_LOG), { recursive: true });
  fs.appendFileSync(
    ROUTING_LOG,
    `[${new Date().toISOString()}] Local-Privacy-32B (100% local Ollama) -> ${OLLAMA_MODEL} for ${activeIssue.identifier || activeIssue.id}\n`
  );
} catch {}

const ollamaRes = await fetch(`${OLLAMA_URL}/api/chat`, {
  method: "POST", redirect: "error",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    model: OLLAMA_MODEL,
    stream: false,
    options: { temperature: 0.2, num_ctx: 16384 },
    messages: [
      { role: "system", content: sop },
      { role: "user", content: userPrompt },
    ],
  }),
});

if (!ollamaRes.ok) {
  const errTxt = await ollamaRes.text();
  console.error(`Local Ollama error (${ollamaRes.status}):`, errTxt);
  process.exit(1);
}

const ollamaJson = await ollamaRes.json();
const reply = (ollamaJson?.message?.content || "").replace(/<think>[\s\S]*?<\/think>\s*/g, "").trim();

if (!reply) {
  console.error("Local Ollama returned empty reply.");
  process.exit(1);
}



const directory = path.join(root, '.state', 'private');
fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
const filename = encodeURIComponent(activeIssue.id) + '-' + Date.now() + '.md';
fs.writeFileSync(path.join(directory, filename), reply, { mode: 0o600, flag: 'wx' });
await api("POST", `/issues/${activeIssue.id}/comments`, {
  body: `Local inference complete. Review .state/private/${filename} locally before sharing.`,
});
await api("PATCH", `/issues/${activeIssue.id}`, { status: "done" });
