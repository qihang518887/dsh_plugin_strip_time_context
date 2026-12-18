# dsh_plugin_strip_time_context

DeepSeek Harness（DSH）插件：在 DSH 设置页中开关 time-context 时间提醒过滤，并让 DSH 跟随 Windows 系统代理。

## 功能

- **过滤时间提示**：移除 DSH 自动注入到模型输入中的 `time-context` `<system-reminder>` 时间读数。对所有 Agent 和预设（standard、chat、PTC、minimal、Creator、ops-ptc 等）生效；只过滤 `source.kind === 'time-context'` 的消息，不改用户消息、工具结果、运行时上下文、技能目录或系统消息。修改后从下一步开始生效，不重写会话历史。
- **跟随 Windows 系统代理**：每 2 秒读取当前用户的 Windows 手动代理设置（`ProxyEnable` / `ProxyServer`）。系统代理打开且代理端点可连接时，DSH 通过同一代理访问网络；系统代理关闭或端点不可达时自动改为直连；系统代理重新打开后自动恢复走代理。无需重启 DSH。

## 设置入口

DSH 左下角账号菜单 → **设置** → **时间提示与系统代理**（Windows 版界面）。

| 设置项 | 默认 | 说明 |
| --- | --- | --- |
| 过滤时间提示 | 开 | 是否过滤自动注入的 `time-context` 时间提醒 |
| 跟随 Windows 系统代理 | 关 | 是否按 Windows 系统代理开关自动切换 DSH 的代理/直连 |

两项设置都保存在当前 profile 的插件配置中，重启 DSH 后保持。

## 实现说明

`time-context` 不是可开关的独立插件，而是官方预设里的子插件。本插件不改动预设的插件清单，而是在每次 `agent/pre-step` 决策提交前按稳定标记 `source.kind === 'time-context'` 过滤注入的时间读数，因此官方更新不会覆盖它。

DSH 本身只在启动 profile 时安装一次全局 HTTP 代理 dispatcher，运行中不会感知系统代理的开关。本插件的 Host 部分在运行时读取 Windows 系统代理解析出 `http`/`https` 代理，并调用 DSH 安装包自带的 `@deepseek-ai/dsh-http-proxy` 的 `installProxyFromEnvironment` 分层安装代理或直连 dispatcher；关闭“跟随 Windows 系统代理”或卸载插件时恢复启动时的状态。

## 安装

通过 DSH 插件管理器（**插件 → 添加插件**）添加本仓库目录；安装后打开“设置 → 时间提示与系统代理”即可配置。

## 兼容性与限制

- 已在 DSH `0.3.0-rc.4` / Windows 上验证。
- 系统代理跟随仅支持 Windows。读取的是 Windows“设置 → 网络和 Internet → 代理”中的手动代理；`ProxyServer` 支持单一地址和 `http=…;https=…` 分协议写法。
- 仅配置 PAC 脚本（`AutoConfigURL`）或仅配置 SOCKS 代理时不会生效，保持直连；系统 `ProxyOverride` 绕过列表未额外应用（DSH 自带 loopback 绕过）。
- 代理设置作用于 DSH Host 进程及其启动的子进程；不会修改 Windows 系统代理，也不会覆盖拥有独立 dispatcher 的 worker 线程。
- 代理与直连切换的瞬间，正在进行中的请求可能失败一次，下一轮探测后恢复。
- 动态代理依赖 DSH 安装目录中的内部代理库 `@deepseek-ai/dsh-http-proxy`；若未来 DSH 大版本修改该内部接口，可能需要相应调整。
