# 更新日志 (Changelog)

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 规范。

## [0.1.0] - 2026-12-31

### 新增
- **核心架构**：基于 Cargo Workspace 拆分纯 Rust 核心 `g0dshell-core` 与轻量 Tauri 2 桌面壳，复用 ServerBox `sbm_parser` 遥测解析核心。
- **L1 仪表盘与多路复用 SSH**：单连接多路复用池（`russh`）、TOFU 主机密钥校验、`~/.ssh/config` 一键导入、TCP 延迟探测、离线配置快照与到期提醒。
- **L2 六合一主机工作台**：按需采样的实时监控曲线、进程管理、systemd 服务与实时 `journalctl -f` 日志流、Docker/Podman 容器管理与日志流、网络监听与本地 SSH 端口转发、运行环境探测。
- **SFTP 与安全迁移**：流式大文件上传下载、≤ 2 MiB 配置文件在线编辑（保留换行符与 POSIX 权限）、JumpHost 多跳穿透、Windows DPAPI 本地加密与 Argon2id + AES-256-GCM 加密备份导出/导入。
- **分屏终端与效率工具**：最多 4 窗格任意方向分屏与工作区布局持久化恢复、快捷命令抽屉、快速 SFTP 抽屉、`Ctrl+K` 全局命令面板、系统托盘与开机自启、Windows 绿色便携包。
- **深空曜石中文界面与清晰终端**：全中文化低密度高可读 UI、开放 JSON 主题扩展接口、解决 Canvas/WebGL 字体回退模糊问题并提供 `清晰(DOM)` / `加速(WebGL)` 与实时字号调节。
