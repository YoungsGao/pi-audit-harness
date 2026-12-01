# 界面与交互优化 —— 任务进度

> 目标：让客户展示更清晰、操作更简单；实时展示模型每轮的思考与工具调用过程；会话按项目分类，方便查找历史审计任务。

## 一、已完成

### 1. 对话式审计视图（核心改动）
- 把「审计分析」页的**对话审计**视图改成聊天式时间线：
  - 顶部一条「审查目标」气泡，展示路径规则名 + 函数调用链摘要。
  - 下方是模型的实时审查过程，每一轮折叠为一行「**推理了 N 次，执行了 M 次工具**」，展开后逐条显示：模型进度说明、每次工具调用的名称/步骤/文件行号/状态（进行中/已完成/失败/暂不可用/材料不完整）、校验与纠错提示。
  - 分析中该轮自动展开并带脉冲指示；模型回答后自动收起，避免刷屏。
  - 底部是「模型摘要」和「下一步」。
- 结论以**颜色分级的卡片**展示（红=有风险 / 绿=已阻断 / 黄=证据不足 / 灰=失败），并附一句**通俗解释**（非专业人士也能看懂），可展开查看引用的源码。
- 数据全部来自已落库的流事件，**不展示模型隐藏推理**（沿用原有安全边界，`reasoning_content` 不会出现在页面上）。

### 2. 侧边栏「审计记录」按项目分类（会话管理）
- 侧边栏新增**项目树**：项目可展开/收起，项目下按时间列出每次审计任务。
- 每个任务显示：创建时间、路径数、风险数、待审查数，并用**状态圆点**（运行中脉冲 / 有风险 / 已完成 / 待审查 / 失败）一眼区分。
- 支持搜索项目、显示更多、以及每行「+」快速新建审计。
- 新增「**新建审计**」主按钮；点击树中任务可直达对应项目+任务。
- 侧边栏整体改为浅色、更紧凑，导航高度压缩，给任务树留出空间。
- 后端 `runs` 接口增加每条任务的路径统计（总数/风险/待办/分析中），用于树上的进度摘要。

### 3. 页面引导与降噪
- 审计页新增**四步进度条**：选择源码项目 → 扫描候选路径 → 确认材料并发送 → 查看审查结论。
- 「候选路径」从下拉框改为**卡片列表**，每条显示规则中文名 + 入口 + 状态，可一眼选出要审的路径。
- 任务概览改为**状态徽章**（候选路径 / 有风险 / 已阻断 / 待审查）。
- 顶部改为**工具栏**（项目/任务选择 + 对话审计·专业工作台切换 + 刷新），标题区更小，减少空间占用。
- 「项目管理」页项目列表改为卡片，把项目编号/指纹等纯技术信息收进「技术信息」折叠。
- 记录上次使用的视图（对话 / 专业工作台），下次进入沿用。
- 错误信息改为通俗语言（如「模型连续几轮没有拿到新证据，已自动结束」），技术编号附在括号内。

## 二、测试状态

| 套件 | 结果 | 说明 |
|---|---|---|
| `typecheck`（node + web） | ✅ | 无错误 |
| `eslint` | ✅ | 0 error（历史 CRLF 警告与本次无关） |
| node 单测 `--test` | ✅ 243/245 | 1 个失败是 `rules-query` 因本机未安装 `rg`；1 个 skip |
| Electron `scan`（对话模式） | ✅ | 覆盖实时对话视图 + Pi 真实工具循环 + 结果落库 |
| Electron `scan`（完整） | ✅ | 覆盖工作台/重载/报告全流程 |
| `run` / `reliability` / `security` / `qa` | ✅ | 已修复视图断言后通过 |
| `mcp` / `templates` / `mod01` / `mod03` / `db02` | ✅ | 通过 |
| Electron `review` | ⚠️ | 见下方「剩余任务」 |

已产出验收截图（`.scan-test-data/<run>/conversation-result.png`、`conversation-live.png`）。

## 三、剩余任务

1. **`review` Electron 套件排查**（唯一未通过）
   - 卡在**模型配置页**的鼠标 `:hover` 断言（`.model-editor-pane .button-primary:hover`），发生在进入审计页之前，与本次改动无直接关系；未纳入 `package.json` 脚本。已尝试 `show:false→true` 仍超时，疑似隐藏窗口/系统缩放下的鼠标事件问题，需单独确认该套件在本机是否本来就可运行。

2. **`rg`（ripgrep）未安装**
   - 导致 `rules-query.test.mjs` 里「literal rg query/read」用例失败。安装 ripgrep（如 `winget install BurntSushi.ripgrep.MSVC`）并加入 PATH 后可恢复。

3. **可选的视觉微调**
   - 「发送给模型审查」发送卡在分析进行中仍完整展开，占位较大；可考虑分析中折叠为一行（未做，因会触及现有测试选择器）。
   - 建议人工打开应用，对照 `conversation-result.png` 确认字号/间距符合预期。

4. **尚未提交**
   - 所有改动均在工作区，未 commit / 未开 PR。

## 四、改动文件清单

**新增**
- `src/shared/conversation-view.ts` —— 把流事件分组为「轮次」的纯函数
- `src/renderer/src/audit-labels.ts` —— 路径/任务的中文标签与状态
- `src/renderer/src/components/ProjectTree.tsx` —— 侧边栏项目树
- `tests/conversation-view.test.mjs` —— 对话分组的单元测试

**修改**
- `src/shared/scan-contracts.ts`、`src/shared/audit-validation.ts`、`src/service/storage/scan-repository.ts` —— 任务路径统计
- `src/renderer/src/App.tsx` —— 侧边栏重构、新建审计、项目树接入、视图记忆
- `src/renderer/src/components/AuditPage.tsx` —— 对话/工作台重构、步骤条、路径卡片、对话时间线
- `src/renderer/src/components/AnalysisStreamPanel.tsx` —— 紧凑对话分支、结论卡片、尝试切换
- `src/renderer/src/components/ConversationActivity.tsx` —— 按轮次分组展示
- `src/renderer/src/components/ConversationSendCard.tsx`、`SourcesPage.tsx` —— 文案与列表卡片化
- `src/renderer/src/assets/main.css` —— 侧边栏浅色化、审计页/对话/步骤条/路径卡片等样式
- `tests/scan-electron-main.ts` 等 5 个 Electron 测试 —— 视图记忆断言与分组断言更新
