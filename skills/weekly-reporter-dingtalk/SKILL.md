---
name: weekly-reporter-dingtalk
description: >-
  当用户贴出 git-weekly-reporter 历史周报「复制给智能体」的提示词，或要求把 git-weekly-reporter
  生成的周报填进钉钉日志（研发四组周报）时使用。支持 Windows 与 macOS：负责识别当前 AI 工具与操作系统、
  检查并接入 weekly-reporter MCP、通过 get_report 读取周报内容，并使用 computer use 填入钉钉周报草稿（绝不提交）。
---

# 钉钉研发四组周报自动填写（weekly-reporter MCP，支持 Windows / macOS）

本 Skill 托管于 `jiangwanyutao/git-weekly-reporter`，用于配合历史周报页的「复制给智能体」提示词：自动检查并接入本地 `weekly-reporter` MCP 服务，按周报 ID 读取完整周报，并通过 computer use 填入已打开的 **Windows 或 macOS** 钉钉桌面客户端「日志 → 研发四组周报」草稿。

---

## 前提条件（执行前必须检查）

必须同时满足以下条件，**缺少任意一项时立即告知用户缺什么并停止执行，不要强行尝试**：

1. **操作系统为 Windows 或 macOS**（先判断当前系统，Linux 等其他系统停止并提示不支持）：
   - **macOS**：`uname -s` 返回 `Darwin`；
   - **Windows**：环境变量 `OS=Windows_NT` 或 PowerShell `$IsWindows` 为真（Git Bash 下 `uname -s` 为 `MINGW*`/`MSYS*`）。
2. **钉钉桌面客户端已登录并打开**：能够定位到钉钉主窗口并进入「日志」页面。
3. **当前 AI 工具具备 computer use（桌面界面控制）能力**：
   - 在 Orca 环境中可使用 `orca computer`（Windows 与 macOS 均支持）；
   - 在其他工具中使用该工具自带的 computer use（截屏、鼠标点击、键盘输入）能力。
   - 若当前环境既无 `orca computer` 又无其他 computer use 工具，直接告知用户「当前 AI 工具缺少 computer use 能力，无法操作钉钉客户端」并停止。
4. **macOS 额外系统权限要求**（仅 macOS 需要检查）：
   - 必须为当前 AI 工具及其所在终端/宿主应用（如 Orca、Terminal、iTerm2、Claude Code 等）开启以下两项权限：
     - **系统设置 → 隐私与安全性 → 辅助功能**（用于 `osascript` / System Events / `cliclick` / `orca computer` 控制键鼠与读取无障碍树）；
     - **系统设置 → 隐私与安全性 → 屏幕录制**（用于截取窗口画面以定位坐标与核对填写结果）。
   - 在 Orca 环境中可直接执行 `orca computer permissions --id accessibility --json` 与 `orca computer permissions --id screenshots --json` 打开授权页。未开启权限时提示用户按上述路径开启后重试，然后停止。

## 硬性禁止规则

1. **绝不点击「提交」按钮**：填写并截图核对完成后立即停止，让周报停留在草稿状态，由用户自行检查后手动提交。
2. **不捏造周报内容或字段**：MCP 读取失败或缺少字段时停止/询问用户，不凭空编造。
3. **不要在高速循环中混用会恢复剪贴板的 paste 工具**：在钉钉内嵌页面中连续粘贴易触发剪贴板竞态导致漏字：
   - **Windows 必须使用** `Set-Clipboard` + `Ctrl+V` 填中文长文本，并用键盘输入数字进度 `100`；
   - **macOS 必须使用** `printf '%s' "$text" | LANG=en_US.UTF-8 pbcopy` + `Cmd+V` 填中文长文本，并用 `osascript`（System Events）发送 `Tab` 和输入数字进度 `100`。
4. **前台窗口安全**：钉钉日志表单需要切到前台操作，**每次点击/发键前都必须校验前台窗口仍是钉钉**（Windows 校验 `GetForegroundWindow()`，macOS 通过 `osascript` 校验 frontmost 应用为 `DingTalk` / `钉钉` / `com.alibaba.DingTalkMac`），焦点切走立刻中止。首次操作前提醒用户切勿切窗；若用户本轮尚未明确要求立即操作钉钉界面，先简短说明并征得同意。

---

## 安装本 Skill（供首次使用的用户参考）

本 Skill 采用标准 Agent Skills 格式（含 YAML frontmatter），Windows 与 macOS 上的 Claude Code、Codex、Gemini CLI、Antigravity 等工具均可自动识别。

### 方式一：使用 `npx skills` 一键安装（推荐，Windows / macOS 通用）

```bash
# 全局安装到当前已安装的 AI 工具
npx skills add jiangwanyutao/git-weekly-reporter --skill weekly-reporter-dingtalk -g

# 或按工具单独指定：
npx skills add jiangwanyutao/git-weekly-reporter --skill weekly-reporter-dingtalk -g -a claude-code
npx skills add jiangwanyutao/git-weekly-reporter --skill weekly-reporter-dingtalk -g -a codex
npx skills add jiangwanyutao/git-weekly-reporter --skill weekly-reporter-dingtalk -g -a gemini-cli
```

### 方式二：直接下载 raw 文件到对应目录

各工具全局 Skill 目录与 MCP 配置文件路径（**Windows 与 macOS 相对 `~` 的路径完全一致**；macOS 上 `~` 为 `/Users/<用户名>`，Windows 上 `~` 为 `%USERPROFILE%`）：

| AI 工具 | 全局 Skill 目录（Windows / macOS 一致） | MCP 配置文件 / 接入命令（Windows / macOS 一致） |
|---|---|---|
| Claude Code | `~/.claude/skills/weekly-reporter-dingtalk/` | 运行 `claude mcp add --transport http ...`（写入 `~/.claude.json` 或 `.mcp.json`） |
| Codex | `~/.agents/skills/weekly-reporter-dingtalk/` | `~/.codex/config.toml` |
| Gemini CLI | `~/.gemini/skills/weekly-reporter-dingtalk/`（也可运行 `gemini skills install https://github.com/jiangwanyutao/git-weekly-reporter --path skills/weekly-reporter-dingtalk`） | `~/.gemini/settings.json` |
| Antigravity | `~/.gemini/skills/weekly-reporter-dingtalk/` | `~/.gemini/config/mcp_config.json` |
| Cursor | — | 项目 `.cursor/mcp.json` 或 `~/.cursor/mcp.json` |

#### macOS（以及 Git Bash / 类 Unix 终端）下载命令（bash / curl）

```bash
# 示例：安装到 Claude Code（Codex 改为 .agents，Gemini CLI / Antigravity 改为 .gemini）
TARGET_DIR="$HOME/.claude/skills/weekly-reporter-dingtalk"
BASE="https://raw.githubusercontent.com/jiangwanyutao/git-weekly-reporter/main/skills/weekly-reporter-dingtalk"
mkdir -p "$TARGET_DIR/scripts"
curl -fsSL "$BASE/SKILL.md" -o "$TARGET_DIR/SKILL.md"
curl -fsSL "$BASE/scripts/fill_dingtalk_report_mac.sh" -o "$TARGET_DIR/scripts/fill_dingtalk_report_mac.sh"
chmod +x "$TARGET_DIR/scripts/fill_dingtalk_report_mac.sh"
```

#### Windows PowerShell 下载命令

```powershell
# 示例：安装到 Claude Code（Codex 改为 .agents，Gemini CLI / Antigravity 改为 .gemini）
$TargetDir = Join-Path $HOME ".claude\skills\weekly-reporter-dingtalk"
New-Item -ItemType Directory -Force -Path (Join-Path $TargetDir "scripts") | Out-Null
$Base = "https://raw.githubusercontent.com/jiangwanyutao/git-weekly-reporter/main/skills/weekly-reporter-dingtalk"
Invoke-WebRequest -Uri "$Base/SKILL.md" -OutFile (Join-Path $TargetDir "SKILL.md")
Invoke-WebRequest -Uri "$Base/scripts/fill_dingtalk_report.ps1" -OutFile (Join-Path $TargetDir "scripts\fill_dingtalk_report.ps1")
```

---

## 执行步骤

### 第 1 步：识别当前 AI 工具与操作系统

先确认当前操作系统（Windows / macOS）、所处 AI 工具与桌面控制通道：

| AI 工具 | 判断依据（环境变量 / 运行时身份 / 配置文件） |
|---|---|
| **Claude Code** | 自身为 Claude Code，或环境变量存在 `CLAUDECODE` / `CLAUDE_CODE_*`，或用户目录存在 `~/.claude.json` 与 `claude` 命令 |
| **Codex** | 自身为 OpenAI Codex CLI / IDE 扩展，或环境变量存在 `CODEX_*`，配置文件位于 `~/.codex/config.toml` |
| **Gemini CLI** | 自身为 Gemini CLI，或环境变量存在 `GEMINI_CLI*`，配置文件位于 `~/.gemini/settings.json` |
| **Antigravity** | 自身为 Antigravity（CLI/Desktop），配置文件位于 `~/.gemini/config/mcp_config.json` |
| **Cursor** | 自身为 Cursor Agent，或环境变量存在 `CURSOR_*`，MCP 配置文件位于 `.cursor/mcp.json` 或 `~/.cursor/mcp.json` |

同时判断 computer use 通道：
- 若环境变量存在 `ORCA_TERMINAL_HANDLE` 或 `ORCA_CLI_COMMAND`，或终端可执行 `orca computer --help`，使用 **Orca Computer Use**（Windows 搭配 `./scripts/fill_dingtalk_report.ps1`，macOS 搭配 `./scripts/fill_dingtalk_report_mac.sh`）。
- 否则检查当前工具是否内置 computer use 工具；都没有则立即按「前提条件」告知用户并停止。
- 若当前为 macOS，先确认已开启「辅助功能」和「屏幕录制」权限（在 Orca 环境可用 `orca computer capabilities --json` 核对）。

---

### 第 2 步：检查并接入 `weekly-reporter` MCP

先检查当前会话的可用工具列表中是否已存在名为 `weekly-reporter` 的 MCP 服务器，且能看到 `get_report` 工具：

- **已配置且可用**：直接进入第 3 步。
- **未配置（或配置已失效）**：从用户贴进来的提示词中提取 `MCP 服务地址`（`<url>`，形如 `http://127.0.0.1:3917/mcp`）和 `MCP 访问令牌`（`<token>`），按当前工具写入对应配置（Windows 与 macOS 写法与相对 `~` 路径一致）：

#### 1) Claude Code

在终端执行（如需所有项目通用可追加 `--scope user`）：

```bash
claude mcp add --transport http weekly-reporter <url> --header "Authorization: Bearer <token>"
```

执行后可用 `claude mcp list` 核对状态。

#### 2) Codex

编辑 `~/.codex/config.toml`（若已存在 `[mcp_servers.weekly-reporter]` 则更新其 `url` 与 `http_headers`）：

```toml
[mcp_servers.weekly-reporter]
url = "<url>"
http_headers = { Authorization = "Bearer <token>" }
```

#### 3) Gemini CLI

编辑 `~/.gemini/settings.json`，在顶层 `mcpServers` 中合并以下节点（Gemini CLI 的 Streamable HTTP 传输字段为 `httpUrl`）：

```json
{
  "mcpServers": {
    "weekly-reporter": {
      "httpUrl": "<url>",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

#### 4) Antigravity

编辑 `~/.gemini/config/mcp_config.json`，在顶层 `mcpServers` 中合并以下节点：

```json
{
  "mcpServers": {
    "weekly-reporter": {
      "serverUrl": "<url>",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

#### 5) Cursor

编辑项目 `.cursor/mcp.json`（或全局 `~/.cursor/mcp.json`）：

```json
{
  "mcpServers": {
    "weekly-reporter": {
      "url": "<url>",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

> **重要（关于重启生效）**：Claude Code、Codex、Gemini CLI、Antigravity 等工具在新增或修改 MCP 配置后，通常需要**重启工具或新开会话**才会加载新的 MCP 工具列表。写入配置后，如果当前会话还看不到 `weekly-reporter` 的 `get_report` 工具，**明确告诉用户：已配置好 `weekly-reporter` MCP，请重启当前 AI 工具后再把刚才那段提示词贴进来一次**，然后结束本轮，不要继续猜内容。

---

### 第 3 步：调用 MCP 的 `get_report` 读取周报

调用 `weekly-reporter` MCP 的 `get_report` 工具，传入提示词中的周报 ID：

```json
{
  "id": "<提示词里的周报 ID>"
}
```

若调用失败（连接超时、连接被拒绝、401 未授权、找不到周报等），停止后续步骤并提示用户逐项排查：

1. **周报生成软件（git-weekly-reporter）是否处于打开状态**（软件关闭后内置 MCP 服务会同步停止）；
2. **软件「设置 → MCP」中是否已开启「启用 MCP 服务」并已保存**；
3. **当前 MCP 配置里的端口与访问令牌是否和软件设置页完全一致**（若改过端口或重新生成过令牌，需更新 MCP 配置并重启工具）。

---

### 第 4 步：解析周报字段

根据 `get_report` 返回的 `content`（Markdown 正文）区分两种情况：

#### 情况 A：研发四组周报模板（包含 4 个固定字段）

按以下 4 个字段分别解析：

1. **工作内容情况**（`**工作内容情况：**` 下方按 `**【项目名】**` 分组、`1.` `2.` 编号的条目）：
   - 去掉序号前缀（如 `1. `）和 Markdown 加粗符号（`**`）；
   - **每个项目的第 1 条**在开头加上 `【项目名】\n`，同一项目的后续条目不重复加项目名；
   - 将所有条目保存为 UTF-8 JSON 字符串数组（Windows 写入 `$env:TEMP\weekly_items.json`，macOS 写入 `/tmp/weekly_items.json`），每条对应钉钉明细表的一行，进度默认填 `100`。
2. **项目耗时**：取 `**项目耗时：**` 后的文本（如 `项目A/项目B，40 小时`）。
3. **下周工作简单说明**：取 `**下周工作简单说明：**` 后的文本（如 `继续处理项目A/项目B需求`）。
4. **总工时**：取 `**总工时：**` 后的数字（如 `40`）。

工作内容 JSON 示例：

```json
[
  "【项目A】\n订单导出能力上线：按时间范围一键导出明细，替代手工整理表格。",
  "登录异常提示优化：修复网络波动退出问题，错误提示改为清晰指引。",
  "【项目B】\n核心结算校验补齐：为关键结算链路补齐自动校验用例。"
]
```

#### 情况 B：其他模板生成的周报（不包含上述 4 个字段）

1. 将正文中的每个工作条目当作「工作内容情况」的一行（同样按项目分组，每项目首条前加 `【项目名】\n`，去掉编号与 Markdown 加粗标记，默认进度 `100`）；
2. 其余 3 个字段（**项目耗时**、**下周工作简单说明**、**总工时**）不要擅自编造，先向用户询问这三个字段要填什么（或确认是否沿用「导入上篇」带过来的原值），拿到用户确认后再填写。

---

### 第 5 步：通过 Computer Use 填写钉钉「研发四组周报」

#### Windows / macOS 操作机制对照

| 环节 | Windows | macOS |
|---|---|---|
| 钉钉应用标识 | 进程名 `DingTalk`，优先用 `list-apps` 查 `pid:<PID>` | Bundle ID `com.alibaba.DingTalkMac`（应用名 `DingTalk` / `钉钉`），查不到用 `list-apps` 找 |
| 写入剪贴板（UTF-8） | `Set-Clipboard -Value $text` | `printf '%s' "$text" \| LANG=en_US.UTF-8 pbcopy` |
| 粘贴 / 全选快捷键 | `Ctrl+V` / `Ctrl+A` | `Cmd+V` / `Cmd+A` |
| 切换单元格 / 输入进度 | `Tab` + 键入 `100` | `Tab`（key code 48）+ 键入 `100` |
| 前台窗口守卫 | Win32 `GetForegroundWindow() == expectedHwnd` | `osascript` 读取 System Events `frontmost` 应用名与 bundleId，确认为钉钉 |
| 配套批处理脚本 | [scripts/fill_dingtalk_report.ps1](./scripts/fill_dingtalk_report.ps1) | [scripts/fill_dingtalk_report_mac.sh](./scripts/fill_dingtalk_report_mac.sh) |

下面按操作系统分别给出一步一步对应的流程（Orca 环境使用 `orca computer` + 配套脚本；其他工具环境使用工具自带的 computer use 执行等价操作）。

---

#### 5A. Windows 填写流程

##### 5A.1 定位钉钉窗口并进入「写日志 → 研发四组周报」

1. 先从 `list-apps` 获取钉钉精确 PID（避免浏览器标签页标题含 `dingtalk` 时误匹配到浏览器），再查窗口 ID 并截 1:1 坐标图：
   ```powershell
   orca computer list-apps --json
   orca computer list-windows --app pid:<DINGTALK_PID> --json
   orca computer get-app-state --app pid:<DINGTALK_PID> --window-id <WINDOW_ID> --screenshot-scale 1 --screenshot-format jpeg --json
   ```
   - `scale: 1` 下截图像素坐标与窗口坐标 1:1 对应。
2. 若当前不在「日志」页面，点击左侧导航进入「日志」；点击 **`+ 写日志`** 进入编辑页；确认顶部选中模板为 **`研发四组周报`**（否则点击切换）。

##### 5A.2 导入上篇并清空上周「工作内容情况」旧行

1. 点击右侧悬浮工具栏的 **`导入上篇`**，在原生确认框中点击 **`确定`**（Orca 中可在 `treeText` 找到对应 `element-index` 点击）。
2. 量取 `* 工作内容情况` 第 1 行右侧蓝色 **`删除`** 坐标 `(DEL_X, DEL_Y)`，使用脚本批量清空（每批 10~15 次，删完截图确认）直到显示 **`暂无数据`**（`$SkillDir` 为本 Skill 目录）：
   ```powershell
   pwsh -NoProfile -File (Join-Path $SkillDir "scripts\fill_dingtalk_report.ps1") `
     -Mode Delete -WindowId <WINDOW_ID> -DeleteClicks 15 -DeleteX <DEL_X> -DeleteY <DEL_Y>
   ```

##### 5A.3 添加行并逐条填入本周「工作内容情况」与进度 `100`

钉钉明细表最大高度约 6.3 行（超出后出现表内滚动条），表内 `Tab` 顺序固定为：`第 i 行工作内容` → `第 i 行进度（%）` → `第 i+1 行工作内容`。

1. 先点 **`添加`** 直到出现内部滚动条（约 6~7 次），此时 `添加` 按钮坐标固定；截图量取固定后的 `(ADD_X, ADD_Y)` 和第 1 行工作内容框 `(ROW1_CONTENT_X, ROW1_CONTENT_Y)`。
2. 计算 `REMAINING_ADD = 总条数 - 当前已有行数`，可先加 `-DryRun` 校验窗口矩形、DPI 与目标屏幕坐标，再运行填充脚本：
   ```powershell
   pwsh -NoProfile -File (Join-Path $SkillDir "scripts\fill_dingtalk_report.ps1") `
     -Mode Fill -WindowId <WINDOW_ID> `
     -JsonPath "$env:TEMP\weekly_items.json" `
     -AddClicks <REMAINING_ADD> `
     -AddX <ADD_X> -AddY <ADD_Y> `
     -StartMode FirstContent `
     -StartX <ROW1_CONTENT_X> -StartY <ROW1_CONTENT_Y>
   ```
   - 非 Orca 环境：用自带 computer use 补足行数，点击第 1 行，循环 `Set-Clipboard -Value <条文>` → `Ctrl+V` → `Tab` → 键入 `100` → `Tab`。

##### 5A.4 填写下方 3 个字段：下周工作简单说明、总工时、项目耗时

向下滚动表单露出下方输入框并截图定位坐标（情况 B 下用户选择保留导入上篇原值的字段跳过不改）：
1. **下周工作简单说明**：点击输入框 → `Ctrl+A` → `Set-Clipboard -Value "<下周工作简单说明>"` → `Ctrl+V`。
2. **总工时**：点击输入框 → `Ctrl+A` → 键入数字（如 `40`）。
3. **项目耗时**：点击输入框 → `Ctrl+A` → `Set-Clipboard -Value "<项目耗时>"` → `Ctrl+V`。

---

#### 5B. macOS 填写流程

##### 5B.1 定位钉钉窗口并进入「写日志 → 研发四组周报」

1. 先确认辅助功能与屏幕录制权限正常，再用 `list-apps` 定位 Mac 版钉钉（Bundle ID 通常为 **`com.alibaba.DingTalkMac`**，应用名为 `DingTalk` 或 `钉钉`；若查不到则直接从 `list-apps` 输出中按名称查找其 `bundleId` 或 `pid`）：
   ```bash
   orca computer list-apps --json
   orca computer list-windows --app com.alibaba.DingTalkMac --json
   orca computer get-app-state --app com.alibaba.DingTalkMac --window-id <WINDOW_ID> --screenshot-scale 1 --screenshot-format jpeg --json
   ```
2. 若当前不在「日志」页面，点击左侧导航进入「日志」；点击 **`+ 写日志`** 进入编辑页；确认顶部选中模板为 **`研发四组周报`**（否则点击切换）。

##### 5B.2 导入上篇并清空上周「工作内容情况」旧行

1. 点击右侧悬浮工具栏的 **`导入上篇`**，在弹出的确认框中点击 **`确定`**（Orca 中优先使用 `treeText` 中的 `element-index` 点击）。
2. 量取 `* 工作内容情况` 第 1 行右侧蓝色 **`删除`** 的窗口坐标 `(DEL_X, DEL_Y)`，使用 macOS 脚本批量清空（每批 10~15 次，删完截图确认）直到显示 **`暂无数据`**（`$SKILL_DIR` 为本 Skill 目录）：
   ```bash
   bash "$SKILL_DIR/scripts/fill_dingtalk_report_mac.sh" \
     --mode Delete --window-id <WINDOW_ID> \
     --delete-clicks 15 --delete-x <DEL_X> --delete-y <DEL_Y>
   ```
   - 脚本每次点击前都会通过 `osascript` 检查前台应用是钉钉；坐标点击优先用 System Events，若 System Events 无法点击则自动检测 `cliclick`（未装时会提示 `brew install cliclick` 并退出）。

##### 5B.3 添加行并逐条填入本周「工作内容情况」与进度 `100`

1. 先点 **`添加`** 直到表格出现内部垂直滚动条（约 6~7 次），此时 `添加` 按钮坐标固定；截图量取固定后的 `(ADD_X, ADD_Y)` 和第 1 行工作内容框 `(ROW1_CONTENT_X, ROW1_CONTENT_Y)`。
2. 计算 `REMAINING_ADD = 总条数 - 当前已有行数`，先加 `--dry-run` 校验窗口坐标，再执行填充脚本：
   ```bash
   bash "$SKILL_DIR/scripts/fill_dingtalk_report_mac.sh" \
     --mode Fill --window-id <WINDOW_ID> \
     --json-path "/tmp/weekly_items.json" \
     --add-clicks <REMAINING_ADD> \
     --add-x <ADD_X> --add-y <ADD_Y> \
     --start-mode FirstContent \
     --start-x <ROW1_CONTENT_X> --start-y <ROW1_CONTENT_Y>
   ```
   - 脚本内部采用 `jq` 或 macOS 内置 `osascript -l JavaScript` 读取 JSON（无手写解析），逐条以 `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pbcopy` 写入 UTF-8 剪贴板，每次发键前校验前台应用仍是钉钉，随后发送 `Cmd+V` → `Tab`（key code 48）→ 键入 `100` → `Tab`。
   - 非 Orca 环境：用自带 computer use 补足行数，点击第 1 行，每条先用 `osascript` 确认 frontmost 是钉钉，再执行 `printf '%s' "$text" | LANG=en_US.UTF-8 pbcopy` → `Cmd+V` → `Tab` → 键入 `100` → `Tab`。

##### 5B.4 填写下方 3 个字段：下周工作简单说明、总工时、项目耗时

向下滚动表单露出下方输入框并截图定位坐标（每次发键前先用 `osascript` 确认钉钉在前台；情况 B 下用户选择保留导入上篇原值的字段跳过不改）：
1. **下周工作简单说明**：点击输入框 → `Cmd+A` → `printf '%s' "$next_week" | LANG=en_US.UTF-8 pbcopy` → `Cmd+V`。
2. **总工时**：点击输入框 → `Cmd+A` → 键入数字（如 `40`）。
3. **项目耗时**：点击输入框 → `Cmd+A` → `printf '%s' "$project_hours" | LANG=en_US.UTF-8 pbcopy` → `Cmd+V`。

---

#### 5.5 截图验收并停在草稿状态（Windows / macOS 通用）

1. 截取最终页面图核对：
   - 「工作内容情况」最后一行序号等于总条数，工作内容无空行/乱码，进度为 `100`；
   - 「下周工作简单说明」「总工时」「项目耗时」内容与周报一致。
2. 向用户汇报：本次填入的周报周期、涉及项目、工作内容总条数以及下方 3 个字段的值，并明确告知：**已停留在草稿状态，未点击提交，请检查无误后手动提交**。

---

## 常见排查

| 现象 | 适用系统 | 原因 | 处理方式 |
|---|---|---|---|
| `get_report` 报连接拒绝或超时 | 通用 | git-weekly-reporter 未打开，或设置 → MCP 未启用 | 打开软件并在「设置 → MCP」确认状态为「运行中」 |
| `get_report` 报 401 / 未授权 | 通用 | 令牌与软件当前保存的不一致 | 从提示词或软件设置页同步最新令牌，重启 AI 工具后重试 |
| 粘贴中文出现空白行 | 通用 | 使用了会抢先恢复剪贴板的 paste 工具或粘贴延迟太短 | Windows 用 `Set-Clipboard` + `Ctrl+V`，macOS 用 `pbcopy` + `Cmd+V`，必要时调大粘贴延迟（`-PasteDelayMs 200` / `--paste-delay-ms 200`） |
| 辅助功能 / 屏幕录制权限报错（`accessibility_error` / `screenshot_failed` / `osascript` 报错 1002） | macOS | 未给 AI 工具或宿主终端授予辅助功能 / 屏幕录制权限 | 打开「系统设置 → 隐私与安全性 → 辅助功能 / 屏幕录制」勾选对应工具与终端（Orca 可运行 `orca computer permissions --json`），重启终端后重试 |
| `pbcopy` 粘贴中文变成乱码或问号 | macOS | 非 UTF-8 locale 下 `pbcopy` 会按错误编码写入剪贴板 | 写入时必须显式设置 `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pbcopy`（配套脚本已内置） |
| 脚本报「前台应用已切换，不是钉钉」并退出 | macOS | 填表过程中用户切到了其他窗口或弹出系统提示框 | 保护机制生效避免按键泄漏；切回钉钉并确认已填条数，用 `--start-mode PrevProgress --start-index <已完成条数>` 续填 |
| System Events 无法点击指定坐标且未安装 `cliclick` | macOS | 钉钉内嵌页面不响应 System Events 坐标点击，且未安装回退工具 | 运行 `brew install cliclick` 安装后重新执行脚本 |
| PowerShell 读 JSON 中文乱码 | Windows | 未指定 UTF-8 编码 | 必须使用 `Get-Content -Raw -Encoding UTF8`（脚本已内置） |
| `--app DingTalk` 误匹配到浏览器 | Windows | 浏览器标签页标题含 `dingtalk` | 先通过 `list-apps` 取得钉钉进程 PID，传 `--app pid:<PID>` |
| 脚本中途报 `Foreground window changed` | Windows | 填表期间焦点离开钉钉窗口 | 保护机制生效避免输入泄漏；重新定位已填行数，用 `-StartMode PrevProgress -StartIndex <已完成条数>` 续填 |
