<h2 align="center">Git Weekly Reporter：基于 Git 提交记录的 AI 周报桌面应用</h2>

<p align="center"><img src="docs/images/home.png" alt="Agent 模式：对话生成周报" width="92%"></p>

<p align="center">
  <a href="https://github.com/jiangwanyutao/git-weekly-reporter"><img src="https://img.shields.io/badge/Project%20Page-GitHub-blue" alt="Project Page"></a>
  <a href="https://github.com/jiangwanyutao/git-weekly-reporter/releases/latest"><img src="https://img.shields.io/github/v/release/jiangwanyutao/git-weekly-reporter?label=Release&color=brightgreen" alt="Release"></a>
  <img src="https://img.shields.io/badge/Tauri-2-24C8D8" alt="Tauri">
  <img src="https://img.shields.io/badge/React-19-61DAFB" alt="React">
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-lightgrey" alt="Platform">
  <a href="https://github.com/jiangwanyutao/git-weekly-reporter/stargazers"><img src="https://img.shields.io/github/stars/jiangwanyutao/git-weekly-reporter?style=flat" alt="Stars"></a>
</p>

<p align="center">
  <a href="https://github.com/jiangwanyutao/git-weekly-reporter/releases/latest"><b>📦 下载最新安装包</b></a>
  &nbsp;|&nbsp;
  <a href="docs/UPDATER_GUIDE.md"><b>📘 发布与自动更新指南</b></a><br>
  安装后应用会自动检查新版本，国内网络可在设置中配置代理地址。
</p>

Git Weekly Reporter 是一款跨平台的 **AI 周报桌面应用**。它读取本地 Git 仓库的提交记录，按 **项目 → 模块 → 功能** 预聚合后交给大模型（智谱 GLM / MiniMax / 任意 OpenAI 兼容厂商），生成一份**给团队和上级看得懂**的结构化周报，并支持历史检索、导出、Notion 同步、自动填写钉钉日志，以及基于已保存周报生成月度和年度总结。

应用有两种界面：**经典模式**按「仪表盘 → 历史 → 设置」分页操作；**Agent 模式**用对话完成同样的事，说一句「生成本周周报」或「做个今年的年度总结」即可。

本仓库是应用的**完整源码与发布入口**：前端位于 `src/`，Tauri 桌面壳位于 `src-tauri/`，GitHub Actions 会在打 tag 时自动构建 Windows / macOS 安装包并发布更新清单。

## 交流与反馈

使用、模型接入或二次开发遇到问题，欢迎提交 [Issue](https://github.com/jiangwanyutao/git-weekly-reporter/issues)，也欢迎分享提示词模板与周报案例。

## 它用来做什么

写周报最耗时的不是"写"，而是回忆这一周到底做了什么、再把几十条零碎提交翻译成别人听得懂的话。Git Weekly Reporter 把这件事拆成了三步：

在**采集侧**，你只需把本地仓库目录添加为项目，应用会调用系统 `git` 按日期范围拉取提交。每个项目可以单独指定分支范围和作者范围，多项目的提交会合并排序后展示，可逐条勾选或按项目全选，只有勾选的提交才会参与生成。

在**生成侧**，应用不会把原始提交直接丢给模型。提交会先经过噪音过滤（版本号、合并、格式化等）、按模块聚合、按工作量估算条目数，再连同各项目的背景信息（README、package.json 等）一起组装进提示词。生成完成后会做确定性扫描，发现残留的表名、类名、单号等技术词时自动触发一次二次润色，只改写有问题的句子，其余内容保持不变。

在**沉淀侧**，每份周报都会以结构化数据保存在本地，可按关键词和日期检索、逐条复制、导出 JSON，可同步到 Notion、填进钉钉日志，月底和年底还能把已保存的周报汇总成一份翻页式的总结报告。

适合的使用场景包括：

- 个人开发者每周汇报，不想再手工翻 `git log`
- 同时维护多个仓库、多个分支，需要把工作合并到一份周报里
- 团队要求周报"说人话"，不能出现代码标识符和内部编号
- 希望把周报沉淀到 Notion 或其他知识库

## 功能特性

**提交采集**

- 项目管理：添加 / 删除本地 Git 仓库，支持项目别名
- 每项目抓取配置：分支范围（全部 / 当前 / 指定，默认全部避免漏提交）和作者范围（继承全局 / 全部 / 指定）
- 提交筛选：按日期范围过滤，多项目合并排序，支持逐条勾选与项目级全选，自动排除 stash 提交

**AI 生成**

- 多模型提供商：内置智谱 GLM、MiniMax，并可添加任意 OpenAI 兼容厂商（自定义名称、协议、API Key、模型、请求地址）
- 提交预聚合：噪音过滤、按模块归组、按工作量分配条目数，避免提交多时变成流水账
- 项目背景注入：自动读取各项目 README / package.json 等作为上下文，并与提交前缀 `[项目名]` 对齐
- 流式输出：推理过程与正文实时展示，生成完成自动入库
- 技术词二次润色：生成后扫描残留的表名、类名、单号等，仅在发现时调用模型定点改写，结构被改坏则自动退回原稿
- 提示词模板库：内置「按功能归并」「按工作方向分条」「逐个功能点写」「归纳提炼」「基础分类」「本周完成」「研发四组周报」七套周报模板，可随时切换或自定义（变量 `{{commits}}`），内置模板随版本更新，自定义内容原样保留
- 定时生成：按设定的星期和时间在后台生成周报，结果出现在对话列表里

**Agent 模式**

- 对话式操作：读取提交、生成或改写周报、查询历史、生成月度 / 年度总结、同步 Notion、填写钉钉日志，都可以用一句话完成
- 右侧面板：周报正文、概况和「涉及改动」文件列表，中文路径原样显示
- 复制给智能体：一键复制带周报 ID 与 MCP 接入信息的提示词，交给外部编程工具继续处理

**月度与年度总结**

- 基于本地已保存的周报生成，不重新拉取 Git 提交；同一周有多份周报时取最新的一份
- 年度周报较多时先按月压缩成要点，再汇总成年度总结
- 翻页式报告页面：关键词、核心数字、项目排行、最长连续周数、高光时刻、下阶段重点和完整正文，支持全屏与键盘翻页
- 历史页中总结单独分类，不混在周报列表和周报计数里

**钉钉日志填写（Windows / macOS）**

- 打开钉钉日志模板，先清除草稿，再按周报条目逐行填写工作内容、项目耗时和下周说明
- 表格行数从屏幕上的序号读取并核对，避免内容填到下方表格；填完后核对草稿内容
- 只填写草稿，不会点击提交；填写期间请勿操作鼠标和键盘

**沉淀与同步**

- 历史管理：关键词搜索、按日期和类型筛选、导出 JSON，按周查看全年周报的热力图
- 逐条复制：周报和总结里的每一条，鼠标悬停时出现单独的复制按钮，经典模式和 Agent 模式都可用
- Notion 同步：生成后自动或手动同步，支持追加正文 / 创建子页面两种方式，长周报按 Notion 单次 100 块上限自动分批
- 自动备份：按设定间隔把周报、对话和配置备份到本地目录，可从备份恢复
- 代理支持：Notion 同步与更新检查均可配置独立代理地址

**MCP 服务**

- 应用内置 MCP 服务（默认端口 3917），Claude Code、Cursor 等编程工具可直接读取项目、提交、提示词模板和历史周报，也可以把生成好的周报保存回应用
- 提供工具：`list_projects`、`get_commits`、`list_prompt_templates`、`get_prompt_template`、`list_reports`、`get_report`、`save_report`
- 端口被占用时会提示占用端口的程序名称和进程号

**桌面体验**

- 跨平台：Tauri 2 构建，Windows / macOS 安装包
- 自定义标题栏、亮 / 暗 / 跟随系统三种主题、可拖拽分隔面板
- 表单控件使用 [Mellow UI](https://mellow.jwyt.cloud) 组件（下拉框、时间选择、复选框、单选、分段按钮）
- 自动更新：基于 Tauri updater + GitHub Releases，带进度弹窗

## 系统架构

```text
git-weekly-reporter
├── src                         前端（Vite + React + TypeScript）
│   ├── App.tsx                 路由入口与整体布局
│   ├── pages
│   │   ├── Dashboard.tsx       拉取提交、勾选、生成、润色、结果预览
│   │   ├── Settings.tsx        设置页入口，各分页在 settings/
│   │   ├── History.tsx         周报与总结的检索、筛选与导出
│   │   └── agent               Agent 模式：对话、历史、右侧面板与执行器
│   ├── lib
│   │   ├── git.ts              调用系统 git、解析日志与改动文件、提取项目背景
│   │   ├── commits.ts          噪音过滤、模块聚合、条目估算、技术词扫描
│   │   ├── glm.ts              多提供商流式请求与二次润色
│   │   ├── agent               Agent 规划器、对话与历史筛选
│   │   ├── period-summary.ts   月度 / 年度总结的生成、解析与统计
│   │   ├── dingtalk-fill       钉钉日志填写流程（定位、看图、核对）
│   │   ├── mcp-tools.ts        MCP 工具实现
│   │   ├── backup-service.ts   自动备份与恢复
│   │   └── notion.ts           Notion 分批同步
│   ├── store
│   │   ├── index.ts            Zustand 持久化状态
│   │   └── prompt-templates.ts 内置提示词模板库
│   └── components              标题栏、更新弹窗、总结报告页、shadcn/ui 与 Mellow UI 组件
├── src-tauri                   桌面壳（Rust）
│   ├── src/lib.rs              Tauri 命令注册
│   ├── src/mcp.rs              MCP 服务
│   ├── src/computer.rs         窗口截图与键鼠操作（钉钉填写使用）
│   ├── scripts                 Windows / macOS 的窗口操作脚本
│   ├── tauri.conf.json         窗口、打包、updater 配置
│   └── capabilities            权限声明（git 执行、文件写入等）
├── tests                       node:test 单元测试
├── docs/UPDATER_GUIDE.md       发布与自动更新指南
└── .github/workflows           tag 触发的 Windows / macOS 构建与发布
```

数据流：`设置页维护项目与模型 → 仪表盘或对话拉取 Git 日志 → 预聚合 + 项目背景组装提示词 → 流式生成 → 技术词扫描与定点润色 → 保存到本地 / 同步 Notion / 填写钉钉 → 历史页检索导出、汇总成月度和年度总结`。

Web 模式（`pnpm dev`）下不访问本机 Git，`src/lib/git.ts` 返回 mock 数据，适合调 UI；桌面模式（`pnpm tauri:dev`）才会调用真实 `git` 与系统能力。

## 技术栈

| 维度 | 技术 | 版本 |
|------|------|------|
| 桌面壳 | Tauri | 2.x |
| 前端框架 | React + React Router | 19 / 7 |
| 语言 | TypeScript | 5.8 |
| 构建 | Vite | 7 |
| 状态管理 | Zustand（persist） | 5 |
| UI | shadcn/ui + Mellow UI + Tailwind CSS | 3.4 |
| Markdown 渲染 | streamdown / react-markdown | - |
| Git 调用 | @tauri-apps/plugin-shell | 2 |
| 自动更新 | @tauri-apps/plugin-updater | 2 |
| 后端 HTTP | reqwest（rustls） | 0.12 |

## 快速开始

### 安装使用

前往 [Releases](https://github.com/jiangwanyutao/git-weekly-reporter/releases/latest) 下载对应平台安装包。首次启动后：

1. 「设置 → 项目」添加本地 Git 仓库目录，按需配置分支与作者范围
2. 「设置 → 模型」选择提供商并填入 API Key，可点击测试连接
3. 回到仪表盘选择日期范围，拉取提交，勾选后点击生成

### 本地开发

要求：Node.js 20+、pnpm 9+；桌面模式另需 Rust 工具链与 [Tauri 2 前置依赖](https://tauri.app/start/prerequisites/)。

```bash
pnpm install

# Web 模式：仅前端，使用 mock 提交数据，适合调 UI
pnpm dev

# 桌面模式：Tauri + Vite，调用真实 git 与系统能力
pnpm tauri:dev
```

### 构建

```bash
pnpm build          # 类型检查 + 前端产物
pnpm preview        # 预览前端产物
pnpm tauri:build    # 桌面安装包
```

类型检查随 `pnpm build` 执行；单独检查和运行测试：

```bash
pnpm exec tsc -p tsconfig.json --noEmit   # 只做类型检查
pnpm test                                 # node:test 单元测试，需要 Node.js 22.6+
```

### 发布新版本

1. 同步修改 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 中的版本号
2. 打 tag 并推送，GitHub Actions 会构建 Windows / macOS 安装包并生成 `latest.json`
3. 更新签名密钥可通过 `pnpm updater:keys` 生成，详见发布指南

## 文档导航

| 文档 | 说明 |
|------|------|
| [发布与自动更新指南](docs/UPDATER_GUIDE.md) | 签名密钥、updater 配置、GitHub Actions 发布流程 |
| [AGENTS.md](AGENTS.md) | 仓库结构与开发约定，供 AI 编码助手使用 |

## 产品预览

### Agent 模式

按周查看全年周报活跃热力图，支持关键词检索、按类型筛选、逐条复制与一键导出。

<p align="center">
  <img src="docs/images/history.png" alt="Agent 模式：历史周报与全年周活跃热力图" width="92%">
</p>

### 月度与年度总结

基于已保存周报自动去重汇总，进入翻页式报告页展示核心数字、项目排行、高光时刻与完整正文。

<p align="center">
  <img src="docs/images/period-summary.png" alt="年度总结：翻页式报告核心数字页" width="92%">
</p>

### 经典模式仪表盘

按日期与作者拉取多项目 Git 提交，逐条勾选筛选并流式生成结构化周报预览。

<p align="center">
  <img src="docs/images/dashboard.png" alt="经典模式仪表盘：提交列表与周报预览" width="92%">
</p>

### 设置

集中管理本地 Git 仓库的分支与作者抓取范围，以及内置和自定义提示词模板库。

| 设置：项目管理与抓取范围 | 设置：提示词模板库 |
|--------------------------|--------------------|
| <img src="docs/images/settings-projects.png" alt="设置：Git 项目管理与抓取范围" width="100%"> | <img src="docs/images/settings-prompts.png" alt="设置：提示词模板库" width="100%"> |

## 参与贡献

欢迎 Issue 与 Pull Request：

1. Fork 本仓库并创建特性分支
2. 遵循现有分层：Git 与提交处理进 `src/lib`，页面逻辑进 `src/pages`，持久化状态进 `src/store`，桌面能力进 `src-tauri`
3. 提交 PR 并描述变更动机与影响范围
