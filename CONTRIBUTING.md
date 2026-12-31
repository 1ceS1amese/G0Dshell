# 贡献指南 (Contributing)

感谢您关注并愿意参与 **G0Dshell** 的开发！

## 代码结构

- `crates/g0dshell-core/`：纯 Rust 核心库（保持零 `tauri` 依赖），负责 SSH 连接池、SFTP、JumpHost、遥测采集、SQLite 持久化与加密备份。
- `src-tauri/`：Tauri 2 桌面胶水层，负责注册 IPC 命令、系统托盘、开机自启与主题目录访问。
- `src/`：React 19 + TypeScript + Tailwind CSS v4 + Zustand + xterm.js 前端界面。
- `docs/`：设计规划与跨端 IPC 契约文档。

## 本地验证清单

提交 Pull Request 前请确保以下检查全部通过：

```powershell
# 1. 前端类型检查与构建
npx tsc --noEmit
npm run build

# 2. Rust 格式、静态检查与测试
cargo fmt --all -- --check
cargo check --workspace --all-targets
cargo test --workspace
```

## 协议声明

向本仓库提交的任何代码贡献均视为同意按本项目采用的 **GNU AGPL-3.0** 协议（见 [LICENSE](./LICENSE)）进行分发与授权。
