#!/bin/bash
# Install MyObsidian Web as a LaunchAgent so it comes back after a reboot.
#
#   ./install-launchd.sh --vault ~/Obsidian
#   ./install-launchd.sh --vault ~/Obsidian --port 8898
#   ./install-launchd.sh --vault ~/Obsidian --no-auth   # trusted networks only
#   ./install-launchd.sh --uninstall
set -euo pipefail

LABEL="com.myobsidian.web"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/myobsidian-web.log"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

VAULT=""
PORT="8898"
NO_AUTH=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --vault) VAULT="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --no-auth) NO_AUTH="1"; shift ;;
    --uninstall)
      launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
      rm -f "$PLIST"
      echo "已移除 $LABEL"
      exit 0
      ;;
    *) echo "未知參數:$1" >&2; exit 1 ;;
  esac
done

if [[ -z "$VAULT" ]]; then
  echo "用法:$0 --vault /path/to/vault [--port 8898] [--no-auth]" >&2
  exit 1
fi

VAULT="$(cd "$VAULT" && pwd)"   # 存絕對路徑,launchd 沒有你的 shell 環境
NODE="$(command -v node)"
if [[ -z "$NODE" ]]; then
  echo "找不到 node。請先安裝 Node.js(brew install node)。" >&2
  exit 1
fi

if [[ ! -d "$ROOT/node_modules" ]]; then
  echo "找不到 $ROOT/node_modules,請先在專案根目錄執行 npm install。" >&2
  exit 1
fi

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"

# KeepAlive restarts it if it crashes; RunAtLoad starts it at login.
{
  cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$ROOT/web/server.js</string>
  </array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>MYOB_VAULT</key><string>$VAULT</string>
    <key>MYOB_WEB_PORT</key><string>$PORT</string>
PLIST
  [[ -n "$NO_AUTH" ]] && echo "    <key>MYOB_WEB_NO_AUTH</key><string>1</string>"
  cat <<PLIST
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST
} > "$PLIST"

launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$UID" "$PLIST"

echo "已安裝 $LABEL"
echo "  專案:  $ROOT"
echo "  Vault: $VAULT"
echo "  紀錄:  $LOG"
[[ -n "$NO_AUTH" ]] && echo "  ⚠️  已關閉 token 驗證,只在完全信任的網路使用。"
echo
sleep 1
echo "--- 啟動訊息(含帶 token 的網址)---"
tail -n 12 "$LOG" 2>/dev/null || echo "(尚無紀錄,稍候再看 $LOG)"
