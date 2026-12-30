# Changes

## 0.12.1 · 2026-12-30

- Fix live switching disconnecting during startup when Codex reports an account update during its first identity check. Switchboard retries the check up to twice and still rejects an unstable or mismatched login.
- 修复进入免重载模式时，Codex 在首次身份核验期间发出账号更新通知导致连接断开的问题。扩展最多重新核验两次，账号不匹配或状态持续变化时仍会停止连接。

## 0.12.0 · 2026-12-30

- Clear resolved approval requests and recheck queued messages, account changes and thread status before switching. Verify recovery if a handoff fails.
- Keep the view when switching between eligible Plus accounts or Pro accounts. Fall back to a refresh after a usage error or an unconfirmed switch. See `codexGlobal.smartView`.
- Prewarm an approved alternative in automatic mode (`codexGlobal.prewarm`). Leave usage-limited goals paused for manual review.
- 已处理的批准请求不再阻止切换。切换前复查排队消息、账号变动和对话状态，切换失败后核对原对话是否恢复。
- 同为 Plus 或同为 Pro 的账号满足条件时可保留原界面。额度中断或无法核对新账号时回退到刷新视图。
- 自动模式支持提前启动已授权的备用账号。因额度暂停的持续目标由用户确认恢复。

免重载、自动切换和续接仍为实验性功能，默认关闭。遇到问题请[提交 Issue](https://github.com/AIZ2201/codex-switchboard/issues/new)，并隐去账号和对话信息。

## 0.11.2 · 2026-12-30

- Since 0.8.0, Switchboard adds quota alerts and account recommendations. Live switching, automatic switching and continuation are experimental and off by default. See the [demos](README.md#automatic-switching) and [report issues](https://github.com/AIZ2201/codex-switchboard/issues/new).
- 相比 0.8.0，新增额度提醒与账号推荐。免重载切换、自动换号和中断后续接为实验性功能，默认关闭。欢迎查看[动图演示](README.zh-CN.md#自动切换)并[反馈问题](https://github.com/AIZ2201/codex-switchboard/issues/new)。

- Recheck quota after a manual switch in automatic mode. Switch again only on a fresh 0% reading, without sending a message.
- 自动模式下手动换号后立即复查额度。确认有额度周期剩余 0% 才再次切换，不发送消息。

*Versions 0.9.0 through 0.11.1 were local builds. Their changes are included here for reference.*

*0.9.0 至 0.11.1 为本地测试版本，以下保留各版本的更新记录。*

## 0.11.1 · 2026-12-30 · Preview / 实验版

- On a confirmed quota error, check the next account directly without waiting for another reading from the exhausted account.
- 明确因额度耗尽中断后直接核对备用账号，不再等待原账号再次返回额度。
- Check quota when automatic switching starts. Retry briefly while the conversation settles or when focus returns within two minutes. Show progress and allow an explicit recheck. Initial checks, manual rechecks and checks deferred by loss of focus never send messages.
- 开启自动切换时立即检查额度。对话状态尚未稳定时短暂重试，窗口失焦时最多等待两分钟。状态栏显示检查进度，菜单可手动复查。开启、手动复查和失焦后补查均不会发送消息。

## 0.11.0 · 2026-12-30 · Preview / 实验版

- Opt in to automatic switching for selected accounts in one live window. After a turn, Switchboard checks actual allowances and applies the existing thresholds and selection strategy. Quota refreshes alone never trigger a switch.
- After a confirmed quota interruption, choose whether to send “继续” once. Sending is off by default. Switchboard checks the conversation, account and pending work before continuing.
- 免重载窗口可选定允许自动切换的账号。本轮结束后按实际额度周期、套餐阈值和既有策略选择账号。单独刷新额度不会触发切换。
- 仅在确认因额度中断且自动切换成功后，可选择询问或发送一次“继续”。默认不发送。续接前检查账号、原对话和待处理任务。

## 0.10.3 · 2026-12-30 · Preview / 实验版

- Live switching now refreshes this window’s webviews and tries to reopen the same local conversation after every switch. The confirmation dialog has one switch action. Manual sidebar sync remains available for retries.
- 免重载模式移除了跳过刷新的切换选项。每次切换后都会刷新本窗口的网页视图，并尝试返回原来的本地对话。若刷新失败，仍可手动同步侧栏账号。

## 0.10.2 · 2026-12-30 · Preview / 实验版

- Allow manual switching after a turn ends with a confirmed usage limit error. Active work, approvals, queues and unknown failures still block switching.
- Try to reopen the same local conversation after a requested view refresh. Switching windows or opening another conversation cancels the return.
- 修复本轮因额度耗尽而结束后仍提示任务运行中的问题。任务、待批准操作、排队消息及无法确认的异常仍会阻止切换。
- 手动刷新视图后，会尝试自动返回原来的本地对话。等待时切换窗口或打开其他对话会取消自动返回。

## 0.10.1 · 2026-12-30 · Preview / 实验版

- Preserve Windows tool paths in live mode so Codex can find Git, Node.js and Python.
- Warn on reported sidebar account mismatches. Refresh this window’s webviews during or after a switch with explicit confirmation. Save drafts first.
- 修复免重载模式下 Windows 工具路径丢失、Codex 无法找到 Git、Node.js 和 Python 的问题。
- 官方侧栏报告账号不一致时显示提醒。支持在切换时或切换后手动刷新本窗口的网页视图，刷新前请保存草稿。

## 0.10.0 · 2026-12-30 · Preview / 实验版

- Try manual switching in one local window after a single setup reload. Keep the sidebar, draft and local conversation open.
- Check for active work and verify the selected account before transferring a conversation. Attempt to restore the original account if the target cannot resume. Stop the connection if recovery fails.
- Refresh the selected account’s usage after switching. Restore the bundled CLI with **Codex: Restore Default CLI** before uninstalling.
- 新增单窗口免重载切换。首次启用需重载一次，后续手动切换可保留侧边栏、草稿和本地对话。
- 切换前检查任务状态和账号。目标账号无法接续时尝试恢复原账号，恢复失败则停止连接。
- 切换后刷新当前账号额度。卸载前请运行 **Codex: 恢复默认 CLI**。

## 0.9.0 · 2026-12-30

### Usage alerts and account recommendations

- Set separate thresholds by plan and reported period. A five-hour threshold only applies when Codex reports a five-hour limit.
- Choose accounts by priority, remaining allowance or next reset. Adjust preferences from the Explorer account menu.
- See which period triggered an alert and get a separate warning at zero. Confirm a suggested switch to reload just this window. Switchboard checks the recommendation again before switching.

### 额度提醒与账号推荐

- 可按套餐和实际额度周期分别设置阈值。只有 Codex 返回 5 小时额度时，才检查 5 小时阈值。
- 默认按优先级推荐，也可按剩余额度或最近重置时间选择。可从资源管理器的账号列表菜单进入设置。
- 通知列出触发提醒的周期，用尽时再次提醒。确认切换前会复查推荐结果，切换仅重载当前窗口。

## 0.8.0 · 2026-12-29

### Account plans at a glance

- See the plan next to each account in Explorer, the account picker and the status bar tooltip. The status bar also shows the active plan.
- Plan labels come from the latest Codex usage check. Missing or unrecognized plans stay blank. The tooltip flags outdated data.
- Whole-day limits now use days, so a 30-day window reads `30d` instead of `720h`. The reset time is shown separately.
- Removed the legacy separate window and the duplicate usage shortcut from the switch menu. The Explorer list and in-place switching remain available.

**After updating**, run **Codex: Refresh Usage for All Accounts** to populate labels for saved accounts. Existing logins and account priorities are preserved.

### 套餐与额度一览

- 账号列表、切换菜单和状态栏悬浮提示现在会在账号旁显示套餐，底部状态栏也会显示当前套餐。
- 套餐取自最近一次 Codex 额度查询。未返回或无法识别时不显示套餐，悬浮提示会标明需要刷新的数据。
- 整天的额度周期改用天数显示，例如 `720h` 改为 `30 天`。重置时间单独显示。
- 精简切换菜单，移除旧版隔离窗口和重复的额度面板入口，保留资源管理器中的账号列表和原窗口独立切换。

**升级后**，运行 **Codex: 刷新全部账号额度** 即可补全已保存账号的套餐标签。已有登录和账号优先级保持不变。

## 0.7.2 · Local preview

The menu and duration changes in this local build shipped on the Marketplace in 0.8.0.

## 0.7.1

- Fixed the reset countdown in the accounts panel. It now shows the time remaining until the next reset.
- Replaced the illustrations with VS Code screenshots using sample data. Both guides now explain how to read allowances, switch a single window, and share feedback.

## 0.7.0

- Added English and Simplified Chinese commands, status messages and account details.
- Added local removal of inactive accounts with confirmation and window checks. The remaining account letters stay stable.
- Added illustrated usage guides, privacy and cleanup instructions, and an MIT license.
- Updated the Windows x64 build to use the Marketplace identity `AIZ2201.codex-switchboard`. Disable older local builds before upgrading.

## 0.6.2

- First GitHub release under the Codex Switchboard name and the local extension ID.
