# Codex Switchboard

[简体中文](README.zh-CN.md) · [Privacy and local data](PRIVACY.md) · [Changes](CHANGELOG.md)

Compare usage across ChatGPT accounts and switch accounts in Codex without changing projects. You can switch globally or select an account for one VS Code window without affecting other windows.

**Windows x64** · **English / 简体中文** · **MIT**

An independent extension by AIZ2201. Unaffiliated with OpenAI. Each account keeps its own limits.

![Remaining 5-hour and weekly allowances for three sample accounts, with account B recommended](media/overview.png)

## Before you start

- Use a trusted local folder in VS Code 1.95 or newer, the [official Codex extension](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt) and file-based ChatGPT authentication. Windows PowerShell must be permitted to run the bundled helper. Independent mode uses directory junctions on a local filesystem such as NTFS.
- This build targets Windows x64. Remote workspaces, WSL mode and custom CLI executables are unsupported.
- If upgrading from `local-tools.codex-global-switch`, disable or uninstall the old extension in every profile before enabling this one. Keep your Codex home. Both extensions use the same account store and command IDs. Older versions do not support gaps in account letters.
- Use accounts you control. **Local conversations and some settings are shared.** Only switch between accounts permitted to access the same data. Never run simultaneous turns in one thread.

## First switch

1. Sign in through Codex. Open **Explorer → Codex Accounts and Usage**. The first login appears as A.
2. Save your work and finish Codex turns, debugging and terminal tasks before reloading. In a global window, choose **Codex: Add and Switch to a New Account**. Sign in to a different account in the browser.
3. Click an account in Explorer or use **Ctrl+Alt+Shift+G**. Confirm the account in the status bar after reload. If activation cannot be confirmed, retry or follow the global account before sending messages.

| Goal | Action |
| --- | --- |
| Switch across regular windows | Choose **Switch globally**. Reload the other global windows when prompted. |
| Switch this project window only | Run **Codex: Switch Account for This Window**. After the window reloads, you can resume your local conversation with the same VS Code profile. |
| Rejoin global switching | Run **Codex: Follow the Global Account**. Fully quitting VS Code also resets the in-place selection. |
| Compare limits | Run **Codex: Refresh Usage for All Accounts**. This creates independent local sign-in copies for other accounts. |
| Remove a saved login | Close independent windows and CLI sessions using it. From a global window, switch away from that account, then run **Codex: Remove a Saved Account** and confirm. |

![Switching the current window to account B while account A remains the global account](media/switch.png)

## Usage and preferences

The panel shows remaining percentages and the next reset when available. A recommendation uses the first fresh, non-low account in your priority order. Switching requires your choice. Stale snapshots can be refreshed manually.

- `codexGlobal.refreshMinutes` defaults to 5. Zero disables periodic refresh. Startup, manual and switch checks can still run.
- `codexGlobal.lowPercent` defaults to 10. Zero disables notifications.
- `codexGlobal.priority` accepts a full order such as `["C", "A", "B"]`. The menu promotes one account at a time. Removing an account preserves other letters. A later login may reuse a vacant letter.

## Troubleshooting

In-place switching depends on the Codex extension's activation order and VS Code log format. Use Info logging if activation cannot be confirmed. The separate legacy window uses its own VS Code profile. For sandbox issues run **Codex: Check Windows Sandbox for This Window**. Check approval settings in Codex separately.

See [privacy and cleanup](PRIVACY.md) before sharing logs. Report issues on [GitHub](https://github.com/AIZ2201/codex-switchboard/issues) without account files or tokens.

## Build from source

On Windows x64 with Python 3, Node.js 22+ and npm, run `py -3 build.py`. The script runs the pinned VSCE packager and writes the VSIX to `marketplace`. Install via **Extensions: Install from VSIX...**. Run `node test-remove.js` and `node test-locale.js` from the repository root to exercise the account and language checks with synthetic data.

[MIT license](LICENSE)
