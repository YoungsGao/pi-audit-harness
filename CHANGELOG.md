# Changelog

本项目的版本记录。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

- 产品由 pi-audit-harness 更名为 TraceQuire。

## [0.9.0] - 2026-12-01

### 新增

- **完整公开产品**：首次将桌面客户端、TypeScript 业务服务、Python 本地 MCP 后端、契约、验收样例与完整文档以可构建形态发布到主分支（此前主分支仅含部分阶段性代码与文档）。
- **文档站入口**：恢复并接入 GitHub Pages 站点入口（根 `index.html` 跳转、`docs/index.html` 首页、PRD、交互原型、技术方案 01—21）。
- **产品化配套**：重写 README（功能、架构、快速开始、质量基线、限制与安全说明），新增 CHANGELOG、CONTRIBUTING、SECURITY，归档过程笔记。
- **质量与安全**：`.gitignore` 增补本地助手配置目录并清理临时构建产物；敏感信息扫描确认发布内容不含密钥与凭据。

### 既有能力（截至 2026-11-17 的累计实现）

- 构建与模型配置：本地认证服务、Windows 凭据、显式模型选择、主动 ping 与发送授权（2026-10-21）。
- 审计主流程：源码输入与固定快照、有界候选链、受控 Agent 循环、证据工作台与报告（2026-10-27）。
- 配置增强与语义查询：手工调查、知识模板、CodeGraph 固定快照图、停止与可验证恢复（2026-10-30）。
- CodeGraph 补证、安全边界、QA 基线与输出可靠性：静态扫描 MCP、12 项安全边界、18 例验收、50 节点与一小时运行、真实模型纠错与重试（2026-11-10）。
- Python 本地 MCP 服务与客户端管理、证据缺口调查面板、三组对照评测、SQLite 33→21 表合并（2026-11-17）。

[Unreleased]: https://github.com/YoungsGao/pi-audit-harness/compare/main...HEAD
[0.9.0]: https://github.com/YoungsGao/pi-audit-harness/releases/tag/v0.9.0
