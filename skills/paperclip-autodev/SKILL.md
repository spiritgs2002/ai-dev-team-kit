---
name: paperclip-autodev
description: Submit authorized development ideas to Paperclip and summarize team progress.
---

Run with the configured workspace environment. Pass user input as one argument,
never as shell code. Keep private source material out of chats and command lines.

- For an authorized task use `node "$AUTODEV_WORKSPACE/scripts/paperclip-bridge.mjs" submit-idea "$idea"`.
  Prefix sensitive task instructions with [LOCAL]. Report the returned identifier and
  routing choice only after success. Escalate failures without cloud retries.
- For progress use `node "$AUTODEV_WORKSPACE/scripts/paperclip-bridge.mjs" status`.
  Summarize relevant assignments and outstanding work for the requester.
- Report architecture, QA and deployment milestones. Respect release approvals.
