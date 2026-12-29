# Changes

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
