# G0Dshell — Windows 轻量无 Agent 多服务器运维工作台开发计划

> **项目定位**：面向 **Windows 10/11 桌面端、纯个人自用** 的轻量级多服务器 SSH 与日常运维工作台。  
> **核心理念**：100% 标准 SSH 零侵入（无需目标机安装 Agent）、视觉克制、高信息密度、本地优先与凭据加密、**单默认主题（Tokyo Night）+ 开放主题扩展接口**、**可复用 Rust Core 架构（复用 ServerBox `sbm_parser` + 独立解耦 Core Crate）**。

---

## 1. 已敲定的技术基线与架构选型

| 维度 | 最终选型 | 说明 |
| :--- | :--- | :--- |
| **项目路径与名称** | `D:\code\workspace\bash\G0Dshell`（**G0Dshell**） | 独立项目目录，采用 Cargo Workspace（`crates/g0dshell-core` + `src-tauri`）与前端同仓 |
| **桌面容器** | **Tauri 2**（Windows Evergreen WebView2） | 原生系统托盘、极小安装包、无 Electron 冗余运行时；仅作为薄壳承载 UI 与系统生命周期 |
| **可复用后端核心** | **独立 `g0dshell-core` Crate + 复用 ServerBox Rust Core（`sbm_parser`）** | 采集与跨发行版解析层直接复用 `lollipopkit/ServerBox` 的 `crates/sbm_parser`（经 Trait 适配隔离）；SSH/SFTP 复用纯 Rust `tokio` + `russh` + `russh-sftp`（或 `remotefs-ssh`）+ `ssh2-config`；本地存储复用 `rusqlite`（bundled）+ Windows DPAPI / `aes-gcm` + `argon2` |
| **前端框架（默认）** | **React 19 + TypeScript + Vite + Tailwind CSS + Zustand** | Zustand 按 `hostId` 细粒度订阅高频指标，避免整树重渲染 |
| **终端与图表** | **`xterm.js`（动态 WebGL）** + 轻量 Canvas/SVG 折线图 | 支持 OSC 52 剪贴板，与主题扩展接口联动 |
| **主题策略** | **单默认主题（Tokyo Night）+ 开放主题扩展接口** | 仅内置 1 套高克制暗色默认主题，不内置双主题切换包袱；通过标准 JSON/CSS Token 契约开放外部主题扩展 |
| **浏览器 / CSS 策略** | Tauri 2 Windows WebView2（Evergreen Chromium） | 直接使用现代 CSS（`color-scheme`、`scrollbar-color`/`scrollbar-width`、`tabular-nums`、`:focus-visible`、`@layer`），无需旧浏览器 polyfill |
| **性能与内存口径** | Rust 主进程 `< 30 MB`；含 WebView2 整体常驻 `< 180 MB`；单次指标采样 `< 1.5 KB`；冷启动 `< 1.5s` | 区分 Rust 核心与 WebView2 多进程口径，避免虚标 |

---

## 2. 视觉规范、主题扩展接口与三层信息架构

### 2.1 单默认主题 + 开放扩展接口（`src/theme/`）
- **内置默认主题**：仅内置 **`tokyo-night`**（深蓝夜色、低蓝光高对比克制层次），保持体积精简、零冗余双套维护成本。
- **开放主题扩展接口（Theme Extension API）**：
  - 所有组件严禁写死色值，全部消费语义 CSS Variables（`tokens.css`）；
  - 定义统一的 `ThemeDefinition` 契约（TypeScript Schema + JSON Manifest），一份主题定义同时描述：
    1. **元信息**：`id`、`name`、`author`、`version`、`colorScheme`（`dark` / `light`）；
    2. **UI 语义 Token**：`canvas` / `surface` / `elevated` / `borderSubtle` / `textPrimary` / `textMuted` / `accentOk` / `accentInfo` / `accentWarn` / `accentDanger`；
    3. **图表色板**：CPU / 内存 / 磁盘 / 上下行网络等语义曲线色；
    4. **终端配色**：完整的 `xterm.js` `ITheme` 映射。
  - 提供 `ThemeRegistry`（`registerTheme` / `applyTheme` / `listThemes` / `loadExternalThemes`），支持运行时自动扫描本地扩展目录（如 `%APPDATA%\G0Dshell\themes\*.json`）或导入外部主题包，一键热应用到外壳、图表与 `xterm.js`（缺省字段自动回退到默认 Tokyo Night Token，防止残缺主题破坏可用性）。
- **设计纪律**：
  - 数值指标统一 `font-variant-numeric: tabular-nums`，定时刷新绝不左右抖动；
  - 禁止霓虹大阴影、花哨渐变和无意义动效；通过 **1px 低对比描边 + 表面层级（canvas / surface / elevated）+ 状态色点** 表达层次。

### 2.2 三层页面结构

```mermaid
flowchart LR
    TopBar["顶部统一标签栏: 固定仪表盘 + 混排主机/终端/SFTP Tab + Ctrl+K / 设置与扩展主题"]
    TopBar --> L1["L1 全局仪表盘"]
    TopBar --> L2["L2 单机运维工作台"]
    TopBar --> L3["L3 终端与 SFTP 会话"]

    L1 --> V1["宽卡视图: 4项实时条 + Load/Uptime + 到期胶囊 + 离线快照"]
    L1 --> V2["高密列表视图: 一屏监控 15+ 台主机"]

    L2 --> Left["左固定规格栏 (260px 可折叠): OS/内核/多挂载磁盘/复用通道数/快捷操作"]
    L2 --> Right["右按需 Tab: 活动曲线 | 进程 | systemd服务 | 容器 | 网络端口 | Web与DB"]

    L3 --> Term["xterm.js 终端 (按可见性挂载 WebGL) + 左右/上下分屏"]
    L3 --> Drawer["右侧可折叠抽屉: 命令片段库 + 快捷 SFTP 树与远程安全直编"]
```

1. **L1 全局仪表盘**
   - **顶部汇总条（1 行）**：在线/总数、集群总核数与总内存、临期提醒数、分组筛选胶囊、搜索框、**宽卡 / 列表切换**。
   - **宽卡视图（默认）**：状态点 + 名称 + OS 标 + **到期倒计时胶囊**（≤30 天琥珀预警）；CPU% / 内存 / 根磁盘% / 实时上下行网速 + Load/Uptime；离线态柔和灰显**本地缓存规格快照 + TCP 探活延迟**（跳板机目标自动跳过直连探活并标注“经跳板机”）；底部显示 IP:端口与快捷操作（终端 / SFTP / 详情 / 重连）。
   - **高密列表视图**：主机超过 8 台时一键切换，单屏总览全部机器指标与延迟。
2. **L2 单机运维工作台**
   - **左侧固定概览栏（260px，可折叠）**：OS/内核、CPU 型号与核数、内存/Swap 条、多挂载点磁盘条、IP、SSH 复用通道计数、快捷操作。
   - **右侧按需采样 Tab**（仅当前激活 Tab 采样，切走立刻停采）：`活动`（CPU/内存/磁盘 IO/网络曲线）、`进程`（排序/筛选/二次确认终止）、`服务`（systemd 状态/启停/`journalctl -f` 实时日志）、`容器`（Docker/Podman 状态/日志/启停）、`网络`（`ss -tulpn` 监听与连接）、`环境`（Nginx/Caddy/MySQL/PostgreSQL/Redis 探测）。非 root 账号自动优雅降级提示，可选 `sudo -n` 模式。
3. **L3 终端与 SFTP 工作台**
   - 统一浏览器式标签栏（拖拽排序 + 左右/上下分屏）；
   - 右侧可折叠抽屉：**Snippets 命令片段** + **快捷 SFTP 文件树**（上传/下载/拖拽/远程小文件直编）；
   - 底部精简状态条：主机名、OS/内核、RTT 延迟、复用连接通道数。

---

## 3. 可复用后端核心与安全架构

```mermaid
flowchart TD
    UI["Frontend UI (React 19 + Zustand + xterm.js + ThemeRegistry)"]
    Shell["Tauri 2 Thin Shell (src-tauri: Commands / Binary Channel / Tray / Window Events)"]
    UI <--> Shell

    subgraph CoreCrate["Reusable Rust Core (crates/g0dshell-core — 零 Tauri 依赖)"]
        Pool["SSH Mux Pool (russh 通用流抽象 + 通道限流 + TOFU + 保活重连)"]
        Sched["Visibility-Aware Scheduler (视野感知 + 生命周期挂起)"]
        Adapter["Telemetry Adapter Trait (默认适配 ServerBox sbm_parser，可插拔替换)"]
        SBM["ServerBox Rust Core (sbm_parser crate: 跨发行版脚本与强类型解析)"]
        SFTP["SFTP Service (russh-sftp / remotefs-ssh + 安全直编保留 LF/权限)"]
        Vault["Local SQLite + DPAPI 主密钥 + 加密导入导出"]
    end

    Shell <--> CoreCrate
    Sched --> Pool
    Pool --> Adapter
    Adapter --> SBM
    Adapter --> Vault
    Pool <-->|"1 条底层 SSH 连接复用多通道"| VPS["目标 Linux 服务器 (零 Agent)"]
```

### 3.1 可复用后端核心策略

1. **Workspace 级解耦（`crates/g0dshell-core`）**
   - 将全部业务逻辑下沉至独立的纯 Rust 库 `crates/g0dshell-core`，**零 `tauri` 依赖**，只暴露清晰异步 API 与事件回调/通道。
   - 优势：支持独立 `cargo test` 极速验证；未来如需衍生 CLI 工具、TUI、Headless 守护进程或 MCP Server，可直接复用同一核心库。
   - `src-tauri` 仅保留极薄的适配层：Tauri Command 路由、`Channel` 二进制流桥接、系统托盘与窗口焦点/最小化监听。
2. **复用 ServerBox Rust Core（`sbm_parser`）+ Trait 隔离**
   - **主选方案**：通过锁定具体 commit 的 Cargo Git 依赖（或 Git Submodule）直接引入 `lollipopkit/ServerBox` 的 `crates/sbm_parser` 作为采集脚本生成与输出解析内核，直接继承其经过大量发行版（Debian/Ubuntu/RHEL/Alpine BusyBox 等）打磨的 CPU、内存、Swap、磁盘、网卡、温度、进程、Docker 与 systemd 解析能力，避免从零重复造轮子。
   - **无侵入适配约束**：在 `g0dshell-core` 内定义 `TelemetryCollector` Trait 封装 `sbm_parser`——默认采用**纯内存 `sh -c '...'` 执行模式**（不在目标主机写入持久化脚本/Agent），并按仪表盘轻采 vs 单机详情按需采拆分载荷。
   - **可替换与开源协议边界**：
     - `ServerBox` 采用 **AGPL-3.0** 协议，本项目为纯个人自用无任何限制；
     - 若未来计划以非 AGPL 协议公开分发，或上游 `sbm_parser` 接口发生破坏性变更，可仅替换 `TelemetryCollector` Trait 的实现（如切换为轻量 MIT/Apache POSIX 解析器），前端与 SSH 连接池零改动。
3. **传输与 SFTP 层复用纯 Rust 成熟生态**
   - SSH 传输复用 **`russh`**（纯 Rust 异步 Tokio，无 `libssh2` C 交叉编译负担，原生多路复用与 `direct-tcpip`）；
   - SFTP 优先复用 **`russh-sftp`**（或封装 **`remotefs-ssh` (`russh` feature)** 以获得统一异步远程文件系统抽象）；
   - `~/.ssh/config` 解析直接复用 **`ssh2-config`**。

### 3.2 关键工程约束（防踩坑设计）

1. **单连接多路复用与 `MaxSessions` 保护**
   - 每台主机默认维持 1 条 `russh` 连接，复用 `exec` 指标通道 + N 条 PTY + 1 条 SFTP。
   - OpenSSH 默认 `MaxSessions = 10`：在 `Pool` 内维护每主机活跃通道计数与 `exec` 并发信号量（上限 `2~3`），防止并发短命令与实时日志流撑爆通道。
   - **通用流抽象**：`Pool` 底层连接基于泛型 `AsyncRead + AsyncWrite` 抽象，确保 Phase 2 接入 JumpHost（`channel_open_direct_tcpip` + `russh::client::connect_stream`）时零重构。
   - **保活与重连**：内置 SSH keepalive 心跳与指数退避重连，避免国内 NAT / 低配机静默假死。
2. **TOFU 主机指纹校验与多认证方式**
   - 实现 `russh::client::Handler::check_server_key`，本地 SQLite 维护 `known_hosts`（并兼容读取 `~/.ssh/known_hosts`）：首次连接弹窗确认指纹（TOFU），指纹变化强制告警阻断。
   - `auth.rs` 支持：密码、OpenSSH 私钥（含口令）、Windows OpenSSH Agent（`\\.\pipe\openssh-ssh-agent`）以及 `keyboard-interactive`。
3. **高吞吐流式 IPC 与 WebGL 上下文管理**
   - PTY 终端输出、`journalctl -f`、`docker logs -f` 统一走 **Tauri 2 `Channel`（二进制/Base64）+ `8~16ms / 16KB` 微批合并**，严禁逐包 `emit` JSON 字节数组。
   - 仅对**当前可见**终端面板挂载 `xterm-addon-webgl`，隐藏 Tab 释放 WebGL 上下文，规避 WebView2 8~16 个活跃 WebGL 上下文上限导致的黑屏问题。
4. **跨发行版兼容与虚拟网卡过滤**
   - 远端命令统一通过 `sh -c '...'` 执行（内部避免单引号冲突），兼容 `fish`/`csh`/`nushell` 默认登录 Shell。
   - 依赖 `sbm_parser` 的差值模型与磁盘/网络解析能力，在 Rust 内存中保留上一帧样本计算实时 CPU/网速（首连后 `500ms` 补采一帧快速出数），默认过滤 `lo`/`docker*`/`veth*`/`br-*`/`virbr*` 虚拟网卡。
5. **视野感知节流与 SQLite 写盘节流**
   - 仪表盘可见 4s 轻采；单机详情可见 2s 采当前激活 Tab；窗口最小化/隐藏托盘时由 **前端 `visibilitychange` + Rust Tauri 窗口事件** 双保险挂起轮询。
   - 实时指标仅留内存与 Zustand；`host_snapshots` 每 30~60s、断连时或应用退出时批量写入 SQLite，避免高频写盘与锁竞争。
6. **凭据加密与便携迁移兼顾**
   - 日常使用 **Windows DPAPI** 封装随机主密钥，实现本机免密启动、凭据加密落盘，且密码与私钥口令严禁写入明文日志。
   - 提供**带口令的加密备份导出/导入（Argon2id + AES-256-GCM）**，解决 DPAPI 绑定本机账号导致绿色便携跨机迁移无法解密的问题。
7. **SFTP 远程直编安全防护**
   - 远程直编默认体积上限 `≤ 2 MB`，读取并**保留原文件换行符（LF/CRLF）与 POSIX 权限位**，目录可写时优先走同目录临时文件原子替换，防止断流写坏配置文件。

---

## 4. 数据模型与工程目录规划

### 4.1 本地 SQLite 核心表

| 表名 | 核心字段 | 用途 |
| :--- | :--- | :--- |
| `hosts` | `id`, `name`, `group_name`, `host`, `port`, `username`, `auth_type`, `secret_enc`, `key_path`, `jump_host_id`, `expires_at`, `billing_note`, `tags_json`, `sort_order`, `created_at`, `updated_at` | 主机配置、分组、跳板机与到期日 |
| `known_hosts` | `host_port`, `key_type`, `fingerprint`, `public_key_b64`, `first_seen_at`, `last_seen_at` | TOFU 主机指纹信任记录 |
| `host_snapshots` | `host_id`, `os_info`, `kernel`, `cpu_model`, `cpu_cores`, `mem_total`, `disk_total`, `last_metrics_json`, `updated_at` | 离线规格快照缓存 |
| `snippets` | `id`, `title`, `command`, `group_name`, `target_scope`, `auto_exec`, `sort_order` | 常用命令片段库 |
| `app_settings` | `key`, `value_json` | 当前主题 ID（含扩展主题）、默认视图、采样间隔、托盘行为等 |

### 4.2 项目目录结构

```text
G0Dshell/
├── PLAN.md                      # 本文档：架构与分阶段实施计划
├── Cargo.toml                   # Cargo Workspace 根配置 (crates/g0dshell-core + src-tauri)
├── src/                         # 前端源码 (React 19 + TS + Vite + Tailwind + Zustand)
│   ├── theme/                   # 单默认主题 + 开放扩展接口
│   │   ├── tokens.css           # 语义 CSS 变量结构、tabular-nums、滚动条与动效纪律
│   │   ├── schema.ts            # ThemeDefinition / ThemeManifest 接口与校验器
│   │   ├── tokyo-night.ts       # 唯一内置默认主题（UI Token + 图表色板 + xterm ITheme）
│   │   ├── registry.ts          # ThemeRegistry（注册 / 热切换 / 加载外部主题 JSON）
│   │   └── index.ts             # 主题模块统一导出
│   ├── stores/                  # hosts / metrics / tabs / settings (Zustand)
│   ├── components/
│   │   ├── layout/              # 顶部统一 Tab 栏、状态条、Ctrl+K 面板、设置与主题扩展入口
│   │   ├── dashboard/           # 汇总条、宽卡、高密表格、主机表单与 SSH Config 导入
│   │   ├── workbench/           # 单机左概览栏 + 6 个按需运维 Tab
│   │   ├── terminal/            # xterm.js 动态 WebGL 封装、分屏容器、Snippets 抽屉
│   │   └── sftp/                # SFTP 文件树、传输队列、远程轻量直编器
│   └── lib/ipc.ts               # Tauri invoke / Channel 强类型封装
├── crates/
│   └── g0dshell-core/           # 独立可复用 Rust 核心库（零 Tauri 依赖）
│       ├── Cargo.toml           # 依赖 russh / russh-sftp / sbm_parser / rusqlite / ssh2-config
│       └── src/
│           ├── ssh/             # pool.rs / auth.rs / known_hosts.rs / terminal.rs / sftp.rs / config_import.rs
│           ├── collector/       # trait.rs / sbm_adapter.rs / scheduler.rs / tcp_probe.rs
│           └── store/           # db.rs / crypto.rs / backup.rs / models.rs
└── src-tauri/src/               # Tauri 2 薄壳层（Commands / Channel 流 / 托盘 / 主题目录读取）
    ├── commands/                # 暴露给前端的 Tauri Commands & Channel 流式接口
    ├── themes.rs                # 读取/导入本地 %APPDATA%/G0Dshell/themes/*.json 扩展主题
    └── lib.rs                   # 应用启动、状态注入与窗口生命周期监听
```

---

## 5. 分阶段实施路线与验收标准

### Phase 0：计划、Workspace 骨架与主题扩展规范（已完成）
- [x] 建立 `G0Dshell` 独立目录与修正后的架构计划 [PLAN.md](./PLAN.md)；
- [x] 验证 `sbm_parser`（ServerBox Rust Core）锁定版本接入 `crates/g0dshell-core` 的编译可行性；
- [x] 落地单默认主题（Tokyo Night）与开放主题扩展接口（`src/theme/`：`tokens.css` + `schema.ts` + `tokyo-night.ts` + `registry.ts`）。

### Phase 1：MVP 核心可用版（跑通端到端主链路）
- **交付内容**：
  1. 初始化 Cargo Workspace（`crates/g0dshell-core` + `src-tauri`）与 React 19 + TS + Tailwind + Zustand 前端工程，接入 `src/theme/`；
  2. 本地 SQLite 主机库 + DPAPI 加密 + `known_hosts` TOFU 确认 + `~/.ssh/config` 导入（`ssh2-config`）；
  3. `russh` 单连接多路复用池（通用流抽象 + 通道限流 + 密码/私钥认证 + 保活重连）+ `sbm_parser` 适配采集层（含跨发行版样本单测）；
  4. 全局仪表盘（汇总条 + 宽卡/高密列表双视图 + 离线快照 + 节流落盘 + TCP 探活）；
  5. 顶部统一 Tab 栏 + `xterm.js`（Tauri `Channel` 二进制微批流 + 可见态 WebGL）。
- **验收标准**：
  - [ ] 真实连入 VPS，开仪表盘 + 2 个终端 Tab，远端 `ss` 验证仅 1 条 SSH 连接；
  - [ ] 默认 Tokyo Night 完整呈现且指标数值不抖动；放入一个外部 JSON 主题到扩展目录可即时热加载并同步生效于外壳、图表与终端；
  - [ ] 断连主机正确展示离线快照与到期倒计时；最小化后后端采样挂起；`cargo test -p g0dshell-core` 全通过。

### Phase 2：单机运维工作台 + SFTP + 跳板机
- **交付内容**：
  1. 单机工作台：左 260px 规格栏 + 右侧按需采样 6 Tab（`活动`、`进程`、`服务` + `journalctl -f`、`容器`、`网络`、`环境`），解析层优先复用 `sbm_parser`；
  2. SFTP 文件管理：独立 Tab 与终端侧边快捷树、上传/下载进度、远程小文件安全直编（保留 LF/CRLF 与权限）；
  3. JumpHost 跳板机（`direct-tcpip`）与 SSH 端口转发预设；加密备份导出/导入（Argon2id + AES-256-GCM）。
- **验收标准**：
  - [ ] 切换单机各 Tab 时确认仅采当前激活项，切走即停；
  - [ ] 完成 SFTP 上传、下载与配置文件直编回传，确认换行符与权限无破坏；
  - [ ] 通过跳板机稳定连入内网主机并打开终端与监控。

### Phase 3：效率打磨与桌面发行
- **交付内容**：
  1. 终端左右/上下分屏与工作区布局恢复；
  2. 命令片段库（Snippets）与 `Ctrl+K` 全局快捷跳转；
  3. 外部主题扩展管理面板（预览、导入 JSON、打开主题目录、恢复默认）；
  4. Windows 系统托盘驻留、开机自启与 `.exe` / 绿色便携构建脚本。
- **验收标准**：
  - [ ] `tauri build` 产出可独立运行的安装包与绿色包，冷启动 `< 1.5s`，Rust 核心 `< 30 MB`、整体空闲 `< 180 MB`。
