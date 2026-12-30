# Privacy and local data / 隐私和本地数据

Applies to Codex Switchboard 0.11.2 · 2026-12-30

## English

Live switching is optional. It sets the application-wide `chatgpt.cliExecutable` and copies a launcher to `%LOCALAPPDATA%\CodexWindowAccounts\Switchboard-010.exe`. The launcher forwards other windows to the bundled CLI. In a preview window, Switchboard processes messages, tool calls, responses and account metadata in memory over a local named pipe. The official CLI can store conversation history and send it to the selected account. Switchboard shares the local conversation index and history between accounts. Exit preview windows and restore the default CLI before uninstalling. After closing VS Code, you can remove the launcher file.

Automatic switching is off by default. For this window session only, you choose which accounts may take over a local conversation. This can create independent sign-in copies and query usage for those accounts. A manual switch within the selected set also checks for exhausted quota. This check never sends a message. The optional continuation feature keeps selected execution settings in memory. After a confirmed quota interruption, it can send “继续” with the conversation context to another selected account and run tools under the prior turn’s supported permissions. The default is off.

Switchboard reads and replaces the active Codex file sign-in to switch accounts. It reads a subject identifier from the ID token to match saved logins. It stores backups in `codex-global-switch.dpapi` in the current Codex home, protected by Windows DPAPI for the current Windows user. Other programs running as that user may access these files.

- The active `auth.json` and independent copies under `%LOCALAPPDATA%\CodexWindowAccounts` contain sensitive tokens. They do not receive the vault's additional encryption. **Refresh all** and window switching can create these copies. Temporary browser login folders are cleaned up after the operation when possible.
- Usage checks store a recognized plan type when available, percentages, durations, reset and sample times, and a local revision in `codex-switch-usage-*.json`. VS Code stores preferences, per-window selection and related state. Local marker files can contain a process ID or a sync fingerprint.
- With automatic switching enabled, Switchboard may initialize a standby Codex CLI process for an approved account. Initialization does not send the conversation to that process. Disable this with `codexGlobal.prewarm`. To decide whether to keep a view, Switchboard compares email addresses and plan types in memory.
- After a live switch or manual sync, Switchboard checks new entries in this window’s local Codex log for account lookup failures and recovery. During each live switch or manual refresh, it also checks recent activity and startup markers to match the one loaded local thread to the active view. It passes the thread ID to the official Codex extension through a VS Code link scoped to the current window. Switchboard does not persist the ID or forward the log lines. The warning depends on the official extension’s log format and availability.
- In-place mode inspects extension activation markers in the local extension host log, shares local session files and the conversation index, links resources such as skills and rules, and can copy configuration and instruction files. These files may contain private data. Resuming a thread may send its context to the service under the newly selected account.
- The extension has no publisher-operated server or analytics. Sign-in, account refresh, usage checks and Codex requests use the official CLI or Codex extension and may contact their services. Those services and VS Code have separate privacy settings.
- To forget an inactive account, close its windows and CLI sessions and choose **Codex: Remove a Saved Account** from a global window. This removes its vault entry, independent login, sync marker and usage snapshot. It retains shared history, settings and legacy profile folders. It cannot revoke server sessions or clear copies outside its control.
- Uninstalling does not erase account data. For full cleanup first close all independent windows and remove inactive accounts. Use Codex sign-out for the last account. After closing VS Code and Codex, remove the switcher's vault and usage files if no longer needed. Independent folders can contain junctions to shared data. Never recursively clean shared folders without inspecting their targets.

Report issues through [GitHub](https://github.com/AIZ2201/codex-switchboard/issues). Do not post authentication files, tokens, full logs, account identifiers, local paths or private conversations.

## 简体中文

免重载模式默认关闭。启用后会设置应用级 `chatgpt.cliExecutable`，将启动器复制到 `%LOCALAPPDATA%\CodexWindowAccounts\Switchboard-010.exe`。其他窗口经启动器转交官方 CLI。实验窗口中，Switchboard 通过本地命名管道在内存中处理中转的消息、工具调用、回复和账号信息。各账号共享本地对话和索引。官方 CLI 可保存并向选中的账号发送历史上下文。卸载前请先退出各实验窗口并恢复默认 CLI。关闭 VS Code 后可删除该启动器文件。

自动切换默认关闭。你选择的账号范围仅在本次窗口会话中有效。扩展可能为这些账号创建独立登录副本并查询额度。可选的续接功能在内存中保留部分执行设置。确认额度中断后，它可以向另一个选定账号发送“继续”和原对话上下文，并沿用上一轮支持的权限执行工具。此选项默认关闭。

切换时，扩展读取和替换 Codex 的当前登录文件，并根据 ID 令牌中的用户标识核对账号。账号备份保存在 Codex 主目录下的 `codex-global-switch.dpapi`，使用当前 Windows 用户的 DPAPI 加密。同一用户权限下的其他程序仍可能访问这些数据。

- 当前的 `auth.json` 和 `%LOCALAPPDATA%\CodexWindowAccounts` 中的独立副本包含敏感令牌，不享有账号库的额外加密。刷新全部额度和窗口切换都可能创建副本。浏览器登录结束后插件会尝试清理临时目录。
- `codex-switch-usage-*.json` 保存可识别的套餐类型（如有）、额度百分比、周期、重置时间、采样时间和本地版本标记。VS Code 保存偏好和窗口选择。本地标记文件可能包含进程号或同步指纹。
- 开启自动切换后，扩展可能为已授权的备用账号提前启动 Codex CLI 进程。初始化时不会向该进程发送对话内容。可通过 `codexGlobal.prewarm` 关闭预热。为判断能否保留原界面，扩展会在内存中比对邮箱与套餐。
- 免重载切换或手动同步后，扩展会在本机检查当前窗口 Codex 日志中新出现的账号查询错误与恢复标记，不保存或上传日志内容。每次免重载切换或手动刷新视图时，还会检查近期的对话活动与启动标记，将当前视图与唯一加载的本地对话核对。扩展通过限定在当前窗口的 VS Code 链接将对话 ID 交给官方 Codex 扩展，不另行保存该 ID。提示依赖官方扩展的日志格式及可用性。
- 原窗口模式检查扩展宿主日志中的启动标记，共享本地对话、索引、技能与规则，并可能复制配置和指令文件。续聊时，新账号可能将原对话上下文发给服务端。请确认相关数据允许跨账号使用。
- 扩展没有发布者运营的后端或统计服务。登录、刷新、额度查询和对话通过官方 CLI 或 Codex 扩展进行，可能访问其在线服务。相关服务和 VS Code 各自有独立隐私设置。
- 关闭使用目标账号的窗口和命令行，在全局窗口运行 **Codex: 移除已保存的账号**。这会清除非当前账号的备份、独立登录、同步标记和额度快照，保留共享对话、设置及旧版独立配置目录。移除操作无法撤销服务器会话或清理其他程序的副本。
- 卸载插件不会自动清除数据。若要彻底停用，先关闭独立窗口、移除其他账号，再通过 Codex 退出最后一个账号。关闭 VS Code 和 Codex 后，可按需清理插件的账号库和额度文件。独立目录可能包含指向共享数据的目录联接，请勿直接递归清空。

通过 [GitHub](https://github.com/AIZ2201/codex-switchboard/issues) 反馈时，请勿上传令牌、登录文件、完整日志、个人路径、账号标识或私密对话。
