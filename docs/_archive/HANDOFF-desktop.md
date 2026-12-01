# UX 优化 Handoff（交接文档）

> 交接对象：接手本任务的工程师 / 复审者。
> 最后更新：2026-11-25。分支 `feat/m1-evidence-mcp`，全部改动在 `desktop/` 工作区，**尚未提交**。

---

## 1. 目标

把 `pi-audit-harness` 的 Electron 桌面端从「专业工具感很强、信息堆叠」改造成对**非专业人员也友好**的形态，具体三件事：

1. **对话式审计展示** —— 模型每一轮回复时，实时展示「思考（推理了几次）→ 工具调用（执行了什么）→ 结论」过程（参照 Claude Code / ChatGPT 的折叠式思考块）。
2. **会话按项目分类** —— 侧边栏能按项目展开历史审计任务，方便找回之前的审计。
3. **降噪与引导** —— 页面更清晰，减少技术术语堆砌，加入步骤引导。

---

## 2. 总体设计决策

| 决策 | 内容 |
|---|---|
| 数据来源 | 对话时间线只读**已落库的流事件**（`analysis_sessions` / `audit_events`），不新增后端口径。 |
| 安全边界（必须保留） | **绝不展示模型隐藏推理**（`reasoning_content`）。页面上只出现：公开进度备注（`{"progress":...}`）、决策 `summary`、`next`、工具回执。这条是既有安全约束，新 UI 仍遵守。 |
| 分组语义 | 一次「轮次」= 一次 `thoughts_execute(phase=before_tools)` 开始，到 `thoughts_execute(phase≠before_tools)`（continue/finish 决策）结束；期间的 `tool_call_info` 都归入同一轮。 |
| 视图持久化 | 新增 `audit.view.v1`（chat/workbench），沿用既有 `audit.detail.selection.v1`。 |
| 任务侧栏统计 | 后端 `runs` 接口扩展出 `paths` 计数，避免前端对每个任务发 N 次 `statistics`。 |

---

## 3. 改动明细

### 3.1 后端 / 共享契约

- `src/shared/scan-contracts.ts`
  - `ScanRun` 新增 `paths: ScanRunPathCounts`（`{ total, dangerous, pending, analyzing }`）。
- `src/shared/audit-validation.ts`
  - `runs` 分支：`exact(r.paths, ['total','dangerous','pending','analyzing'])` 且四项都是 `count`（非负整数）。**改这里会同时约束主进程 DTO 边界。**
- `src/service/storage/scan-repository.ts`
  - `runs()` 查询改为对 `call_paths` 做 `LEFT JOIN` 子查询（按 `run_id` 分组统计），填充 `paths`。
- `src/shared/conversation-view.ts`（新增，纯函数，可单测）
  - `buildConversation(frames)`：流事件 → 对话条目（`turn` / `notice`）。
  - `turnHeadline()`、`toolLabel()`、`endedText()`、`toolStateLabels`。
  - 工具状态推导：`errorCode`/`status=failed` → `failed`；`unavailable`；`partial`/`complete=false`；有 `durationMs` 或 output → `done`；否则 `running`。

### 3.2 渲染层

- `src/renderer/src/App.tsx`
  - 新增 `auditEntry`（`{projectId, runId?, startNew?, nonce}`）、`active`（`{projectId, runId}`）、`treeRevision` 三个状态。
  - `openAudit(entry)`：`nonce+1` 并 `setPageId('analysis')`（nonce 变化强制重挂载 `AuditPage`）。
  - 侧边栏结构：品牌区 → `新建审计` 按钮（`.sidebar-new`）→ `<nav>`（7 个按钮，**数量被多个测试断言，不能增删**）→ `<ProjectTree>` → 底部状态。
  - 导航点「审计分析」：非 analysis 页时走 `openAudit({projectId:''})`。

- `src/renderer/src/components/AuditPage.tsx`
  - Props 改为 `{ entryProject, entryRun, startNew, onProjects, onSelectionChange, onRunsChanged }`。
  - 视图用 `viewKey='audit.view.v1'` 持久化；`entryTask` ref 处理「从侧边栏点进某个任务」优先于 localStorage 记忆。
  - 对话视图三段：**工具栏**（项目/任务选择 + 视图切换 + 刷新）→ **四步进度条** → **开始卡 / 任务概览卡** → **路径卡片** → **对话时间线**（审查目标气泡 + 紧凑流面板 + 发送卡 + 操作按钮）。
  - 工作台视图结构保持不变（`RunReviewPanel`/`ManualRiskForm`/`RunControlPanel`/统计/列表+详情）。
  - `progressKey` 依赖 `stats`，变化时回调 `onRunsChanged()`，让侧边栏任务摘要跟上进度。

- `src/renderer/src/components/AnalysisStreamPanel.tsx`（仅改动 `compact` 分支）
  - 头部 + 尝试切换（`sessions>1` 时）→ 进度条（读取步骤数）→ 空态提示 → `ConversationActivity` → 结论卡片（`data-tone` + 通俗解释）→ 历史尝试提示。
  - 新增 `selectSession(id)`、`resultTone()`、`resultExplanation`。

- `src/renderer/src/components/ConversationActivity.tsx`（重写）
  - 用 `buildConversation` 分组；`TurnBlock` 用受控 `<details open>`（`live` 时展开，结束后自动收起，手动展开不被打断）。
  - `StepItem` 三类：note / tool / notice；底部「正在{工具名}…」的实时状态行（旋转指示器）。

- `src/renderer/src/components/ProjectTree.tsx`（新增）
  - 项目列表（懒加载展开项的 `runs`）、搜索、显示更多、每行「+」新建、运行中自动 4s 轮询。
  - 本地服务就绪后自动加载。刷新源码项目列表会同步刷新侧栏，轮询只关注展开的项目。

- `src/renderer/src/components/SourcesPage.tsx`
  - 项目列表卡片化，`打开源码项目 <span class="visually-hidden">{id}</span>` 保持既有测试的 `textContent` 精确匹配。

- `src/renderer/src/components/ConversationSendCard.tsx`
  - 标题/说明文案改为「发送给模型审查」。

- `src/renderer/src/assets/main.css`
  - 侧边栏浅色化 + 项目树样式；`--sidebar-width: 268px`；`h1` 24px；审计工具栏/步骤条/路径卡片/对话时间线/结论卡片/活动时间线等全套样式；`.visually-hidden`、`@keyframes pulse/spin`。
  - 移动端 `≤760px` 时侧边栏收缩为图标（隐藏 `.project-tree` 和文案）。

---

## 4. 必须保持的 UI 契约（测试依赖，改 UI 时勿破坏）

- 侧边栏 `nav button` 数量恒为 **7**，且 `textContent` 精确等于「模型配置 / 项目管理 / 审计分析 / 审计模板 / 审计报告 / 扩展服务 / 对照评测」。
- `新建审计` 按钮**不能**放进 `<nav>`（否则 `nav button` 计数变成 8）。
- 关键 `aria-label`：`审计项目`、`审计任务`、`路径分析模型`、`分析历史会话`、`人工复核备注`、`公开 GitHub URL`、`本地源码目录`、`源码项目名称`、`重复来源处理` 等。
- 关键 `data-testid`：`audit-message`、`audit-statistics`、`audit-read-error`、`analysis-stream-events`、`analysis-thinking/process/result`、`start-path-analysis`、`start-pending-analysis`、`detail-tab-*`、`run-control-panel`、`graph-source`、`path-node`、`path-defense`、`path-branch`、`path-inspector`、`human-review-message`、`save-human-review`、`confirm-source-disclosure`、`disclosure-authorized` 等。
- 结论在 `.conversation-progress` 卡里，`h2` 文案「审查进度」（分析中）/「本次审查结果」（结束）。

---

## 5. 测试与验证

### 5.1 命令

```bash
cd desktop
npm run typecheck            # node + web，需全绿
npm run lint                 # eslint，0 error（历史 CRLF 警告与本次无关）

# 单测（含新增 conversation-view.test.mjs）
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/conversation-view.test.mjs

# Electron UI 套件（先 build 各自 config，再跑 runner）
npx electron-vite build --config electron.scan-test.config.ts
node tests/run-scan-electron.mjs                                  # 完整流程
$env:PI_AUDIT_CONVERSATION_TEST='1'; node tests/run-scan-electron.mjs  # 对话视图分支
Remove-Item Env:\PI_AUDIT_CONVERSATION_TEST

npx electron-vite build --config electron.review-test.config.ts
node tests/run-review-electron.mjs
npx electron-vite build --config electron.source-test.config.ts
node tests/run-source-electron.mjs
```

其余套件同模式，config 名 → runner 名：
`run→run-run-electron`、`reliability→run-reliability-electron`、`security→run-security-electron`、`qa→run-qa-electron`、`mcp→run-mcp-electron`、`templates→run-templates-electron`、`mod01→run-mod01-electron`、`mod03→run-mod03-electron`、`db02→run-db02-electron`、`review→run-review-electron`。

### 5.2 当前结果

| 套件 | 结果 |
|---|---|
| typecheck / lint | ✅（0 error，仍有既有格式警告） |
| node 单测 | ✅ 244 通过、1 跳过、0 失败 |
| Electron `scan`（对话 + 完整） | ✅ |
| `run` / `reliability` / `security` / `qa` | ✅（已修视图断言） |
| `mcp` / `templates` / `mod01` / `mod03` / `db02` | ✅ |
| Electron `review` / `source` | ✅ |

本轮复跑了 typecheck、lint、Node 单测及 `scan`、`review`、`source`。其余 Electron 结果沿用上次记录。

### 5.3 为视图持久化而改的测试

应用现在会记住上次视图（`audit.view.v1`），而这些套件期望「点审计分析直接进工作台」。已在下列文件里、每次写 `audit.detail.selection.v1` 前加一行 `localStorage.setItem('audit.view.v1','workbench')`：

- `tests/run-electron-main.ts`（1 处）
- `tests/reliability-electron-main.ts`（1 处）
- `tests/security-electron-main.ts`（1 处）
- `tests/qa-electron-main.ts`（3 处）
- `tests/review-electron-main.ts`（1 处，在「审计分析」导航前）

`tests/scan-electron-main.ts` 还更新了对话断言：一个模型轮次 = 1 个 `.activity-tools` 组、3 个 `li.activity-tool`、摘要文案「推理了 4 次，执行了 3 次工具」。

对话套件还验证了服务就绪后侧栏自动加载、项目展开与收起、打开历史任务、按项目新建任务及七个主导航按钮。源码套件覆盖导入后进入审计、侧栏显示项目和从项目管理重新打开源码。

---

## 6. 复验记录

### 6.1 `review` Electron 套件

隐藏窗口曾间歇性丢失鼠标悬停和方向键事件。测试现通过 Chromium DevTools Protocol 设置悬停伪类、发送方向键，并验证按钮配色和路径图焦点。运行命令见 §5.1。

### 6.2 `rg`（ripgrep）

当前测试环境的 PATH 已包含 `rg` 15.2.0。已通过 `rules-query.test.mjs` 中需要实际执行 `rg` 的用例。

### 6.3 视觉验收

- 已查看审查中和审查结果截图。实时截图在滚动并等待重绘后采集，可看到公开进度、工具回执和运行中状态。
- 截图在 `.scan-test-data/<run>/conversation-live.png` 与 `.scan-test-data/<run>/conversation-result.png`。
- 分析期间把发送材料卡折叠为一行仍是可选打磨。

---

## 7. 提交前清单

- [x] `npm run typecheck` 通过，`npm run lint` 0 error
- [x] `scan` 对话模式与完整模式通过
- [x] `review` 悬停和方向键检查稳定通过，`source` 通过
- [x] 确认 `rg` 环境依赖及实际查询测试通过
- [x] 验证七个主导航入口、侧栏任务跳转、对话状态及工作台关键选择器

  

---

## 8. 新增 / 修改文件清单

**新增**
- `src/shared/conversation-view.ts`
- `src/renderer/src/audit-labels.ts`
- `src/renderer/src/components/ProjectTree.tsx`
- `tests/conversation-view.test.mjs`

**修改**
- `src/shared/scan-contracts.ts`、`src/shared/audit-validation.ts`、`src/service/storage/scan-repository.ts`
- `src/renderer/src/App.tsx`
- `src/renderer/src/components/AuditPage.tsx`、`AnalysisStreamPanel.tsx`、`ConversationActivity.tsx`、`ConversationSendCard.tsx`、`SourcesPage.tsx`
- `src/renderer/src/assets/main.css`
- `tests/scan-electron-main.ts`、`tests/run-electron-main.ts`、`tests/reliability-electron-main.ts`、`tests/security-electron-main.ts`、`tests/qa-electron-main.ts`、`tests/review-electron-main.ts`、`tests/source-electron-main.ts`
