# Codex Switchboard

[English](README.md) · [隐私和本地数据](PRIVACY.md) · [更新记录](CHANGELOG.md)

使用 Codex Switchboard，你可以在 VS Code 中切换 Codex 账号，窗口重载后继续原来的本地对话。

在资源管理器中打开 **Codex 账号与额度**，就能对比各个账号的套餐和剩余额度。你可以只为当前窗口换一个账号，也可以切换全局账号。单独指定了账号的窗口不受全局切换影响。

**Windows x64** · **简体中文 / English** · **MIT**

本扩展由 [AIZ2201](https://github.com/AIZ2201) 独立开发，与 OpenAI 无隶属关系。命令、通知和额度面板使用 VS Code 的界面语言。

设计参考了 [AgentPool](https://github.com/TranHoaiHung/agent-pool) 的账号优先级设置，以及 [QuotaCrew](https://github.com/erkanpulat/quotacrew-codex-account-switcher) 在 Windows 上监控额度和恢复对话的方式。

## 查看套餐和剩余额度

账号旁的 `Plus`、`Pro` 或 `Free` 来自最近一次 Codex 额度查询。升级后，运行 **Codex: 刷新全部账号额度** 即可更新所有账号的标签。若查询结果未提供可识别的套餐，扩展只显示额度。订阅有效期请在 ChatGPT 的套餐设置中查看。

将鼠标悬停在底部状态栏的 Codex 账号上，也能查看各账号的**剩余**额度和重置时间。周期长度由 Codex 返回。例如，`30 天 0%` 表示 30 天周期的额度已用完，具体重置时间请查看悬浮提示。

下图中账号 A 的 5 小时额度还剩 26%，每周额度还剩 18%。「最近重置 47分」表示距离这两项额度中较早的一次重置还有 47 分钟。

![三个示例账号的 5 小时和每周剩余额度，当前推荐账号 A，账号 C 额度较低](media/overview.zh-CN.png)

*图中为旧版界面的示例数据，未显示套餐标签。账号 A 正在使用，账号 C 已触发低额度提醒。*

## 使用条件与注意事项

- 使用 VS Code 1.95 及以上版本。在受信任的本地项目中安装[官方 Codex 扩展](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt)，通过 ChatGPT 登录并使用文件存储。Windows PowerShell 需允许运行随包脚本，独立模式需要支持目录联接的文件系统，例如 NTFS。
- 当前版本面向 Windows x64。暂不支持远程工作区、WSL 模式或自定义 CLI。
- 从旧版升级时，请先在各配置中禁用或卸载 `local-tools.codex-global-switch`。保留 Codex 账号目录。两个版本共用账号库和命令，旧版无法处理删除后不连续的编号。
- 请仅使用已获授权的账号。**不同账号可以读取共享的本地对话和部分配置。** 若账号间需要严格隔离，请使用不同的 Windows 用户。避免在多个窗口同时向同一对话发送消息。

## 首次切换账号

1. 在 Codex 中登录。展开资源管理器的 **Codex 账号与额度**，首次登录显示为账号 A。
2. 保存文件并结束进行中的对话任务、终端和调试。在跟随全局账号的窗口运行 **Codex: 添加并切换到新账号**，在浏览器登录另一个账号。
3. 点击账号或按 **Ctrl+Alt+Shift+G**。重载后核对状态栏的账号。若显示未确认，请先重试或恢复跟随全局。

| 目标 | 操作 |
| --- | --- |
| 切换全局账号 | 选择全局切换。其余跟随全局的窗口按提示重载，独立窗口保留原账号。 |
| 仅切换当前窗口 | 运行 **Codex: 在当前窗口独立切换账号**。其他窗口的账号保持不变。当前窗口重载后保留原有的 VS Code 配置，可继续本地对话。 |
| 恢复跟随 | 运行 **Codex: 当前窗口恢复跟随全局账号**。完全退出 VS Code 后也会重置原窗口的选择。 |
| 对比额度 | 运行 **Codex: 刷新全部账号额度**，这会为其他账号在本机创建独立登录副本。 |
| 移除已保存的账号 | 先关闭使用目标账号的独立窗口和 CLI，再将全局账号切到其他账号。运行 **Codex: 移除已保存的账号**，选择编号并确认。 |

### 仅切换当前窗口的账号

假设两个窗口都在使用全局账号 A。要让 `api-tests` 单独使用 B，在该窗口中运行 **Codex: 在当前窗口独立切换账号**，选择 B 并确认重载。该窗口会保留原有的 VS Code 配置和本地对话，`web-client` 窗口的账号不变。

![左侧 web-client 跟随全局账号 A，右侧 api-tests 独立使用账号 B](media/switch.zh-CN.png)

*左侧的 `web-client` 跟随全局账号 A；右侧的 `api-tests` 独立使用账号 B。*

## 额度和优先级

每个账号的额度单独计算。扩展会按你设置的优先顺序，推荐第一个额度数据有效且未触发低额度提醒的账号。是否切换由你决定。

- `codexGlobal.refreshMinutes` 默认 5 分钟。设为 0 可关闭定时刷新，启动、切换和手动查询仍可刷新。
- `codexGlobal.lowPercent` 默认 10，设为 0 关闭提醒。
- `codexGlobal.priority` 可填写完整顺序，例如 `["C","A","B"]`。菜单支持将一个账号置顶。移除后其余编号不变，新账号可能复用空编号。

## 常见问题

原窗口模式依赖扩展启动顺序和 VS Code 日志格式。启动顺序无法确认时，可检查日志级别是否为 Info。遇到沙箱提示时，运行 **Codex: 检查独立窗口 Windows 沙箱**，审批模式仍在 Codex 中设置。

## 开发初衷与反馈

我最初写这个插件，是因为自己在同一个项目里也会用到两个账号。平时改代码、做代码审查，我优先用 Plus。需要用 Persistent（持续模式）跑一整套测试时，我会切到 Pro。我想换个账号接着做，不想把项目背景再解释一遍。

欢迎在 [GitHub Issues](https://github.com/AIZ2201/codex-switchboard/issues) 提建议或报告 Bug。如果遇到问题，请尽量附上复现步骤、VS Code 版本和扩展版本，方便我排查。

分享截图或日志前，请先阅读[隐私和清理说明](PRIVACY.md)，遮盖个人信息。请勿上传登录文件或令牌。

## 从源码构建

使用 Python 3、Node.js 22+ 和 npm，在源码目录执行 `py -3 build.py` 即可在 `marketplace` 子目录得到安装包。通过 VS Code 的“从 VSIX 安装”命令安装。

[MIT 许可证](LICENSE)
