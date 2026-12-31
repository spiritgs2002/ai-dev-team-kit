#!/bin/bash
set -euo pipefail

STATE_DIR="${AUTODEV_WORKSPACE:?}/.state"
LOG_FILE="${STATE_DIR}/feishu-watchdog.log"
command -v openclaw >/dev/null
mkdir -p "${STATE_DIR}"

ts() { date "+%Y-%m-%d %H:%M:%S"; }

# Keep log file bounded (max ~200 lines)
if [ -f "${LOG_FILE}" ] && [ "$(wc -l < "${LOG_FILE}")" -gt 300 ]; then
  tail -n 150 "${LOG_FILE}" > "${LOG_FILE}.tmp" && mv "${LOG_FILE}.tmp" "${LOG_FILE}"
fi

# 1. Check current OpenClaw Feishu channel status
STATUS_OUT="$(openclaw channels status 2>&1 || true)"
if echo "${STATUS_OUT}" | grep -qE "Feishu default:.*connected" && ! echo "${STATUS_OUT}" | grep -qE "Feishu default:.*disconnected"; then
  # Healthy; do nothing
  exit 0
fi

echo "[$(ts)] WARN: Feishu channel not connected. restarting OpenClaw gateway..." >> "${LOG_FILE}"

# 3. Restart OpenClaw gateway daemon and verify
openclaw daemon restart >> "${LOG_FILE}" 2>&1 || true
sleep 6
AFTER_OUT="$(openclaw channels status 2>&1 || true)"
if echo "${AFTER_OUT}" | grep -qE "Feishu default:.*connected" && ! echo "${AFTER_OUT}" | grep -qE "Feishu default:.*disconnected"; then
  echo "[$(ts)] OK: Feishu reconnected." >> "${LOG_FILE}"
else
  echo "[$(ts)] ERR: Feishu still not connected after restart. Will retry in 60s." >> "${LOG_FILE}"
fi
