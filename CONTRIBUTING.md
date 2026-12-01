# 贡献指南

感谢你关注 pi-audit-harness。本项目目前以单人维护为主，欢迎通过 Issue 反馈问题、通过 Pull Request 提交改进。

## 开发环境

- Windows 10 x64 或以上（当前唯一验证平台；macOS/Linux 脚本存在但未验证）
- Node.js 24（需要内置 `node:sqlite`）
- 可选：Python 3.11+（本地 MCP 服务开发）
- 可选：Semgrep 1.185.0（固定版本静态扫描，按技术文档显式配置路径）
- 无需 JDK

```powershell
cd desktop
npm ci
npm run dev
```

## 提交前检查

```powershell
cd desktop
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/*.test.mjs
npm run build            # 含 typecheck:node / typecheck:web
npm run lint -- --max-warnings=0
```

安全相关改动请额外运行 `npm run test:security`；端到端改动运行 `npm run test:qa04`（需公网，不消耗付费模型）。

## 代码约定

- TypeScript 严格模式，遵循现有模块边界：渲染进程不直接触碰 Node API，一律经 `src/preload` 暴露的固定 IPC。
- 审计相关判断必须落到固定快照与证据编号；无法核验的情况输出"未知"，不得默认判为"安全"。
- 前端沿用现有设计令牌与配色，不引入未经评审的 UI 框架。
- Python 部分遵循 `python/pyproject.toml` 中声明的运行时依赖与 `requirements-lock.txt`。

## 文档约定

- 技术方案位于 `docs/technical/`，连续编号；新增或修改 Markdown 后运行 `node docs/technical/assets/gen-index.mjs` 重新生成索引（`index.json` 与 `assets/fallback.js`），不要手改生成物。
- 需求变更同步更新 `docs/prd/`；未实现内容不得写入 README 的"已实现"部分。
- 能公开的流程、边界与限制尽量写进技术文档，而不是只写在提交信息里。

## 提交与分支

- 提交信息遵循 Conventional Commits：`feat:`、`fix:`、`docs:`、`test:`、`refactor:`、`chore:`。
- 功能开发使用特性分支，经 Pull Request 合入 `main`；PR 描述中包含改动范围、验证命令与结果。
- 可选启用仓库自带的 pre-push 钩子（推送 `main` 前校验文档索引一致）：

```powershell
git config core.hooksPath .githooks
```

## 不要提交

- 运行数据：`runs/`、`desktop/runtime/`、SQLite 数据库、报告输出
- 日志、构建产物、安装包、`node_modules/`、测试临时目录
- 真实 API Key、Token、个人凭据或包含个人信息的截图

## 安全漏洞

请勿在公开 Issue 中披露安全漏洞，参见 [SECURITY.md](SECURITY.md)。

## 许可证

向本项目提交贡献即表示你同意该贡献以 [MIT](LICENSE) 许可证发布。
