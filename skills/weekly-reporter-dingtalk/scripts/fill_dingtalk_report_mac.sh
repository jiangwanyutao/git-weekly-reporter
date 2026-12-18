#!/usr/bin/env bash
# 钉钉「研发四组周报」macOS 填表助手（批量删除旧行 / 批量添加行并填入工作内容与 100% 进度）。
#
# 工作方式：
# - 通过 Orca Computer Use 定位并激活钉钉窗口、截取验收图；
# - 剪贴板写入使用 UTF-8 环境的 pbcopy，快捷键使用 osascript（System Events：Cmd+V / Tab / 键入进度）；
# - 坐标点击优先使用 osascript（System Events），若 System Events 无法点击则回退到 cliclick（未安装时提示 brew install cliclick 并退出）；
# - 每次点击和按键前均通过 osascript 校验前台应用仍是钉钉，焦点切走立即非 0 退出，防止输入泄漏；
# - 绝不点击「提交」按钮。

set -euo pipefail

# 默认参数（与 Windows 版 fill_dingtalk_report.ps1 一一对应）
MODE="Fill"
WINDOW_ID=""

# Fill 模式参数
JSON_PATH=""
ADD_CLICKS=0
ADD_X=0
ADD_Y=0
START_MODE="FirstContent"
START_X=0
START_Y=0
START_INDEX=0
PROGRESS_VALUE="100"

# Delete 模式参数
DELETE_CLICKS=0
DELETE_X=0
DELETE_Y=0

# 节奏控制（毫秒）
CLICK_DELAY_MS=70
TAB_DELAY_MS=60
CLIPBOARD_DELAY_MS=40
PASTE_DELAY_MS=130
TYPE_DELAY_MS=60

# 应用与行为控制
APP="com.alibaba.DingTalkMac"
NO_FINAL_SCREENSHOT=0
DRY_RUN=0

# 优先使用 Orca 注入的 CLI 路径，缺省回退到 PATH 中的 orca
ORCA_BIN="${ORCA_CLI_COMMAND:-orca}"

usage() {
  cat <<'EOF'
用法:
  fill_dingtalk_report_mac.sh --mode Delete --window-id <ID> --delete-clicks <N> --delete-x <X> --delete-y <Y> [选项]
  fill_dingtalk_report_mac.sh --mode Fill   --window-id <ID> --json-path <PATH> --start-x <X> --start-y <Y> [选项]

通用选项:
  --mode <Fill|Delete>              执行模式（默认: Fill）
  --window-id <ID>                  钉钉窗口 ID（必填，来自 orca computer list-windows）
  --app <APP>                       应用选择器（默认: com.alibaba.DingTalkMac，也可传 pid:<PID>）
  --no-final-screenshot             结束后不自动截图
  --dry-run                         仅校验窗口与坐标，不发送任何点击或按键
  -h, --help                        显示本帮助

Fill 模式选项:
  --json-path <PATH>                UTF-8 JSON 字符串数组路径
  --add-clicks <N>                  需点击「添加」的次数（默认: 0）
  --add-x <X> --add-y <Y>           固定后的「添加」按钮窗口坐标
  --start-mode <FirstContent|PrevProgress>  起始格模式（默认: FirstContent）
  --start-x <X> --start-y <Y>       起始输入框窗口坐标
  --start-index <N>                 从 JSON 第 N 条开始续填（0 基，默认: 0）
  --progress-value <VAL>            每条填写的进度值（默认: 100）

Delete 模式选项:
  --delete-clicks <N>               批量点击「删除」的次数
  --delete-x <X> --delete-y <Y>     第 1 行「删除」按钮窗口坐标

节奏选项（毫秒）:
  --click-delay-ms <N>              点击间隔（默认: 70）
  --tab-delay-ms <N>                Tab 间隔（默认: 60）
  --clipboard-delay-ms <N>          写入剪贴板后等待（默认: 40）
  --paste-delay-ms <N>              Cmd+V 粘贴后等待（默认: 130）
  --type-delay-ms <N>               输入进度后等待（默认: 60）
EOF
}

die() {
  echo "错误: $*" >&2
  exit 1
}

require_value() {
  local flag="$1"
  local remaining="$2"
  if [[ "$remaining" -lt 2 ]]; then
    die "参数 $flag 缺少取值"
  fi
}

is_nonneg_int() {
  [[ "$1" =~ ^[0-9]+$ ]]
}

is_pos_int() {
  [[ "$1" =~ ^[1-9][0-9]*$ ]]
}

# 解析命令行参数
while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      require_value "$1" "$#"
      MODE="$2"
      shift 2
      ;;
    --window-id)
      require_value "$1" "$#"
      WINDOW_ID="$2"
      shift 2
      ;;
    --json-path)
      require_value "$1" "$#"
      JSON_PATH="$2"
      shift 2
      ;;
    --add-clicks)
      require_value "$1" "$#"
      ADD_CLICKS="$2"
      shift 2
      ;;
    --add-x)
      require_value "$1" "$#"
      ADD_X="$2"
      shift 2
      ;;
    --add-y)
      require_value "$1" "$#"
      ADD_Y="$2"
      shift 2
      ;;
    --start-mode)
      require_value "$1" "$#"
      START_MODE="$2"
      shift 2
      ;;
    --start-x)
      require_value "$1" "$#"
      START_X="$2"
      shift 2
      ;;
    --start-y)
      require_value "$1" "$#"
      START_Y="$2"
      shift 2
      ;;
    --start-index)
      require_value "$1" "$#"
      START_INDEX="$2"
      shift 2
      ;;
    --progress-value)
      require_value "$1" "$#"
      PROGRESS_VALUE="$2"
      shift 2
      ;;
    --delete-clicks)
      require_value "$1" "$#"
      DELETE_CLICKS="$2"
      shift 2
      ;;
    --delete-x)
      require_value "$1" "$#"
      DELETE_X="$2"
      shift 2
      ;;
    --delete-y)
      require_value "$1" "$#"
      DELETE_Y="$2"
      shift 2
      ;;
    --click-delay-ms)
      require_value "$1" "$#"
      CLICK_DELAY_MS="$2"
      shift 2
      ;;
    --tab-delay-ms)
      require_value "$1" "$#"
      TAB_DELAY_MS="$2"
      shift 2
      ;;
    --clipboard-delay-ms)
      require_value "$1" "$#"
      CLIPBOARD_DELAY_MS="$2"
      shift 2
      ;;
    --paste-delay-ms)
      require_value "$1" "$#"
      PASTE_DELAY_MS="$2"
      shift 2
      ;;
    --type-delay-ms)
      require_value "$1" "$#"
      TYPE_DELAY_MS="$2"
      shift 2
      ;;
    --app)
      require_value "$1" "$#"
      APP="$2"
      shift 2
      ;;
    --no-final-screenshot)
      NO_FINAL_SCREENSHOT=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "未知参数: $1（使用 --help 查看用法）"
      ;;
  esac
done

# 校验系统与依赖
if [[ "$(uname -s)" != "Darwin" ]]; then
  die "本脚本仅适用于 macOS，Windows 请使用 scripts/fill_dingtalk_report.ps1"
fi

if [[ "$MODE" != "Fill" && "$MODE" != "Delete" ]]; then
  die "--mode 必须为 Fill 或 Delete（收到: $MODE）"
fi

if [[ "$START_MODE" != "FirstContent" && "$START_MODE" != "PrevProgress" ]]; then
  die "--start-mode 必须为 FirstContent 或 PrevProgress（收到: $START_MODE）"
fi

if [[ -z "$WINDOW_ID" ]] || ! is_pos_int "$WINDOW_ID"; then
  die "必须提供正整数 --window-id"
fi

for num_val in "$ADD_CLICKS" "$ADD_X" "$ADD_Y" "$START_X" "$START_Y" "$START_INDEX" \
               "$DELETE_CLICKS" "$DELETE_X" "$DELETE_Y" \
               "$CLICK_DELAY_MS" "$TAB_DELAY_MS" "$CLIPBOARD_DELAY_MS" "$PASTE_DELAY_MS" "$TYPE_DELAY_MS"; do
  if ! is_nonneg_int "$num_val"; then
    die "数值参数必须为非负整数（收到: $num_val）"
  fi
done

command -v "$ORCA_BIN" >/dev/null 2>&1 || die "未找到 Orca CLI: $ORCA_BIN"
command -v osascript >/dev/null 2>&1 || die "未找到 osascript（macOS 系统组件缺失）"
command -v pbcopy >/dev/null 2>&1 || die "未找到 pbcopy（macOS 系统组件缺失）"

# 检测 JSON 解析方式：优先 jq，否则使用 macOS 内置 osascript -l JavaScript（JXA）
HAS_JQ=0
if command -v jq >/dev/null 2>&1; then
  HAS_JQ=1
fi

sleep_ms() {
  local ms="$1"
  if [[ "$ms" -le 0 ]]; then
    return 0
  fi
  local sec
  sec="$(awk -v m="$ms" 'BEGIN { printf "%.3f", m / 1000 }')"
  sleep "$sec"
}

invoke_orca() {
  local out
  if ! out="$("$ORCA_BIN" computer "$@" 2>&1)"; then
    die "orca computer 执行失败 ($*): $out"
  fi
  printf '%s' "$out"
}

# 校验当前前台应用是否为钉钉（每次点击/发键前调用，非钉钉立即退出，退出码非 0）
assert_foreground_dingtalk() {
  local fg_info fg_name fg_bid fg_lower
  fg_info="$(osascript <<'APPLESCRIPT'
tell application "System Events"
  set fp to first application process whose frontmost is true
  set appName to name of fp
  set bid to ""
  try
    set bid to bundle identifier of fp
  end try
  return appName & "|" & bid
end tell
APPLESCRIPT
)" || die "无法通过 System Events 读取前台应用（请在 系统设置 → 隐私与安全性 → 辅助功能 中授权当前终端/AI 工具）"

  fg_name="${fg_info%%|*}"
  fg_bid="${fg_info#*|}"
  fg_lower="$(printf '%s' "$fg_name" | tr '[:upper:]' '[:lower:]')"

  if [[ "$fg_bid" == "com.alibaba.DingTalkMac" || "$fg_lower" == *"dingtalk"* || "$fg_name" == *"钉钉"* ]]; then
    return 0
  fi

  die "前台应用已切换（当前: name=${fg_name}, bundleId=${fg_bid}），不是钉钉，已立即中止以防输入泄漏。"
}

# 解析精确应用选择器（优先 bundleId / name 精确匹配，避免误匹配浏览器标签页）
resolve_app_selector() {
  if [[ "$APP" =~ ^pid:[0-9]+$ ]]; then
    printf '%s' "$APP"
    return 0
  fi

  local apps_json pid
  apps_json="$(invoke_orca list-apps --json)"

  if [[ "$HAS_JQ" -eq 1 ]]; then
    pid="$(printf '%s' "$apps_json" | jq -r --arg app "$APP" '
      (.result.apps // [])
      | map(select(.bundleId == $app or .name == $app or .bundleId == "com.alibaba.DingTalkMac" or .name == "DingTalk" or .name == "钉钉"))
      | first
      | .pid // empty
    ')"
  else
    pid="$(osascript -l JavaScript - "$APP" "$apps_json" <<'JXA'
function run(argv) {
  var target = argv[0];
  var parsed = JSON.parse(argv[1]);
  var apps = (parsed && parsed.result && parsed.result.apps) ? parsed.result.apps : [];
  for (var i = 0; i < apps.length; i++) {
    var a = apps[i];
    if (a.bundleId === target || a.name === target || a.bundleId === 'com.alibaba.DingTalkMac' || a.name === 'DingTalk' || a.name === '钉钉') {
      return a.pid ? String(a.pid) : '';
    }
  }
  return '';
}
JXA
)"
  fi

  if [[ -n "$pid" ]]; then
    printf 'pid:%s' "$pid"
  else
    printf '%s' "$APP"
  fi
}

# 查询目标窗口的位置与尺寸（用于将窗口局部坐标换算为屏幕绝对坐标）
get_window_rect() {
  local app_sel="$1"
  local list_json rect_line
  list_json="$(invoke_orca list-windows --app "$app_sel" --json)"

  if [[ "$HAS_JQ" -eq 1 ]]; then
    rect_line="$(printf '%s' "$list_json" | jq -r --argjson wid "$WINDOW_ID" '
      (.result.windows // [])
      | map(select(.id == $wid))
      | first
      | if . then "\(.x|round) \(.y|round) \(.width|round) \(.height|round)" else empty end
    ')"
  else
    rect_line="$(osascript -l JavaScript - "$WINDOW_ID" "$list_json" <<'JXA'
function run(argv) {
  var wid = Number(argv[0]);
  var parsed = JSON.parse(argv[1]);
  var wins = (parsed && parsed.result && parsed.result.windows) ? parsed.result.windows : [];
  for (var i = 0; i < wins.length; i++) {
    var w = wins[i];
    if (Number(w.id) === wid) {
      return [Math.round(w.x), Math.round(w.y), Math.round(w.width), Math.round(w.height)].join(' ');
    }
  }
  return '';
}
JXA
)"
  fi

  if [[ -z "$rect_line" ]]; then
    die "在 orca computer list-windows --app $app_sel 中找不到 WindowId=$WINDOW_ID"
  fi
  printf '%s' "$rect_line"
}

# 坐标点击：先用 osascript（System Events），若无法点击指定坐标再回退到 cliclick
CLICK_BACKEND="osascript"

click_at_screen() {
  local sx="$1"
  local sy="$2"
  assert_foreground_dingtalk

  if [[ "$CLICK_BACKEND" == "osascript" ]]; then
    if osascript - "$sx" "$sy" >/dev/null 2>&1 <<'APPLESCRIPT'
on run argv
  set xPos to (item 1 of argv) as integer
  set yPos to (item 2 of argv) as integer
  tell application "System Events"
    tell (first application process whose frontmost is true)
      click at {xPos, yPos}
    end tell
  end tell
end run
APPLESCRIPT
    then
      return 0
    fi

    # System Events 点击坐标失败时，检查是否安装了 cliclick，未安装则提示并退出
    if ! command -v cliclick >/dev/null 2>&1; then
      die "System Events 无法点击指定坐标 (${sx},${sy})，且未检测到 cliclick。请先执行 brew install cliclick 后重试。"
    fi
    CLICK_BACKEND="cliclick"
    echo "提示: System Events 无法直接点击坐标，已切换为 cliclick。" >&2
  fi

  assert_foreground_dingtalk
  # 多屏场景下负坐标需在 cliclick 中加 = 前缀避免被误解析为相对偏移
  local cx="$sx" cy="$sy"
  [[ "$cx" -lt 0 ]] && cx="=${cx}"
  [[ "$cy" -lt 0 ]] && cy="=${cy}"
  cliclick "c:${cx},${cy}"
}

# 发送 Cmd+V 粘贴
send_cmd_v() {
  assert_foreground_dingtalk
  osascript -e 'tell application "System Events" to keystroke "v" using {command down}'
}

# 发送 Tab（key code 48 不受输入法布局影响）
send_tab() {
  assert_foreground_dingtalk
  osascript -e 'tell application "System Events" to key code 48'
}

# 键入 ASCII 字符串（用于填写进度 100）
send_keystroke_text() {
  local text="$1"
  [[ -z "$text" ]] && return 0
  assert_foreground_dingtalk
  osascript - "$text" <<'APPLESCRIPT'
on run argv
  tell application "System Events" to keystroke (item 1 of argv)
end run
APPLESCRIPT
}

# 读取 JSON 数组总条数（禁止手写 JSON 解析）
json_item_count() {
  local path="$1"
  if [[ "$HAS_JQ" -eq 1 ]]; then
    jq -r 'if type == "string" then 1 elif type == "array" then length else error("JSON 根节点必须是数组或字符串") end' "$path"
  else
    osascript -l JavaScript - "$path" <<'JXA'
ObjC.import('Foundation');
function run(argv) {
  var err = Ref();
  var content = $.NSString.stringWithContentsOfFileEncodingError(argv[0], $.NSUTF8StringEncoding, err);
  if (!content || content.isNil()) {
    throw new Error('读取 JSON 文件失败: ' + argv[0]);
  }
  var data = JSON.parse(content.js);
  if (typeof data === 'string') return '1';
  if (!Array.isArray(data)) throw new Error('JSON 根节点必须是数组或字符串');
  return String(data.length);
}
JXA
  fi
}

# 将 JSON 第 index 条按 UTF-8 写入 macOS 剪贴板（不附加多余换行）
copy_json_item_to_clipboard() {
  local path="$1"
  local idx="$2"
  if [[ "$HAS_JQ" -eq 1 ]]; then
    jq -j --argjson i "$idx" 'if type == "string" then . else (.[$i] | tostring) end' "$path" \
      | LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pbcopy
  else
    osascript -l JavaScript - "$path" "$idx" <<'JXA' | LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pbcopy
ObjC.import('Foundation');
function run(argv) {
  var err = Ref();
  var content = $.NSString.stringWithContentsOfFileEncodingError(argv[0], $.NSUTF8StringEncoding, err);
  if (!content || content.isNil()) {
    throw new Error('读取 JSON 文件失败: ' + argv[0]);
  }
  var data = JSON.parse(content.js);
  var idx = Number(argv[1]);
  var item = (typeof data === 'string') ? data : String(data[idx]);
  var nsStr = $.NSString.stringWithString(item);
  var bytes = nsStr.dataUsingEncoding($.NSUTF8StringEncoding);
  $.NSFileHandle.fileHandleWithStandardOutput.writeData(bytes);
}
JXA
  fi
}

APP_SELECTOR="$(resolve_app_selector)"
WIN_RECT="$(get_window_rect "$APP_SELECTOR")"
read -r WIN_X WIN_Y WIN_W WIN_H <<<"$WIN_RECT"

to_screen_x() { echo $(( WIN_X + $1 )); }
to_screen_y() { echo $(( WIN_Y + $1 )); }

if [[ "$MODE" == "Delete" ]]; then
  if ! is_pos_int "$DELETE_CLICKS" || ! is_pos_int "$DELETE_X" || ! is_pos_int "$DELETE_Y"; then
    die "Delete 模式要求 --delete-clicks、--delete-x、--delete-y 均为正整数"
  fi
  sx="$(to_screen_x "$DELETE_X")"
  sy="$(to_screen_y "$DELETE_Y")"

  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[DryRun] Mode=Delete App=$APP_SELECTOR Window=$WINDOW_ID WinRect=(${WIN_X},${WIN_Y},${WIN_W}x${WIN_H}) Clicks=$DELETE_CLICKS ScreenTarget=(${sx},${sy})"
    exit 0
  fi

  # 首击交由 Orca 执行，确保钉钉窗口可靠置前
  invoke_orca click --app "$APP_SELECTOR" --window-id "$WINDOW_ID" --x "$DELETE_X" --y "$DELETE_Y" --restore-window --no-screenshot --json >/dev/null
  sleep_ms "$CLICK_DELAY_MS"
  for (( i = 2; i <= DELETE_CLICKS; i++ )); do
    click_at_screen "$sx" "$sy"
    sleep_ms "$CLICK_DELAY_MS"
  done
  echo "Completed $DELETE_CLICKS delete clicks."
else
  if [[ -z "$JSON_PATH" || ! -f "$JSON_PATH" ]]; then
    die "Fill 模式要求提供存在的 --json-path 文件"
  fi
  if ! is_pos_int "$START_X" || ! is_pos_int "$START_Y"; then
    die "Fill 模式要求 --start-x 与 --start-y 为正整数"
  fi

  TOTAL_ITEMS="$(json_item_count "$JSON_PATH")"
  if ! is_pos_int "$TOTAL_ITEMS"; then
    die "JSON 文件中没有可填写的工作内容条目"
  fi
  if [[ "$START_INDEX" -ge "$TOTAL_ITEMS" ]]; then
    die "StartIndex ($START_INDEX) >= 总条数 ($TOTAL_ITEMS)"
  fi
  REMAINING_COUNT=$(( TOTAL_ITEMS - START_INDEX ))

  if [[ "$DRY_RUN" -eq 1 ]]; then
    add_info="0"
    if [[ "$ADD_CLICKS" -gt 0 ]]; then
      add_info="$ADD_CLICKS @ screen($(to_screen_x "$ADD_X"),$(to_screen_y "$ADD_Y"))"
    fi
    echo "[DryRun] Mode=Fill App=$APP_SELECTOR Window=$WINDOW_ID WinRect=(${WIN_X},${WIN_Y},${WIN_W}x${WIN_H}) Add=$add_info Start=(${START_X},${START_Y},${START_MODE}) Items=$REMAINING_COUNT Progress=$PROGRESS_VALUE"
    exit 0
  fi

  start_ts="$(date +%s)"

  if [[ "$ADD_CLICKS" -gt 0 ]]; then
    if ! is_pos_int "$ADD_X" || ! is_pos_int "$ADD_Y"; then
      die "当 --add-clicks > 0 时，--add-x 与 --add-y 必须为正整数"
    fi
    add_sx="$(to_screen_x "$ADD_X")"
    add_sy="$(to_screen_y "$ADD_Y")"
    echo "Adding $ADD_CLICKS rows at ($ADD_X, $ADD_Y) [screen ($add_sx, $add_sy)]..."
    invoke_orca click --app "$APP_SELECTOR" --window-id "$WINDOW_ID" --x "$ADD_X" --y "$ADD_Y" --restore-window --no-screenshot --json >/dev/null
    sleep_ms "$CLICK_DELAY_MS"
    for (( i = 2; i <= ADD_CLICKS; i++ )); do
      click_at_screen "$add_sx" "$add_sy"
      sleep_ms "$CLICK_DELAY_MS"
    done
    echo "Added $ADD_CLICKS rows in $(( $(date +%s) - start_ts ))s."
  fi

  echo "Focusing start cell ($START_X, $START_Y) [mode=$START_MODE]..."
  invoke_orca click --app "$APP_SELECTOR" --window-id "$WINDOW_ID" --x "$START_X" --y "$START_Y" --restore-window --no-screenshot --json >/dev/null
  sleep_ms 100

  filled=0
  for (( idx = START_INDEX; idx < TOTAL_ITEMS; idx++ )); do
    filled=$(( filled + 1 ))
    if [[ "$filled" -gt 1 || "$START_MODE" == "PrevProgress" ]]; then
      send_tab
      sleep_ms "$TAB_DELAY_MS"
    fi

    copy_json_item_to_clipboard "$JSON_PATH" "$idx"
    sleep_ms "$CLIPBOARD_DELAY_MS"

    send_cmd_v
    sleep_ms "$PASTE_DELAY_MS"

    send_tab
    sleep_ms "$TAB_DELAY_MS"

    send_keystroke_text "$PROGRESS_VALUE"
    sleep_ms "$TYPE_DELAY_MS"

    if (( filled % 10 == 0 || filled == REMAINING_COUNT )); then
      echo "Filled $filled / $REMAINING_COUNT items ($(( $(date +%s) - start_ts ))s elapsed)"
    fi
  done

  sleep_ms 150
  echo "All $REMAINING_COUNT items filled in $(( $(date +%s) - start_ts ))s."
fi

if [[ "$NO_FINAL_SCREENSHOT" -eq 0 ]]; then
  echo "Capturing final verification screenshot..."
  invoke_orca get-app-state --app "$APP_SELECTOR" --window-id "$WINDOW_ID" --screenshot-scale 1 --screenshot-format jpeg --json
fi
