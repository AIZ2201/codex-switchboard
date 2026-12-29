# Codex Switchboard

[简体中文](README.zh-CN.md) · [Privacy and local data](PRIVACY.md) · [Changes](CHANGELOG.md)

Codex Switchboard lets you switch Codex accounts in VS Code and pick up the same local conversation after the window reloads.

Open **Codex Accounts and Usage** in the Explorer to compare plans and remaining allowances. Switch accounts for the current window or change the global account. Windows with a dedicated account keep it when the global account changes.

**Windows x64** · **English / 简体中文** · **MIT**

Developed independently by [AIZ2201](https://github.com/AIZ2201). Unaffiliated with OpenAI. Commands, notifications, and the usage panel follow your VS Code display language.

The design draws on [AgentPool](https://github.com/TranHoaiHung/agent-pool) for account priorities and [QuotaCrew](https://github.com/erkanpulat/quotacrew-codex-account-switcher) for usage tracking and conversation resumption on Windows.

## Compare plans and remaining allowances

Labels such as `Plus`, `Pro` and `Free` come from the latest Codex usage check. After updating, run **Codex: Refresh Usage for All Accounts** to update every label. If Codex omits the plan or returns an unrecognized value, Switchboard shows usage alone. Check your ChatGPT plan settings for subscription dates.

Hover over the Codex account in the status bar to compare **remaining** allowances and reset times. Codex reports the length of each usage window. For example, `30d 0%` means the 30-day allowance is exhausted. Check the reset time in the tooltip to see when it renews.

In the example below, account A has 26% of its 5-hour allowance and 18% of its weekly allowance left. “Resets in 47m” tells you when the first of those two limits will reset.

![Sample 5-hour and weekly allowances: A is recommended and C is running low](media/overview.png)

*This example predates plan labels. A is active, and C has triggered a low allowance warning.*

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

### Switch accounts in just one window

Suppose both windows use the global account, A. In `api-tests`, run **Codex: Switch Account for This Window**, choose B, and confirm the reload. The window keeps its VS Code profile and local conversations. The `web-client` window stays on A.

![The web-client window follows global account A while api-tests uses B independently](media/switch.png)

*On the left, `web-client` follows the global account, A. On the right, `api-tests` uses B independently.*

## Usage and preferences

Each account has its own limits. Switchboard checks accounts in your preferred order and recommends the first one with up-to-date usage data and no low allowance warning. You decide whether to switch. You can refresh outdated figures manually.

- `codexGlobal.refreshMinutes` defaults to 5. Zero disables periodic refresh. Startup, manual and switch checks can still run.
- `codexGlobal.lowPercent` defaults to 10. Zero disables notifications.
- `codexGlobal.priority` accepts a full order such as `["C", "A", "B"]`. The menu promotes one account at a time. Removing an account preserves other letters. A later login may reuse a vacant letter.

## Troubleshooting

In-place switching depends on the Codex extension's activation order and VS Code log format. Use Info logging if activation cannot be confirmed. For sandbox issues run **Codex: Check Windows Sandbox for This Window**. Check approval settings in Codex separately.

## Background and feedback

I wrote Switchboard for my own projects. I usually use Plus for edits and code reviews. Sometimes I switch to Pro to run a long test suite in Persistent mode. I wanted to choose the account that fit the task without having to explain the project all over again.

Suggestions and bug reports are welcome on [GitHub Issues](https://github.com/AIZ2201/codex-switchboard/issues). If you find a bug, please include steps to reproduce it and the versions of VS Code and Switchboard you’re using.

Before sharing screenshots or logs, read the [privacy and cleanup guide](PRIVACY.md) and remove personal details. Never post sign-in files or tokens.

## Build from source

On Windows x64 with Python 3, Node.js 22+ and npm, run `py -3 build.py`. The script runs the pinned VSCE packager and writes the VSIX to `marketplace`. Install via **Extensions: Install from VSIX...**. Run `node test-remove.js` and `node test-locale.js` from the repository root to exercise the account and language checks with synthetic data.

[MIT license](LICENSE)
