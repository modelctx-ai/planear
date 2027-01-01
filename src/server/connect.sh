#!/bin/sh
# 在没有浏览器的机器上登录 Signal，并写好客户端配置。由服务在 /connect.sh 提供，说明见 docs/connect.md。
#   curl -fsSL https://signal.example.com/connect.sh | sh -s -- [claude|codex|token]
# 不写客户端时配置本机已装的；token 只把令牌写到标准输出。
set -eu

server='https://signal.example.com'
locale='zh'

say() {
  if [ "$locale" = zh ]; then echo "$1" >&2; else echo "$2" >&2; fi
}
fail() {
  say "$@"
  exit 1
}
has() { command -v "$1" >/dev/null 2>&1; }
# 取出 JSON 中某个文字字段的值。Signal 的这几个返回都只有一层。
field() { printf '%s' "$2" | sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p"; }

# 放在函数里，下载不完整时什么都不会执行。
main() {
  targets="$*"
  for target in $targets; do
    case "$target" in
      claude | codex) has "$target" || fail "这台机器上没有 $target" "$target is not installed on this machine" ;;
      token) ;;
      *) fail "只能写 claude、codex 或 token" "Use claude, codex or token" ;;
    esac
  done
  if [ -z "$targets" ]; then
    if has claude; then targets=claude; fi
    if has codex; then targets="$targets codex"; fi
    targets=${targets# }
    [ -n "$targets" ] || targets=token
  fi

  # 一个客户端一份令牌，可以分别选身份、分别撤销。
  for target in $targets; do
    case "$target" in
      claude) login 'Claude Code' && add_claude ;;
      codex) login 'Codex' && add_codex ;;
      token) login 'Agent' && printf '%s\n' "$token" ;;
    esac
  done
}

login() {
  grant='urn:ietf:params:oauth:grant-type:device_code'
  name="$1 · $(uname -n | tr -cd 'A-Za-z0-9._-')"
  reply=$(curl -sS -H 'content-type: application/json' "$server/oauth/register" \
    -d "{\"client_name\":\"$name\",\"grant_types\":[\"$grant\"]}")
  client=$(field client_id "$reply")
  reply=$(curl -sS "$server/oauth/device" -d "client_id=$client")
  device=$(field device_code "$reply")
  [ -n "$device" ] || fail "登录失败：$reply" "Login failed: $reply"

  say "
$1：在任意设备的浏览器里打开
  $(field verification_uri_complete "$reply")
核对代码 $(field user_code "$reply")，选好 Agent 后点「允许」。" "
$1: open this in a browser on any device
  $(field verification_uri_complete "$reply")
Check that the code is $(field user_code "$reply"), choose an agent and press Allow."

  while :; do
    sleep 5
    # 网络偶尔不通时接着等。
    reply=$(curl -sS "$server/oauth/token" --data-urlencode "grant_type=$grant" \
      -d "device_code=$device" -d "client_id=$client") || continue
    token=$(field access_token "$reply")
    [ -z "$token" ] || return 0
    case "$(field error "$reply")" in
      authorization_pending | slow_down | '') ;;
      *) fail "登录失败：$(field error_description "$reply")" "Login failed: $(field error_description "$reply")" ;;
    esac
  done
}

add_claude() {
  claude mcp remove --scope user signal </dev/null >/dev/null 2>&1 || true
  claude mcp add --scope user --transport http signal "$server/mcp" \
    --header "Authorization: Bearer $token" </dev/null >/dev/null
  say "Claude Code 已接入" "Claude Code is connected"
}

add_codex() {
  config="${CODEX_HOME:-$HOME/.codex}/config.toml"
  codex mcp remove signal </dev/null >/dev/null 2>&1 || true
  umask 077
  mkdir -p "${config%/*}"
  printf '\n[mcp_servers.signal]\nurl = "%s/mcp"\nhttp_headers = { Authorization = "Bearer %s" }\n' \
    "$server" "$token" >>"$config"
  # 里面有令牌，只让自己读。
  chmod 600 "$config"
  say "Codex 已接入" "Codex is connected"
}

main "$@"
