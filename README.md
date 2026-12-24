# Codex Switchboard

Switch between ChatGPT accounts in the Codex extension for VS Code on Windows. Keep most windows on a shared account, or choose a different account for one window without opening another copy of the project.

This is an unofficial companion extension. It has a Chinese user interface. Each account retains its own usage limits.

## Install from source

You need Windows, Windows PowerShell, VS Code 1.95 or later, the official Codex extension (`openai.chatgpt`), and Python 3 for packaging. Use a trusted local workspace with file-based ChatGPT sign-in. In-place switching depends on the Windows Codex executable and extension activation order. Remote SSH, WSL and custom CLI setups are outside the supported workflow.

1. Clone this repository, open PowerShell in its root, and run `py -3 build.py`.
2. In VS Code, run **Extensions: Install from VSIX...** and select `codex-switchboard.vsix`. Reload the window if prompted.
3. Sign in to Codex. In Explorer, open **Codex 账号与额度** to see account slots, remaining quota and reset times.
4. From a window following the global account, run **Codex: 添加并切换到新账号** and complete the browser sign-in. Use only accounts you are authorized to use.

The extension ID remains `local-tools.codex-global-switch` for compatibility with earlier installations.

### How local paths are resolved

The build script reads the files next to itself and writes the VSIX there. You do not need to edit any drive letters or usernames. At runtime the extension locates the Codex executable through VS Code's installed extension directory. It uses the current user's `CODEX_HOME` or falls back to `.codex` in their home directory. Independent homes are created under `%LOCALAPPDATA%\CodexWindowAccounts`.

Windows PowerShell must be allowed to run the bundled `store.ps1` under your organization's policy. Independent mode requires a local filesystem supporting directory junctions, such as NTFS. If startup order cannot be confirmed, keep VS Code logging at Info level and follow the retry or return-to-global prompt before sending messages.

## Choose which windows switch

Save your work and finish any running Codex turns, terminals and debugging sessions before switching. Switching can reload VS Code.

| Action | Command or shortcut |
| --- | --- |
| Choose an account | Codex: 切换账号 |
| Switch to another account | Ctrl+Alt+Shift+G |
| Use a separate account in this window | Codex: 在当前窗口独立切换账号 |
| Rejoin the global account | Codex: 当前窗口恢复跟随全局账号 |
| Update quota snapshots | Codex: 刷新全部账号额度 |
| Diagnose Windows sandbox setup | Codex: 检查独立窗口 Windows 沙箱 |

Other windows following the global account may need to reload after a switch. Independent windows keep their selected account while active. Fully quitting VS Code clears the in-place window selection. Conversation history and some local resources are shared so you can resume work. Avoid running two turns in the same conversation at once. Use separate Windows users if you need private, isolated histories.

## Settings

- `codexGlobal.refreshMinutes` controls how often the foreground window checks the active account. Default 5 minutes. Set to 0 to disable periodic checks.
- `codexGlobal.lowPercent` sets the low-quota warning threshold. Default 10 percent. Set to 0 to disable warnings.
- `codexGlobal.priority` sets the complete preference order, for example `["B", "C", "A"]`. Unlisted accounts follow in the order they were added.

## Local data and privacy

Codex Switchboard reads and updates the active Codex sign-in file. Treat `auth.json` in your Codex home and in independent window homes as sensitive. Saved account backups use Windows DPAPI for the current user (`codex-global-switch.dpapi`). Other processes running as the same Windows user may be able to access this data.

Quota checks use the Codex app server. The quota cache stores percentages, time windows and timestamps. No keys or account files are needed in this repository. Keep sign-in files, vaults, session logs, usage caches and local configuration out of commits and issue reports.

## Local checks

With a recent Node.js version, run the following in PowerShell from the repository root.

```powershell
foreach ($test in 'test.js','test-cancel.js','test-dashboard.js','test-inline.js','test-sandbox.js','test-window.js') {
    node $test
    if ($LASTEXITCODE) { throw "Failed $test" }
}
```

For the two additional conversation checks, pass the path to a compatible Codex executable as the first argument to `node test-resume.js` and `node test-lock.js`. These checks use temporary homes and a loopback mock model provider.
