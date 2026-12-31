# G0Dshell

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-4ec2b0.svg)](./LICENSE)
[![Platform: Windows x64](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-blue.svg)](https://github.com/1ceS1amese/G0Dshell/releases)
[![Tauri 2 + Rust](https://img.shields.io/badge/Stack-Tauri%202%20%7C%20Rust%20%7C%20React%2019-orange.svg)](#技术架构)

**G0Dshell** 是一款面向 Windows 10/11 的轻量级、无 Agent（Agentless）多服务器 SSH 终端与日常运维桌面工作台。  
无需在远端服务器安装任何守护进程，仅凭单条复用 SSH 连接即可同时承载多窗格终端、实时遥测监控、六合一主机工作台、SFTP 文件管理与端口转发。

---

## 核心特性

### 1. 极简高可读中文仪表盘（L1）
- **单连接多路复用**：每台主机维护单条 `russh` SSH 传输连接，内部复用 PTY、SFTP、实时监控与端口转发通道，极大降低连接开销。
- **双视图切换**：支持「宽松大字卡片视图」（1 分钟负载/CPU、内存占比进度条与用量、中文运行时间、离线硬件快照与到期倒计时）与「高密度列表视图」。
- **零打扰按需采样**：窗口最小化、托盘隐藏或切换标签页时自动暂停后台轮询与日志流，静默零占用。
- **快捷入口**：一键导入 `~/.ssh/config`、批量 TCP 延迟探测、全局 `Ctrl+K` 命令面板。

### 2. 六合一主机工作台（L2，按需采集）
点击任意主机即可进入独立工作台，仅对当前激活标签页执行按需采样：
- **实时监控**：60 采样点实时曲线（CPU / 内存 / 磁盘 I/O / 网络吞吐）与多分区磁盘挂载。
- **进程管理**：按 CPU/内存排序与筛选，支持发送 `SIGTERM` / `SIGKILL` 信号。
- **系统服务**：`systemd` 服务状态查看、启停重启，以及实时 `journalctl -f` 日志流。
- **容器管理**：自动兼容 Docker / Podman，支持容器启停、重启与实时日志流。
- **网络与转发**：远端 `ss` 监听端口视图 + 本地 SSH 端口转发预设管理。
- **运行环境**：一键探测远端常见运行时、Web 服务与数据库环境（可选 `sudo -n` 免密提权）。

### 3. 高清多窗格终端与 SFTP
- **清晰锐利终端渲染**：基于 `xterm.js`，内置 Windows 等宽 + 中文回退字体栈，支持 `清晰(DOM)`（原生 ClearType）与 `加速(WebGL)` 一键切换，支持底栏及 `Ctrl+=` / `Ctrl+-` / `Ctrl+0` 实时缩放字号。
- **多窗格分屏**：单标签页支持最多 4 窗格任意水平/垂直分屏、可拖拽分割比例、重启自动恢复工作区布局。
- **双模式侧边抽屉**：终端右侧可随时呼出「快捷命令片段」或「快速 SFTP 文件抽屉」。
- **完整 SFTP 与在线编辑器**：大文件流式上传/下载，内置 ≤ 2 MiB 文本配置文件在线编辑（自动保留 `LF/CRLF` 换行符与 POSIX 权限）。
- **JumpHost 多跳穿透**：基于 `direct-tcpip` 链式隧道直连内网主机（含环路检测与最多 4 跳保护）。

### 4. 安全存储、便携部署与主题扩展
- **凭证零明文**：本地凭据通过 Windows DPAPI 绑定当前系统账户加密存储；支持 Argon2id + AES-256-GCM 加密备份包跨机迁移。
- **TOFU 主机密钥校验**：严格遵循 `known_hosts` 首次信任与密钥变更强拦截，防范中间人攻击。
- **绿色便携模式**：解压即用，在程序同目录保留 `portable.flag` 即可将数据库与外部主题保存在本地 `data/` 目录；支持关闭最小化到系统托盘与开机自启。
- **单内置主题 + 开放扩展接口**：内置「深空曜石」默认主题，并开放标准 JSON/CSS Token 扩展机制（放置于 `%APPDATA%\G0Dshell\themes\*.json` 或便携模式 `data\themes\*.json`，支持热加载与缺失字段自动兜底）。

---

## 快速安装（Windows x64）

1. 前往 [GitHub Releases](https://github.com/1ceS1amese/G0Dshell/releases) 下载最新的 `G0Dshell-portable-win64.zip`。
2. 核验 `SHA256SUMS.txt`（可选），解压到任意可写目录。
3. 双击运行 `g0dshell.exe`（需系统具备 Windows WebView2 Runtime，Windows 11 默认内置）。

> **便携模式提示**：保留与 `g0dshell.exe` 同目录的 `portable.flag` 文件，所有配置、SQLite 数据库与自定义主题将保存在同目录 `data/` 下。关闭主窗口默认最小化到系统托盘，移动文件夹前请先在托盘右键选择「退出」。

---

## 主题扩展说明

在设置面板点击「打开主题目录」，新建任意 `*.json` 文件即可自定义界面、图表与终端配色（所有字段除 `id` 外均可选，缺失项自动继承默认主题）：

```json
{
  "id": "my-custom-theme",
  "name": "我的自定义主题",
  "author": "YourName",
  "version": "1.0.0",
  "colorScheme": "dark",
  "ui": {
    "canvas": "#111315",
    "surface": "#181b1e",
    "elevated": "#21262b",
    "borderSubtle": "#2a3037",
    "textPrimary": "#edf1f5",
    "textMuted": "#8d98a5",
    "accentInfo": "#4ec2b0"
  }
}
```

---

## 技术架构

项目采用 Cargo Workspace 将纯 Rust 核心与 Tauri 桌面壳解耦，方便复用与独立测试：

```text
G0Dshell/
├── crates/g0dshell-core/   # 纯 Rust 核心（零 Tauri 依赖）：SSH 多路复用池、SFTP、JumpHost、遥测采集、SQLite + DPAPI、加密备份
├── src-tauri/              # 轻量 Tauri 2 桌面壳：IPC 命令桥接、系统托盘、开机自启、主题目录管理
├── src/                    # React 19 + TypeScript + Tailwind CSS v4 + Zustand + xterm.js 前端
├── scripts/                # Windows Release 编译与绿色便携包打包脚本
└── docs/                   # 架构规划与各阶段 IPC 契约文档
```

---

## 从源码构建

### 环境要求
- Windows 10 / 11 (x64)
- [Rust](https://rustup.rs/)（支持 Edition 2024）
- [Node.js](https://nodejs.org/) 20+ 与 npm
- Microsoft C++ Build Tools & WebView2 Runtime

### 开发与测试
```powershell
# 安装前端依赖
npm install

# 前端类型检查与构建
npx tsc --noEmit
npm run build

# 运行纯前端开发预览（含浏览器内置模拟数据）
npm run dev

# 运行 Rust 单元测试与回环 SSH 集成测试
cargo test --workspace

# 编译 Release 并打包 Windows x64 绿色便携版（输出至 dist-release/G0Dshell-portable-win64.zip）
.\scripts\package-portable.ps1 -Build
```

---

## 开源致谢

- [ServerBox (`sbm_parser`)](https://github.com/lollipopkit/ServerBox) — 远端系统遥测解析核心（AGPL-3.0）
- [russh](https://github.com/Eugeny/russh) & `russh-sftp` — 纯 Rust 异步 SSH / SFTP 协议实现
- [Tauri 2](https://v2.tauri.app/) — 轻量跨平台桌面应用框架
- [xterm.js](https://xtermjs.org/) — 终端模拟渲染引擎

---

## 开源协议

本项目基于 **GNU Affero General Public License v3.0 (AGPL-3.0)** 协议开源，完整条款请参阅 [LICENSE](./LICENSE)。
