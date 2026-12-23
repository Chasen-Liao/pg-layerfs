# `use-layerfs` — PenguinHarness LayerFS 插件开发计划

## 1. 目标与范围

把 [LayerFS](https://github.com/Ephemeral-AI-Lab/layerfs) 以**纯独立插件**形态接入 PenguinHarness，零侵入 Penguin 本体代码，先把两件事做到好用：

1. **Workbench 看板（App Center 应用 + 会话旁标签页）**：把 DeepSeek Harness（`dsh-layerfs`）的看板能力搬进 PenguinHarness，并吸收 LayerFS `#421`（Sandwave）和 `#446`（三栏控制面）的设计思路，原生适配 Penguin 的主题、暗黑模式和中英双语。
2. **Agent Skill 与工作流**：教 Penguin Agent 规范地以每会话/子 Agent 独立分支、显式 `--caller`、无挂载 `file` 写入 + 临时 `workspace exec` 沙箱构建的方式开发。

> **暂不做的事（留到 Phase 2）**：
> 本仓库不改 PenguinHarness Core。等纯插件跑顺、验证真实使用手感后，再按需回主仓提 PRFC 讨论：
> - 可插拔的无挂载 `FsPort` / `WorkspaceFiles` seam（让内置 `read_file`/`edit_file` 和 Files 面板直接读写 Branch）；
> - `session_create` / `session_close` 生命周期钩子（开对话自动 fork、关对话自动清理挂载）；
> - 外部运行时 `./web` 插件对 `DockModule.panels` / `SettingsModule.sections` 的桥接。

---

## 2. 插件架构与目录结构

遵循 PenguinHarness 官方外部插件包规范（`penguin plugin build` / `penguin plugin link` / `penguin agent plugin add`，无需额外打包器）：

```text
use-layerfs/
├── package.json                      # 插件包元信息（name: "use-layerfs"）
├── tsconfig.json                     # src/ 声明编译配置（给 penguin-kit build 读取）
├── ifaces.json                       # 由 `penguin plugin build .` 自动生成
├── icon.svg                          # 插件商店单色图标（currentColor）
├── src/
│   └── index.ts                      # @Component 声明 card / skills / workbenches
├── skills/
│   └── layerfs/
│       └── SKILL.md                  # Agent 侧 LayerFS 使用规范（带 dated version）
└── workbenches/
    └── layerfs/                      # Workbench 看板应用（Server 自动编译加载与版本化）
        ├── package.json              # penguin.version + appCenter + sessionTabs manifest
        ├── layerfs-cli.ts            # layerfs --json 安全执行器、路径解析与 calls.jsonl 读取
        ├── index.ts                  # Node TS Handler（REST API + SSE 实时流 + Session 联动）
        └── ui/
            ├── icon.svg              # 单色图标（Dock / Launcher）
            ├── color-icon.svg        # 彩色图标（App Center Tile，全出血方图）
            ├── index.html            # 页面外壳（Server 自动注入 import map 与 penguin-ui CSS）
            ├── style.css             # 严格使用 --ui-* 主题变量的布局样式
            └── app.tsx               # React + @prismshadow/penguin-ui 原生看板界面
```

### 关键技术决策

| 维度 | 选择 | 原因 |
| --- | --- | --- |
| 与 LayerFS 通信 | 外部 `layerfs` 二进制（`--json`）+ 监听 `~/.layerfs/home/trace/calls.jsonl` | 与 `dsh-layerfs` 一致，规避原生 `.node` N-API ABI 跨平台打包问题；UI 可随时切换自定义二进制路径 |
| 实时更新 | Handler `GET ../api/events` SSE（`stream: async function* ()`）+ 兜底轮询 | 遵守 Penguin AMSP 封闭协议约束（`PRFC-0018`），不污染 `/api/amsp/v1` |
| Caller 归因 | 看板只读/操作使用 `user_penguin_workbench`，会话任务传递 `penguin_<sessionId>` | 显式 `--caller` 覆盖宿主 `LAYERFS_CALLER`，在 Call Log 和 Commit 记录里清晰区分人和不同会话 |
| UI 技术栈 | Workbench TSX 页面 + `@prismshadow/penguin-ui` | 零构建、自动吃透 Penguin 四套主题（Frost / Console / Primer / Doodle）与 `--ui-*` token |
| 状态存储 | `host.getState()` / `host.setState()`（`state.json`） | 保存自定义 `layerfs` 路径、收藏项目与会话-分支映射，不修改 `~/.layerfs` 内部文件 |

---

## 3. 看板信息架构（对标 `dsh-layerfs` + Sandwave #421 + Connect #446）

采用 **顶栏健康带 + 三栏工作台**（窄屏自动折叠）：

1. **顶栏（Header & Health Strip）**
   - LayerFS 版本与连接状态 `Pill`（`ready` / `missing` / `error`）
   - Machine & Store 速览计数（`tabular-nums`）
   - 视图切换：`Workspace / Branches`（主工作台）、`Infrastructure`（Machines / Stores / Sandboxes）、`Call Log`（全局调用流）、`Runtime & Doctor`（路径配置与体检）
   - 实时 SSE 状态标记 + 手动刷新按钮

2. **左栏（Projects & Branches）**
   - 按 Store 分组展示所有 Project 卡片（如 `ph/penguin-harness`、`lfsdev/layerfs`、`uep/uep`）
   - 选中 Project 后列出其所有 Branch（标记 `main` 只读基线、各任务分支 HEAD 与 fork 点）
   - 快捷动作：`+ New Session`（直接拉起绑定该 Project/Branch 的 Agent 会话）、`Fork Branch`

3. **中栏（统一 Branch 时间线 / Commit 流 & Call Log）**
   - 避免原版 DSH 把 Work 和 History 割裂：同一视图展示当前分支的 Commit 时间线（hash、提交说明、`--caller` 归因、时间）以及关联的实时操作流
   - 支持按 `--caller`、操作类型（`file`/`branch`/`workspace`）、结果（`ok`/`refused`）过滤

4. **右栏（Inspector & Actions）**
   - 选中 Commit：查看变更文件列表 + 逐行 Unified Diff（`commit diff --with patch`）与 `.lww` 覆盖提示
   - 活跃 Workspace / Sandbox 面板：展示当前挂载的 Workspace、`branch_moved` 状态、脏文件数量与 Sandbox 活跃命令
   - 安全操作区：`Fork`、`Merge`、`Unmount --discard`（破坏性操作二次确认，永不自动加 `--force`）

---

## 4. 开发里程碑

### M0 — 插件骨架与基础通路（当前已完成）
- [x] 建立独立插件包目录 `use-layerfs/` 与 `package.json` / `tsconfig.json` / `src/index.ts`
- [x] 生成/验证 `ifaces.json`（`penguin plugin build .` 无警告）
- [x] 编写 Agent Skill `skills/layerfs/SKILL.md`
- [x] 实现 `layerfs-cli.ts`（二进制探测、安全 `execFile`、JSON 解析与错误码处理）
- [x] 实现 `workbenches/layerfs/index.ts` 基础路由（`/overview`, `/branches`, `/commits`, `/diff`, `/calls`, `/doctor`, `/runtime`, `/events` SSE, `/sessions`）
- [x] 实现首版 TSX 看板 `ui/app.tsx`（Machines / Stores / Projects / Branches / Commits / Call Log / Doctor / Runtime 设置 + 中英双语 + SSE 自动刷新）

### M1 — 只读观测全貌打磨（下一步优先）
- [ ] 在独立 Penguin 实例中完成首次真实联调，检查 `.harness/plugin.d.ts` 与 `.build/status.json` 零诊断
- [ ] 完善 Commit Diff 查看器：支持按文件折叠、新增/删除行高亮（仅使用 `--ui-tone-*` token）、`branch vs main` 对比
- [ ] 完善 Branch 文件树浏览（`layerfs file list` + `layerfs file read` 分页预览）
- [ ] 完善 Infrastructure 视图：`machine stats --with space`、`store get --with live,stats`、`sandbox get --with stats`（展示去重节省空间和正在执行的命令）
- [ ] 补齐 `calls.jsonl` SSE 增量推送与去重，替换全量刷新

### M2 — 交互操作与 Agent 会话深度联动
- [ ] 分支操作：Fork、Merge（含 `Conflict` 清晰展示与 `.lww` `overwritten` 提示）、安全 Unmount
- [ ] 项目导入：`Import Folder` 引导弹窗（先跑 `store doctor` / `project get` 检查）
- [ ] 会话联动：点击项目的 `+ New Session` 通过 `host.createSession()` + `host.run()` 启动带 Project/Branch 上下文的任务，接入 `../sdk/workbench.js` 的 `followSession` 实时展示运行进度与停止按钮
- [ ] URL 状态同步：完善 `penguin:location` 双向同步（刷新、前进/后退保持当前选中的 Project / Branch / Tab）

### M3 — 质量、主题与分发
- [ ] 在 Penguin 四套主题（Frost / Console / Primer / Doodle）× 明暗模式 × 窄屏（390px）实机检查
- [ ] 补充 `test/` 单元测试（`readLibraryPackage`、`validateSkillDir`、CLI 参数与错误码 `0/1/2/3/125/130` 覆盖）
- [ ] 支持 `penguin plugin install` / npm 发布与 `penguin-harness-plugins` 索引提交流程

### M4 — 未来演进（回主仓 PRFC，按需触发）
- [ ] 评估向 PenguinHarness Core 提交 PRFC：无挂载 `FsPort`、`session_create`/`session_close` 钩子、外部插件 `DockModule.panels` 桥接

---

## 5. 本地联调速查

```bash
# 1. 构建 ifaces.json
penguin plugin build .

# 2. 启动隔离的测试用 Penguin 服务（不会碰你平时的 ~/.penguin/data）
PENGUIN_HOME=./.data/penguin-plugin penguin server --port 7365

# 3. 首次登录初始化管理员账号
penguin auth login --server http://127.0.0.1:7365 --user-id admin

# 4. 链接插件并安装到默认 Agent
PENGUIN_HOME=./.data/penguin-plugin penguin plugin link .
PENGUIN_HOME=./.data/penguin-plugin penguin agent plugin add use-layerfs --agent-id default_agent

# 5. 检查服务端编译状态（.build/status.json 应显示 error: null）
cat ./.data/penguin-plugin/agents/default_agent/agent_state/workbenches/layerfs/.build/status.json
```
