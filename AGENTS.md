# AI 团队分工（2026-12-28 定版，Claude 已退出）

- **Product Owner（平台外）**：需求、规格、验收、上架运营、资产与记忆；给平台派单并核验结果。
- **CEO-PM（Antigravity Gemini Neon）**：执行调度，拆解 Product Owner 的规格并分派、跟踪。
- **Architect（Antigravity Gemini Neon High）**：架构设计与脚手架。
- **Fullstack-Engineer（Codex）**：核心编码，只接规格明确的硬任务，节约 Codex 额度。
- **antigravity（Gemini Neon，autoTier）**：UI、原型、验证与杂活。
- **QA-Reviewer（Antigravity Gemini Neon High）**：审查与测试。
- **DevOps-Deployer（Codex / Antigravity Helium）**：部署运维。
- **Local-Privacy-32B（Ollama qwen3:32b）**：本地隐私任务，无备用。

容灾：Antigravity <-> Codex 双向热备（provider-failover-watchdog）。
## 通知时效规则
- 给 owner 的状态/告警通知 (飞书等) 必须及时且不过时: 发送前先核验当前真实状态, 问题已恢复/已过时的不要发。
- 限额类通知只在真实限额 (429/RESOURCE_EXHAUSTED) 且影响推进时发; 估算预算触发的自动切换不发告警, 只记日志。
- 每条告警必须带北京时间时间戳、影响范围和预计恢复时间; 恢复时必须发恢复通知闭环。
- 同一问题 2 小时内不重复告警。
