# Privacy and local data / 隐私和本地数据

Applies to Codex Switchboard 0.7.0 · 2026-12-24

## English

Switchboard reads and replaces the active Codex file sign-in to switch accounts. It reads a subject identifier from the ID token to match saved logins. It stores backups in `codex-global-switch.dpapi` in the current Codex home, protected by Windows DPAPI for the current Windows user. Other programs running as that user may access these files.

- The active `auth.json` and independent copies under `%LOCALAPPDATA%\CodexWindowAccounts` contain sensitive tokens. They do not receive the vault's additional encryption. **Refresh all** and window switching can create these copies. Temporary browser login folders are cleaned up after the operation when possible.
- Usage checks store a recognized plan type when available, percentages, durations, reset and sample times, and a local revision in `codex-switch-usage-*.json`. VS Code stores preferences, per-window selection and related state. Local marker files can contain a process ID or a sync fingerprint.
- In-place mode inspects extension activation markers in the local extension host log, shares local session files and the conversation index, links resources such as skills and rules, and can copy configuration and instruction files. These files may contain private data. Resuming a thread may send its context to the service under the newly selected account.
- The extension has no publisher-operated server or analytics. Sign-in, account refresh, usage checks and Codex requests use the official CLI or Codex extension and may contact their services. Those services and VS Code have separate privacy settings.
- To forget an inactive account, close its windows and CLI sessions and choose **Codex: Remove a Saved Account** from a global window. This removes its vault entry, independent login, sync marker and usage snapshot. It retains shared history, settings and legacy profile folders. It cannot revoke server sessions or clear copies outside its control.
- Uninstalling does not erase account data. For full cleanup first close all independent windows and remove inactive accounts. Use Codex sign-out for the last account. After closing VS Code and Codex, remove the switcher's vault and usage files if no longer needed. Independent folders can contain junctions to shared data. Never recursively clean shared folders without inspecting their targets.

Report issues through [GitHub](https://github.com/AIZ2201/codex-switchboard/issues). Do not post authentication files, tokens, full logs, account identifiers, local paths or private conversations.

## 简体中文

切换时，扩展读取和替换 Codex 的当前登录文件，并根据 ID 令牌中的用户标识核对账号。账号备份保存在 Codex 主目录下的 `codex-global-switch.dpapi`，使用当前 Windows 用户的 DPAPI 加密。同一用户权限下的其他程序仍可能访问这些数据。

- 当前的 `auth.json` 和 `%LOCALAPPDATA%\CodexWindowAccounts` 中的独立副本包含敏感令牌，不享有账号库的额外加密。刷新全部额度和窗口切换都可能创建副本。浏览器登录结束后插件会尝试清理临时目录。
- `codex-switch-usage-*.json` 保存可识别的套餐类型（如有）、额度百分比、周期、重置时间、采样时间和本地版本标记。VS Code 保存偏好和窗口选择。本地标记文件可能包含进程号或同步指纹。
- 原窗口模式检查扩展宿主日志中的启动标记，共享本地对话、索引、技能与规则，并可能复制配置和指令文件。续聊时，新账号可能将原对话上下文发给服务端。请确认相关数据允许跨账号使用。
- 扩展没有发布者运营的后端或统计服务。登录、刷新、额度查询和对话通过官方 CLI 或 Codex 扩展进行，可能访问其在线服务。相关服务和 VS Code 各自有独立隐私设置。
- 关闭使用目标账号的窗口和命令行，在全局窗口运行 **Codex: 移除已保存的账号**。这会清除非当前账号的备份、独立登录、同步标记和额度快照，保留共享对话、设置及旧版独立配置目录。移除操作无法撤销服务器会话或清理其他程序的副本。
- 卸载插件不会自动清除数据。若要彻底停用，先关闭独立窗口、移除其他账号，再通过 Codex 退出最后一个账号。关闭 VS Code 和 Codex 后，可按需清理插件的账号库和额度文件。独立目录可能包含指向共享数据的目录联接，请勿直接递归清空。

通过 [GitHub](https://github.com/AIZ2201/codex-switchboard/issues) 反馈时，请勿上传令牌、登录文件、完整日志、个人路径、账号标识或私密对话。
