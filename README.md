# pi-audit-harness

本地 Agent 源码审计客户端：面向 Java/Spring 源码，用受控 Agent 循环沿**有界候选调用链**做取证分析，产出可复核、可恢复、可导出的审计报告。

审计结论不来自模型"说了算"：每条判断都必须落到固定源码快照上，机器结论、人工复核与过程记录三者独立保存。

> A local audit workbench for Java/Spring source code. Bounded candidate call chains are investigated by a controlled agent loop; every conclusion must be grounded in a pinned source snapshot and independently reviewed by a human. Chinese-first documentation; the desktop client targets Windows x64.

![审计分析](docs/technical/assets/ui11-analysis-desktop.png)

<p align="center">
  <a href="https://youngsgao.github.io/pi-audit-harness/">在线文档站</a> ·
  <a href="docs/technical/README.md">技术方案（01—21）</a> ·
  <a href="docs/prd/Agent源码审计客户端-PRD.md">产品需求</a> ·
  <a href="docs/prototype/index.html">交互原型</a>
</p>

## 为什么需要它

通用代码助手能读代码，但在安全审计场景里有三个绕不开的问题：结论无法溯源、过程不可中断恢复、机器判断与人工判断混在一起。pi-audit-harness 针对这三点设计：

- **结论可复核**：风险路径必须绑定固定快照中的源码位置和证据编号，无法核验的结论标记为"未知"而不是"安全"。
- **过程可恢复**：分析任务支持主动停止；重启后校验会话、证据、配置与预算后原样续跑，已提交结果不重复调查。
- **判断可分离**：机器结论、人工复核状态和阶段过程各自独立存储，导出报告时分别统计，互不覆盖。
- **发送有边界**：源码、模型和发送范围在分析前显式确认并固定快照；登记、编辑、查询、报告等本地操作不调用模型。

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

当前 Node 回归 **240 项通过、0 失败、0 跳过**（2026-11-09 基线）。QA 覆盖 18 例工程回归、真实证据卡分类、一小时后端运行、50 节点与停止恢复、Windows 安装验收；11-10 完成真实完整模型循环与输出可靠性修正，11-15 完成证据调查�