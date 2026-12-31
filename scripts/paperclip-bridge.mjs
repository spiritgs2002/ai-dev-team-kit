#!/usr/bin/env node
import { root, required, local } from './config.mjs';

const PAPERCLIP_API = required("PAPERCLIP_API_URL").replace(/(\/api)?\/?$/, "") + "/api";
const COMPANY_ID = required("PAPERCLIP_COMPANY_ID");
const CEO_AGENT_ID = process.env.PAPERCLIP_CEO_ID;
const LOCAL_PRIVACY_AGENT_ID = process.env.PAPERCLIP_LOCAL_PRIVACY_ID;
const PRIVACY_RE = /(隐私|敏感|脱敏|不出本机|本地模型|本地处理|仅本地|离线处理|学生成绩|成绩单|教务|学号|身份证|手机号|家庭住址|财务|工资|账单|病历|机密|保密|privacy|sensitive|pii|local[-_\s]?only|\[LOCAL\])/i;



async function api(method, endpoint, body) {
  const res = await fetch(`${PAPERCLIP_API}${endpoint}`, {
    method, redirect: "error",
    headers: { ...(process.env.PAPERCLIP_API_KEY && {Authorization: "Bearer " + process.env.PAPERCLIP_API_KEY}), "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) {
    throw new Error(`${method} ${endpoint} -> ${res.status}: ${typeof json === "string" ? json : JSON.stringify(json)}`);
  }
  return json;
}

function slugify(text) {
  const ascii = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28);
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return ascii ? `${ascii}-${stamp}` : `project-${stamp}-${Math.floor(Math.random() * 900 + 100)}`;
}

async function submitIdea(idea) {
  const isPrivacyTask = PRIVACY_RE.test(idea);
  required(isPrivacyTask ? "PAPERCLIP_LOCAL_PRIVACY_ID" : "PAPERCLIP_CEO_ID");
  if (isPrivacyTask) local(PAPERCLIP_API);
  const slug = slugify(idea);
  const projectDir = `${root}/${slug}`;
  const title = (isPrivacyTask ? "[LOCAL_PRIVACY_32B] " : "") + (idea.length > 55 ? `${idea.slice(0, 52)}...` : idea);

  const description = isPrivacyTask
    ? [
        `## 🔒 本地隐私/敏感数据任务（100% 离线 · Ollama qwen3:32b）`,
        idea,
        ``,
        `## 安全规则`,
        `- 本任务已自动路由至本机 \`Local-Privacy-32B\`（\`local Ollama\` / \`qwen3:32b\`），全程不经过任何云端模型。`,
        `- 工作目录：\`${projectDir}\``,
      ].join("\n")
    : [
        `## 老板原始需求`,
        idea,
        ``,
        `## 项目工作目录`,
        `\`${projectDir}\``,
        ``,
        `## 标准全链路交付流程（6人三模型团队 SOP）`,
        `1. **CEO-PM (Antigravity)**：在 \`${projectDir}/docs/PRD.md\` 输出清晰 PRD，统筹指派下属。`,
        `2. **Architect (Antigravity)**：在 \`${projectDir}/docs/ARCHITECTURE.md\` 输出架构设计并初始化脚手架。架构定稿后由 CEO-PM 执行汇报（\`[MILESTONE:ARCH_READY]\`）。`,
        `3. **Fullstack-Engineer (Codex)**：实现核心业务逻辑、后端 API、持久化与单测并自测 build/test 通过。`,
        `4. **antigravity (Gemini)**：对含前端界面的项目执行 UI/UX 视觉精修、响应式布局与交互升级（纯后端/CLI 项目可跳过），并保持 build/test 全绿。`,
        `5. **QA-Reviewer (Codex)**：独立执行真实 build、test 与 curl 探测，P0/P1 缺陷坚决打回，全部通过签发 \`QA_PASS\`。测试通过后由 CEO-PM 执行汇报（\`[MILESTONE:QA_PASS]\`）。`,
        `6. **DevOps-Deployer (Codex)**：生产构建、Git 提交、在空闲本地端口启动常驻服务并验证 HTTP 200。`,
        `7. **CEO-PM 最终交付**：将可访问链接与简明说明通过 \`node ${root}/scripts/notify-feishu.mjs\` 汇报老板（\`[MILESTONE:DEPLOYED]\`）并关闭任务。`,
      ].join("\n");

  const issue = await api("POST", `/companies/${COMPANY_ID}/issues`, {
    title,
    description,
    status: "todo",
    priority: "high",
    assigneeAgentId: isPrivacyTask ? LOCAL_PRIVACY_AGENT_ID : CEO_AGENT_ID,
  });

  console.log(JSON.stringify({
    ok: true,
    issueId: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    routedTo: isPrivacyTask ? "Local-Privacy-32B (100% local Ollama qwen3:32b)" : "CEO-PM",
    privacyIsolated: isPrivacyTask,
    projectDir,
    issueUrl: `${PAPERCLIP_API}/issues/${issue.id}`,
  }, null, 2));
}

async function getStatus() {
  const [agents, issues] = await Promise.all([
    api("GET", `/companies/${COMPANY_ID}/agents`),
    api("GET", `/companies/${COMPANY_ID}/issues`),
  ]);
  const summary = {
    agents: agents.map((a) => ({ name: a.name, role: a.role, adapter: a.adapterType, status: a.status })),
    recentIssues: issues.slice(0, 10).map((i) => ({
      identifier: i.identifier,
      title: i.title,
      status: i.status,
      assigneeAgentId: i.assigneeAgentId,
      updatedAt: i.updatedAt,
    })),
  };
  console.log(JSON.stringify(summary, null, 2));
}

const [, , cmd, ...args] = process.argv;
if (cmd === "submit-idea") {
  const [idea] = args;
  if (!idea) {
    console.error("Usage: paperclip-bridge.mjs submit-idea <idea>");
    process.exit(1);
  }
  submitIdea(idea).catch((e) => { console.error(e.message); process.exit(1); });
} else if (cmd === "status") {
  getStatus().catch((e) => { console.error(e.message); process.exit(1); });
} else {
  console.error("Commands: submit-idea <idea> | status");
  process.exit(1);
}
