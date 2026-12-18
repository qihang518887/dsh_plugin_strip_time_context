# Time reminders & system proxy

Adds a **Time reminders & system proxy** page under DSH Settings with two live
controls:

- **Filter time reminders** — removes DSH's automatic `time-context`
  `<system-reminder>` readings from every agent in every mode. Takes effect on
  the next step.
- **Follow the Windows system proxy** — reads the current user's Windows
  Internet Settings (`ProxyEnable`, `ProxyServer`, `AutoConfigURL`) every two
  seconds. While the system proxy is on and its endpoint accepts connections,
  DSH's global fetch dispatcher routes through that proxy. When the system
  proxy is switched off, or its endpoint is not reachable, requests use a
  direct connection. When the system proxy is switched on again, the next
  check switches back automatically. No DSH restart is needed.

Both settings are stored as live (`volatile`) fields of the plugin row by DSH's
own config editor. The filter reads its switch on every `agent/pre-step`.

## Why this form

`time-context` is a child plugin declared inside the official presets. Instead
of overriding a preset's plugin list (which would freeze it and break on the
next DSH update), this plugin filters the injected message at request
preparation using DSH's stable marker `source.kind === 'time-context'`.

DSH installs its process-wide proxy dispatcher once at profile boot from the
launch environment, so it cannot notice the Windows system proxy being turned
on or off while it runs. This plugin checks the system proxy setting itself
and layers DSH's own `installProxyFromEnvironment` dispatcher when it is on,
and a direct dispatcher when it is off, restoring the boot state when
unloaded or when **Follow the Windows system proxy** is turned off.

## Scope and limits

- The filter covers all agents through `agent/created`, independent of the
  selected preset (standard, chat, PTC, minimal, Creator, ops-ptc, custom).
  It removes only injected time readings; user messages, tool results, runtime
  context, skill catalogues and system messages are untouched. Readings
  already committed to a session's history are not rewritten.
- The system proxy follower is Windows-only. It follows the WinINet manual
  proxy (the setting shown at Windows Settings → Network & Internet → Proxy).
  `ProxyServer` may be one address for all protocols or per-protocol
  `http=…;https=…` entries; SOCKS entries are ignored. A PAC-only
  (`AutoConfigURL`) configuration and WPAD auto-detection are not evaluated, so
  DSH stays direct in those modes. Windows' `ProxyOverride` bypass list is not
  applied beyond DSH's own loopback bypass.
- The proxy follower affects the DSH Host process and child processes it
  starts while a proxy is active. It does not change the Windows system proxy
  and does not reach worker threads with their own undici dispatcher.
- With **Follow the Windows system proxy** on, requests made during the
  sub-second window while the dispatcher policy is changing can still fail;
  the next check switches the route and subsequent requests recover.
