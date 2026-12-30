# Codex Switchboard

[简体中文](README.zh-CN.md) · [Privacy and local data](PRIVACY.md) · [Changes](CHANGELOG.md)

Codex Switchboard lets you switch Codex accounts in VS Code and continue the same local conversation. The default switch reloads the window. You can also enable live switching for one window and [switch accounts automatically](#automatic-switching) when usage runs low. Both features are experimental and off by default.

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

### Live switching (experimental)

> **Experimental features** Live switching, automatic switching and continuation can fail. If the sidebar shows the wrong account, the conversation does not reopen or a switch fails to trigger, check the active account before sending another message. Please [open an issue](https://github.com/AIZ2201/codex-switchboard/issues/new) with steps to reproduce the problem and your VS Code, Codex and Switchboard versions. Redact account details, paths and conversation content from screenshots.

Live switching changes the account in this window without reloading VS Code. Save at least two accounts, finish running tasks and start from a local window that follows the global account.

1. Open the Command Palette and run **Codex: Enable Live Switching (Experimental)**. Confirm the one-time window reload.
2. Wait for **Codex · Live A** in the status bar. The letter identifies the active account. Press **Ctrl+Alt+Shift+G** or click the status bar, choose an account and confirm.
3. Wait for the new account letter before sending anything. Check the workspace, model and permissions. The next message may send earlier turns and project context to that account.

Save drafts before choosing **Switch account**. When switching between two Plus accounts or two Pro accounts with different email addresses, Switchboard tries to keep the current conversation on screen. It checks that the Codex client has read the new account. Set `codexGlobal.smartView` to `false` to refresh views on every switch.

**Switching between two Pro accounts without refreshing the sidebar**

The status bar changes from A (8% weekly allowance left) to B (81%). The conversation stays open in Codex, and you can finish typing the same draft.

![Switching from Pro A to Pro B, then finishing the draft without reopening the conversation](media/same-plan.gif)

*This illustration uses fictional accounts and a simulated conversation. Timing and available models may vary.*

When the plan changes, a turn hits a usage limit or the client does not confirm the account, Switchboard refreshes all webviews in this window, including those of other extensions. It tries to reopen the same local conversation by ID. Switching windows or navigating to another conversation cancels the return. If Codex reports a mismatch within eight seconds of keeping the view, Switchboard can refresh once while the original conversation is idle and visible. If the wrong account is still shown, choose **Sync Codex sidebar account** before sending another message.

Use one idle local conversation. Finish pending approvals, queued messages, active goals and background commands first. By default, you confirm each switch. Manual refresh checks only the current account.

#### Automatic switching

In a live window, click the status bar and choose **Enable auto switching…**. Select accounts you trust with this project, then choose **Enable for this session**. The current account is included. **Codex · Auto A** means this window can switch without another prompt. Select **Disable auto switching**, reload or close the window, or manually switch to an account outside your selection to end this session.

- Switchboard checks the current account as soon as you enable automatic switching and after each successful turn. Select **Check now and switch if needed** to repeat this check without sending a message. If any reported allowance reaches or falls below its threshold, or Codex ends the turn with a usage limit error, Switchboard checks the selected alternatives. Manual and periodic refreshes cannot trigger a switch.
- By default, the first account in priority order with all allowances above their thresholds wins. Change `codexGlobal.strategy` to use a different order. Switchboard skips unverified accounts and stays on the current account if none qualify.
- Keep the conversation open. If the window loses focus, return within two minutes to retry the check. A deferred check, an initial check or a manual recheck never sends a follow-up. Hover over the status bar to see the last result. Switchboard checks for pending work before switching. Wait for the status bar to update before sending anything.

*Both GIFs are for illustration only. They use fictional accounts, a sample project and simulated conversations, with switching sped up. GPT-5.4 is shown as an example. Check your Codex extension for the current interface and available models.*

**When you select an account with no quota left**

In this example, you switch from A to B. Switchboard checks B’s five-hour allowance, confirms that 0% remains and switches back to A. The window stays open, the draft is still in the original conversation, and nothing is sent. If every allowance on B is above zero, even below its threshold, Switchboard keeps B until the next turn ends.

![The status bar shows the quota check after you select B. Switchboard returns to A with the draft intact.](media/auto-switch.gif)

**Standby account** — With automatic switching enabled, Switchboard can start one additional Codex CLI process in advance for the highest-priority alternative you approved. It uses extra memory. This step sends no chat messages. Switchboard still checks the account and its usage before switching. Set `codexGlobal.prewarm` to `false` to disable it.

**Persistent goals** — If Codex paused the goal because of a usage limit, Switchboard checks that the same goal stays paused during the switch. Review it in Codex and resume it manually. Switchboard skips automatic continuation for these goals, even with `send` enabled. Other unresolved goals prevent switching.

**Configure automatic continuation** — `codexGlobal.autoContinue` defaults to `off`. Choose `ask` for a prompt or `send` to send “继续” (continue) once. Re-enable automatic switching after changing this setting. This applies only after a confirmed usage limit error and a successful automatic switch. Completed turns never trigger another message, even at 0%. Continuing can share context, run tools with the previous turn’s supported permissions and consume quota. Continue manually if the permissions, sidebar or conversation cannot be verified.

**When a task stops at a usage limit**

Here, B runs out of quota before it can run the tests. With `send` enabled, Switchboard switches to A, reopens the original conversation and sends “继续” (continue) once.

![Account A resumes the tests in the same conversation after B reaches its limit.](media/auto-resume.gif)

Enabling the preview sets the application-wide development setting `chatgpt.cliExecutable` to a local launcher. Other windows also use the launcher to start the bundled CLI. Updates to the official extension can change the startup or messaging protocol.

**Recovery** — Run **Codex: Follow the Global Account**. Before disabling or uninstalling Switchboard, exit all preview windows and run **Codex: Restore Default CLI**. If the extension cannot start, remove the `chatgpt.cliExecutable` entry pointing to `CodexWindowAccounts\Switchboard-010.exe` from VS Code user settings and reload.

## Usage and preferences

Each account has its own limits. In the default mode, when a usage check finds that an allowance has reached or fallen below its threshold, the notification identifies the affected period. You get a separate warning at 0%. Finish any running tasks before accepting the switch. Only the current window reloads and changes accounts.

Open **Codex: Configure Usage Alerts and Recommendations** to adjust these settings.

- `codexGlobal.fiveHourPercent` applies only to reported 300-minute limits. `codexGlobal.weeklyPercent` covers seven-day limits. `codexGlobal.otherPercent` covers 30-day and other periods. An account with only a weekly limit is checked against the weekly threshold alone.
- Each period defaults to 20% for Free, 10% for Plus, 3% for the Pro family and 10% for other plans. For example, `"codexGlobal.weeklyPercent": {"plus": 12, "pro": 4}` changes only those two weekly thresholds. Set an individual threshold to zero to get an alert only when that allowance runs out.
- `codexGlobal.strategy` defaults to `priority`. Choose `lowest` or `highest` to compare the smallest remaining percentage on each account, or `soonest` for the earliest reset. Account priority breaks ties.
- Only accounts with recent data above every applicable threshold qualify. Use **Codex: Refresh Usage for All Accounts** if the other accounts have stale data. You can also run **Codex: Switch This Window to the Recommended Account** and confirm the switch.
- `codexGlobal.refreshMinutes` defaults to 5. Zero disables periodic refresh. Startup, manual and switch checks can still run.
- `codexGlobal.lowPercent` overrides plan defaults when set explicitly. Period-specific values take precedence. Zero mutes all alerts.
- `codexGlobal.priority` accepts a full order such as `["C", "A", "B"]`. The menu promotes one account at a time. Removing an account preserves other letters. A later login may reuse a vacant letter.

## Troubleshooting

In-place switching depends on the Codex extension's activation order and VS Code log format. Use Info logging if activation cannot be confirmed. For sandbox issues run **Codex: Check Windows Sandbox for This Window**. Check approval settings in Codex separately.

## Background and feedback

I wrote Switchboard for my own projects. I usually use Plus for edits and code reviews. Sometimes I switch to Pro to run a long test suite in Persistent mode. I wanted to choose the account that fit the task without having to explain the project all over again.

Suggestions and bug reports are welcome on [GitHub Issues](https://github.com/AIZ2201/codex-switchboard/issues). If you find a bug, please include steps to reproduce it and the versions of VS Code and Switchboard you’re using.

Before sharing screenshots or logs, read the [privacy and cleanup guide](PRIVACY.md) and remove personal details. Never post sign-in files or tokens.

## Build from source

On Windows x64 with Python 3, Node.js 22+, npm and the .NET Framework 4 C# compiler, run `py -3 build.py`. The script runs the pinned VSCE packager and writes the VSIX to `marketplace`. Install via **Extensions: Install from VSIX...**. Run `node test-remove.js` and `node test-locale.js` from the repository root to exercise the account and language checks with synthetic data.

[MIT license](LICENSE)
