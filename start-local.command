#!/bin/bash
set -euo pipefail

cd -- "$(dirname -- "$0")"

port=${MYGO_PORT:-8080}
if [[ ! "$port" =~ ^[1-9][0-9]{0,4}$ ]] || (( port > 65535 )); then
  printf 'MYGO_PORT 必须是 1–65535 之间的端口号。\n' >&2
  exit 1
fi
if /usr/bin/nc -z 127.0.0.1 "$port" 2>/dev/null; then
  printf '端口 %s 已被占用。可用 MYGO_PORT=8081 ./start-local.command 选择其他端口。\n' "$port" >&2
  exit 1
fi

python=.venv/bin/python
if [[ ! -x "$python" ]]; then
  python=python3
fi
if ! "$python" -c 'import sys; sys.exit(sys.version_info < (3, 12))' 2>/dev/null; then
  printf '启动需要 Python 3.12 或更新版本。请检查 python3 和现有的 .venv。\n' >&2
  exit 1
fi
if [[ "$python" == python3 ]]; then
  "$python" -m venv .venv
  python=.venv/bin/python
fi
if ! "$python" -m pip --disable-pip-version-check install --quiet -r requirements.txt; then
  printf '后端依赖安装失败。请查看上方的 pip 错误，再运行启动脚本。\n' >&2
  exit 1
fi

url="http://127.0.0.1:$port/"
printf '本地地址 %s\n按 Ctrl+C 停止服务。\n' "$url"

# The shell is replaced by the server below, so its PID stays the same.
server_pid=$$
(
  for (( attempt = 0; attempt < 75; attempt++ )); do
    kill -0 "$server_pid" 2>/dev/null || exit 0
    if /usr/bin/curl --noproxy '*' --fail --silent --max-time 1 "${url}healthz"; then
      /usr/bin/open "$url"
      exit
    fi
    sleep 0.2
  done
) >/dev/null 2>&1 &

exec "$python" -m server.app --host 127.0.0.1 --port "$port"
