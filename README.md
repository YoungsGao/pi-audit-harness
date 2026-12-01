# pi-audit-harness · Java/Spring 源码审计工作台

面向负责 Java/Spring 代码审查的安全工程师。一次版本评审中，你可以固定待审源码，打开一条候选路径，逐行核对输入、传播与防护逻辑，再把人工判断和引用的源码一起交给开发团队。

**交付物是一份可回查的审计报告。** 即使开发分支随后变化，复核人员仍能查看当次快照的文件、行号和证据。材料不足的路径保留为“未知”，方便下一位读者判断还缺什么。

> A local audit workbench for Java/Spring source code. Bounded candidate call chains are investigated by a controlled agent loop; every conclusion must be grounded in a pinned source snapshot and independently reviewed by a human. Chinese-first documentation; the desktop client targets Windows x64.

![审计分析](docs/technical/assets/ui11-analysis-desktop.png)

## 首版怎么用

| 谁在使用 | 在工作台完成什么 | 得到什么 |
| --- | --- | --- |
| 审计人员 | 导入已获授权的项目，固定版本，选择待查路径，确认可发送给模型的源码范围 | 一次范围明确、可以停止和恢复的审查任务 |
| 复核人员 | 从路径图打开原文，检查机器引用的证据，写下复核意见 | 独立保存的人工判断、备注与待补证项 |
| 开发负责人 | 阅读审计人员交付的 HTML，或将 JSON 用于后续处理 | 同一快照和筛选条件下的风险明细、证据与复核状态 |

首版面向 Windows x64 单人桌面场景，目前可从源码运行。产品的公开试用范围、逐项验收办法与安装包发布条件见 [Windows 试用版上线需求](docs/prd/windows-preview.md)。

## 功能概览

| 模块 | 能力 |
| --- | --- |
| 构建与配置 | 本地服务、Windows 凭据存储、显式模型选择、主动连通性 ping、发送授权 |
| 源码与扫描 | 本地 Java 目录 / 公开 GitHub 仓库、固定 Java 快照、SQL/命令/路径遍历内置规则、有界候选路径 |
| 审计知识 | 模板编辑、Markdown / Skill 文档导入、版本固定、项目要求进入 Agent 上下文 |
| 代码查询 | CodeGraph 固定快照图、认证 HTTP/CLI、候选精度分层、basic 降级，无需 JDK |
| Agent 分析 | SQLite 原子队列、真实工具循环、证据缺口调查、预算与无进展停止、结构校验、错误收敛 |
| 对照评测 | 9 类固定 Java 场景，比较只读步骤 / CodeGraph / 静态扫描，记录用量、失败与历史 |
| 结果复核 | 交互调用图与源码定位、传播/防护/过程四标签、独立人工复核、历史尝试、断线补发 |
| 报告导出 | 同快照预览与筛选、HTML/JSON、机器与人工独立统计、摘要验证、原生另存 |
| 执行恢复 | 停止屏障、Pi 会话与取证进度恢复、累计预算、幂等提交、可验证恢复清单 |
| 安全边界 | 运行资源隔离、受控只读工具、密钥回显拒绝、固定 IPC 与 HTML 转义 |

## 架构

```
┌────────────────────────────── Electron ──────────────────────────────┐
│  Renderer (React 19 + TypeScript)                                    │
│  ├─ 项目管理 / 模型配置 / 审计分析 / 审计报告 / 模板 / 扩展服务         │
│  │      fixed IPC · contextIsolation · 文本转义                        │
│  └───────────────────────────────────────────────────────────────  │
│  Main (Electron)                                                     │
│  ├─ window-security · report-export · 客户端代理模块                   │
│  └───────────────────────────────────────────────────────────────  │
│  Service (utilityProcess · TypeScript)                               │
│  ├─ 源码登记与预处理 · 候选调用链 · SQLite (schema v15, 21 表)          │
│  ├─ 受控 Agent 循环 (Pi SDK 1.2.0) · 预算/停止/恢复 · SSE              │
│  ├─ CodeGraph 固定快照查询 · 内置静态扫描                              │
│  └─ 报告生成 · 评测中心 · 扩展服务管理                                 │
└──────────────────────────────────────────────────────────────────────┘
        │ stdio / HTTP (MCP)
        ▼
┌────────────────────────────┐   ┌─────────────────────────────────────┐
│ python/src/pi_audit        │   │ 外部供应商模型接口                   │
│ 本地 MCP 服务 (FastMCP)     │   │ OpenAI Chat Completions 兼容协议     │
│ 补证查询 · Semgrep 封装     │   │ (Responses-only 不支持)             │
└────────────────────────────┘   └─────────────────────────────────────┘
```

更多设计细节见[技术文档 01·项目架构与运行](docs/technical/01.项目架构与运行.md)。

## 快速开始

**环境要求**：Windows 10 x64 及以上；Node.js 24（需要内置 `node:sqlite`）；可选 Python 3.11+（本地 MCP 服务）；可选 Semgrep 1.185.0（固定版本静态扫描，需显式配置路径）。无需 JDK。

```powershell
git clone https://github.com/YoungsGao/pi-audit-harness.git
cd pi-audit-harness/desktop
npm ci
npm run dev
```

推荐使用流程：

1. **项目管理**：检测 Git/rg，登记本地 Java 目录或下载公开 GitHub 仓库。
2. **预处理**：选择模板版本，固定 Java 快照并生成有界候选调用链；可按需补充手工风险点。
3. **模型配置**：填写 OpenAI 兼容接口的 Base URL、模型 ID 与 Key（存入系统凭据库），点击测试后才发送 ping。
4. **明确开始**：确认目标服务、模型与源码发送范围后，主动启动路径分析。
5. **复核**：点选调用图查看固定快照源码与四标签证据，独立填写人工复核状态与备注。
6. **报告**：按机器结论 / 调查状态 / 人工状态筛选预览，生成 HTML/JSON 并原生另存。

构建与安装包：`npm run build`、`npm run build:unpack`、`npm run build:win`（未签名 NSIS，步骤见[技术 15](docs/technical/15.质量验收性能基线与交付.md)）。

## 质量基线

2026-12-01 在 Windows 上运行 245 项 Node 回归，244 项通过，0 项失败，1 项真实 Semgrep 集成测试跳过。桌面生产构建与类型检查通过。Lint 报告 2,548 条既有换行符警告，仍需处理才能满足公开试用版的零警告门槛。

既有 QA 记录覆盖 18 个固定样例、一小时后端运行、停止恢复和 Windows 安装验收。证据调查面板与工具配置对照评测见[技术 21](docs/technical/21.证据调查面板对照评测与Java检测增强.md)。

```powershell
cd desktop
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/*.test.mjs   # 单元/集成回归
npm run build && npm run lint -- --max-warnings=0                            # 类型检查 + 构建 + Lint
npm run test:security                                                        # 安全边界专项
npm run test:qa04                                                            # 端到端（需公网，无需付费模型）
```

## 文档

| 入口 | 内容 |
| --- | --- |
| [文档站](https://youngsgao.github.io/pi-audit-harness/) | 项目入口（GitHub Pages，随 main 发布） |
| [产品需求（PRD）](docs/prd/Agent源码审计客户端-PRD.md) | 需求范围、依赖与验收条目 |
| [交互原型](docs/prototype/index.html) | 浏览器直接打开的离线交互原型，含未实现内容 |
| [技术方案](docs/technical/README.md) | 01—21 连续编号：架构、输入、数据、Agent、界面、报告、图资源、安全、交付、评测 |
| [数据库设计汇报](docs/technical/18.数据库表设计与ER图汇报.md) | 21 表 244 字段与实际外键 ER 图 |

## 目录结构

```
├─ desktop/      正式桌面客户端与 TypeScript 业务服务（Electron / React / Pi SDK）
├─ python/       正式本地 MCP 后端（FastMCP：补证查询与静态扫描封装）
├─ docs/         PRD、交互原型、技术方案 01—21 与离线文档站
├─ contracts/    跨进程工具结果 JSON Schema
├─ fixtures/     独立编写的 Java 验收样例与固定测试源
└─ agent/        早期原型保留（非正式运行路径）
```

## 安全与隐私

- API Key 存 Windows Credential Manager，不写入仓库、数据库或日志；界面拒绝回显密钥。
- 运行 SQLite、生成报告、测试产物与个人资料均在 `.gitignore` 范围内，不进入版本库。
- 发送给模型的源码范围在分析前显式确认；登记、编辑、查询、报告等操作只读本地，不调用模型。
- 这是应用层访问限制，不是操作系统级沙箱。边界细节与已知限制见[技术 14·安全边界](docs/technical/14.安全边界与不可信输入防护.md)，安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

## 状态与限制

- 当前验证平台为 Windows 10/11 x64；macOS/Linux 构建脚本存在但**未经验证**。
- 模型接口支持 OpenAI Chat Completions 兼容协议，Responses-only 服务不支持；ping 成功不保证供应商能稳定完成工具循环。
- Windows 安装包尚未作为 GitHub Release 发布，需本地构建（未签名）。
- 跨语言传播分析、完整依赖解析等不在当前范围，见[技术 07·实现进度与验收](docs/technical/07.实现进度与验收.md)。

## 参与贡献

欢迎提交 Issue 与 Pull Request，请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。提交信息使用 Conventional Commits，推送前运行回归与 Lint。

## 许可证

项目代码以 [MIT](LICENSE) 许可发布。第三方依赖许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 `desktop/resources/compliance/` 中由脚本生成的可复现清单。

版本变更记录见 [CHANGELOG.md](CHANGELOG.md)。
