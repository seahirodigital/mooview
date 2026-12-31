#!/bin/zsh

set -euo pipefail

readonly REPOSITORY_PATH="/Users/user/Library/CloudStorage/OneDrive-個人用/開発/mooview"
readonly CONFIG_PATH="/Users/user/.config/mooview/disclosure-mlx-worker.env"
readonly PRIVATE_NODE_PATH="/Users/user/Library/Application Support/MooView/runtime/node-v22.23.1-darwin-arm64/bin/node"

if [[ ! -f "${CONFIG_PATH}" ]]; then
  print -u2 "MLXワーカー設定ファイルがありません: ${CONFIG_PATH}"
  print -u2 "MOOVIEW_MLX_WORKER_SERVER_URL と MOOVIEW_MLX_WORKER_TOKEN を設定してください。"
  exit 1
fi

if [[ ! -f "${REPOSITORY_PATH}/scripts/disclosure-mlx-worker.mjs" ]]; then
  print -u2 "MLXワーカー本体がありません: ${REPOSITORY_PATH}/scripts/disclosure-mlx-worker.mjs"
  exit 1
fi

if [[ -x "${PRIVATE_NODE_PATH}" ]]; then
  readonly NODE_COMMAND="${PRIVATE_NODE_PATH}"
elif command -v node >/dev/null 2>&1; then
  readonly NODE_COMMAND="$(command -v node)"
else
  print -u2 "Node.jsが見つかりません: ${PRIVATE_NODE_PATH}"
  exit 1
fi

set -a
source "${CONFIG_PATH}"
set +a

cd "${REPOSITORY_PATH}"
exec "${NODE_COMMAND}" "${REPOSITORY_PATH}/scripts/disclosure-mlx-worker.mjs"
