# 安全策略 (Security Policy)

## 安全设计原则

- **凭据加密**：SSH 密码与私钥口令仅在本地通过 Windows DPAPI（`CryptProtectData`）加密并绑定当前 Windows 用户与设备，绝不写入明文日志。
- **加密备份**：跨机迁移备份采用 `Argon2id` 密钥派生 + `AES-256-GCM` 认证加密。
- **主机指纹校验（TOFU）**：首次连接需人工确认服务器公钥指纹并写入本地 `known_hosts`；若已记录主机的密钥发生变更，将强制拦截连接。
- **命令注入防护**：远端工作台管理命令对服务名、容器 ID、PID、信号与路径参数执行严格白名单校验。

## 报告安全漏洞

如果您发现潜在的安全漏洞，请**不要**直接在公开 Issue 中披露利用细节。请通过 GitHub Security Advisories（仓库 `Security -> Advisories -> Report a vulnerability`）或联系维护者私下反馈，我们将在确认后尽快修复并发布安全更新。
