/**
 * Strip injected time-context reminders from every Agent's model input, and
 * optionally follow a local HTTP(S) proxy.
 *
 * Time-context filter:
 *  - `@deepseek-ai/dsh-time-context` appends its `<system-reminder>` reading
 *    inside the `agent/pre-step` waterfall, from the preset's scoped context,
 *    using `{ prepend: true }`.
 *  - Cordis waterfalls run outermost-first and unwind innermost-to-outermost.
 *    By attaching our own prepended listener to the *Agent's* scoped context
 *    at `agent/created`, we register after the preset listener, so we are the
 *    outermost wrapper. Our post-`next()` code therefore sees the final
 *    decision with the time reading appended, and can remove it before it is
 *    committed to the session or sent to the model.
 *  - The message is identified by `source.kind === 'time-context'`, the stable
 *    source kind DSH uses in its own persistence schema and upgrade guides.
 *  - The filter is read on every step from the live config, so the setting
 *    takes effect immediately without remounting the plugin.
 *
 * System proxy follower (Windows):
 *  - DSH resolves its global undici dispatcher once at profile boot from the
 *    launch environment, so it cannot follow the Windows system proxy switch
 *    while it is running.
 *  - Every two seconds this plugin reads the current user's Internet Settings
 *    (ProxyEnable and ProxyServer). When the system proxy is on and its
 *    endpoint accepts a TCP connection, it layers DSH's own
 *    `installProxyFromEnvironment` dispatcher with that proxy. When the system
 *    proxy is switched off, or the endpoint is not reachable, it layers a
 *    direct dispatcher instead. The next tick switches back when the system
 *    proxy returns.
 */

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// A profile-linked plugin outside the profile directory is not covered by
// DSH's runtime package resolution, so load the installation's own copies of
// schemastery and the proxy library by absolute file URL.
function findInstallRoot() {
  const candidates = []
  if (process.env.DSH_INSTALL_DIR) candidates.push(path.resolve(process.env.DSH_INSTALL_DIR, '..'))
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai'))
    candidates.push(path.join(process.resourcesPath, 'app', 'dsh', 'node_modules', '@deepseek-ai'))
  }
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'schemastery', 'lib', 'index.mjs'))) return candidate
  }
  throw new Error('strip-time-context: cannot locate the DSH installation packages')
}

const installRoot = findInstallRoot()
const z = (await import(pathToFileURL(path.join(installRoot, 'schemastery', 'lib', 'index.mjs')).href)).default
const proxyLibUrl = pathToFileURL(path.join(installRoot, 'dsh-http-proxy', 'lib', 'index.js')).href

const SOURCE_KIND = 'time-context'
const PROBE_INTERVAL_MS = 2000
const PROBE_TIMEOUT_MS = 800
const INTERNET_SETTINGS_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
const DIRECT_ROUTE = Object.freeze({ key: 'direct' })

/** Plugin name used by Loader diagnostics. */
export const name = 'strip-time-context'

/**
 * Live settings. Every field is volatile: the settings page writes it through
 * DSH's config editor while this plugin instance keeps running.
 */
export const Config = z.object({
  /** Remove injected time-context reminders from the model input. */
  stripTimeContext: z.boolean().default(true).volatile(),
  /** Follow the Windows system proxy: use it when enabled and reachable, connect directly otherwise. */
  proxyEnabled: z.boolean().default(false).volatile(),
})

function stripTimeContext(decision) {
  if (decision.kind === 'reject') return decision
  const messages = decision.messages
  if (!messages.some((message) => message.source?.kind === SOURCE_KIND)) return decision
  return {
    ...decision,
    messages: messages.filter((message) => message.source?.kind !== SOURCE_KIND),
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/** Parse the configured proxy address, accepting only http(s) URLs. */
function parseProxyUrl(raw) {
  let url
  try {
    url = new URL(String(raw ?? '').trim())
  } catch {
    return undefined
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  if (url.hostname === '') return undefined
  return url
}

/**
 * Parse the ProxyServer value Windows stores: either one address for every
 * protocol or semicolon-separated `protocol=address` entries.
 * @param raw - the ProxyServer registry value.
 * @returns normalized http/https proxy URLs; undefined for unsupported schemes.
 */
export function parseWindowsProxyServer(raw) {
  const protocols = new Map()
  let common
  for (const part of String(raw ?? '').split(';')) {
    const piece = part.trim()
    if (piece === '') continue
    const eq = piece.indexOf('=')
    if (eq > 0 && /^[a-z][a-z0-9+.-]*$/i.test(piece.slice(0, eq))) {
      protocols.set(piece.slice(0, eq).toLowerCase(), piece.slice(eq + 1).trim())
    } else {
      common = piece
    }
  }
  const clean = (value) => {
    if (value === undefined || value === '') return undefined
    const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`
    return parseProxyUrl(candidate) === undefined ? undefined : candidate
  }
  return {
    httpProxy: clean(protocols.get('http') ?? common),
    httpsProxy: clean(protocols.get('https') ?? common ?? protocols.get('http')),
  }
}

/**
 * Read the proxy switch and server from `reg query` output of the current
 * user's Internet Settings.
 * @param output - `reg query` stdout.
 * @returns the enabled flag, parsed http/https proxies, and whether a PAC URL is set.
 */
export function parseWindowsProxySettings(output) {
  const values = new Map()
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const match = /^\s+(\S+)\s+(REG_\w+)\s+(.*)$/.exec(line)
    if (match !== null) values.set(match[1], { type: match[2], value: match[3].trim() })
  }
  const rawPac = values.get('AutoConfigURL')?.value ?? ''
  const pac = rawPac !== ''
  const enable = values.get('ProxyEnable')
  if (enable === undefined) return { enabled: false, httpProxy: undefined, httpsProxy: undefined, pac }
  const enabled = enable.type === 'REG_DWORD'
    ? Number.parseInt(enable.value, 16) !== 0
    : enable.value !== '' && enable.value !== '0'
  if (!enabled) return { enabled: false, httpProxy: undefined, httpsProxy: undefined, pac }
  const { httpProxy, httpsProxy } = parseWindowsProxyServer(values.get('ProxyServer')?.value ?? '')
  return { enabled: true, httpProxy, httpsProxy, pac }
}

/** Read the current user's Windows Internet Settings from the registry. */
function queryWindowsInternetSettings() {
  return new Promise((resolve, reject) => {
    const regExe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
    execFile(regExe, ['query', INTERNET_SETTINGS_KEY], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 2000,
      maxBuffer: 64 * 1024,
    }, (error, stdout) => {
      if (error !== null) reject(error)
      else resolve(stdout)
    })
  })
}

/** Resolve true when the proxy endpoint accepts a TCP connection. */
function probeProxy(url) {
  return new Promise((resolve) => {
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
    const socket = net.connect({ host, port })
    let settled = false
    const finish = (ok) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(PROBE_TIMEOUT_MS, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

/**
 * @param ctx - Cordis plugin context.
 * @param config - live settings refs.
 */
export function apply(ctx, config) {
  const agentDisposers = new Map()

  // `agent/created` is a serial, scope-filtered event; a Host listener receives
  // it for every agent. Registering on `agent.ctx` scopes the effect to that
  // agent, so the listener is disposed automatically when the agent leaves.
  // Unloading this plugin does NOT dispose registrations on another context,
  // so keep each disposer here as well and release them on our own teardown.
  const offCreated = ctx.on('agent/created', ({ agent }) => {
    const dispose = agent.ctx.effect(() => {
      const off = agent.ctx.on(
        'agent/pre-step',
        async (_payload, next) => {
          const decision = await next()
          if (!config.stripTimeContext.get()) return decision
          return stripTimeContext(decision)
        },
        { prepend: true },
      )
      return () => {
        off()
        agentDisposers.delete(agent)
      }
    })
    agentDisposers.set(agent, dispose)
  })

  let stopped = false
  let timer
  let ticking
  // Active dispatcher layer installed by this plugin: { key, dispose }.
  let active
  let proxyLib
  let proxyLibWarned = false
  let monitorWarned = false
  let platformWarned = false
  let readWarned = false
  let pacWarned = false
  let unsupportedWarned = false

  const report = (message) => {
    ctx.logger?.warn?.(`strip-time-context: ${message}`)
  }

  const loadProxyLib = async () => {
    if (proxyLib === undefined) {
      proxyLib = await import(proxyLibUrl)
    }
    return proxyLib
  }

  /** Replace our dispatcher layer with the requested route. */
  const switchTo = async (route) => {
    if (active !== undefined && active.key === route.key) return
    const previous = active
    active = undefined
    if (previous !== undefined) {
      try {
        await previous.dispose()
      } catch (error) {
        report(`failed to restore the previous proxy layer: ${errorMessage(error)}`)
      }
    }
    if (stopped) return

    let lib
    try {
      lib = await loadProxyLib()
    } catch (error) {
      if (!proxyLibWarned) {
        proxyLibWarned = true
        report(`proxy support is unavailable in this DSH version: ${errorMessage(error)}`)
      }
      return
    }
    if (stopped) return

    const env = route.key === 'direct'
      ? { get: () => undefined }
      : {
          get: (name) => {
            if (name === 'http_proxy' || name === 'HTTP_PROXY') {
              return route.httpProxy === undefined ? undefined : { value: route.httpProxy }
            }
            if (name === 'https_proxy' || name === 'HTTPS_PROXY') {
              return route.httpsProxy === undefined ? undefined : { value: route.httpsProxy }
            }
            return undefined
          },
        }
    let dispose
    try {
      dispose = await lib.installProxyFromEnvironment(env, (message) => {
        report(message)
      })
    } catch (error) {
      report(`failed to install the proxy dispatcher: ${errorMessage(error)}`)
      return
    }
    if (stopped) {
      try {
        await dispose()
      } catch (error) {
        report(`failed to release the proxy dispatcher: ${errorMessage(error)}`)
      }
      return
    }
    active = { key: route.key, dispose }
  }

  const tick = async () => {
    if (stopped) return
    if (!config.proxyEnabled.get()) {
      await switchTo(DIRECT_ROUTE)
      return
    }
    if (process.platform !== 'win32') {
      if (!platformWarned) {
        platformWarned = true
        report('following the Windows system proxy is only supported on Windows; connecting directly')
      }
      await switchTo(DIRECT_ROUTE)
      return
    }
    let output
    try {
      output = await queryWindowsInternetSettings()
    } catch (error) {
      if (!readWarned) {
        readWarned = true
        report(`cannot read the Windows system proxy settings: ${errorMessage(error)}`)
      }
      await switchTo(DIRECT_ROUTE)
      return
    }
    readWarned = false
    const system = parseWindowsProxySettings(output)
    if (!system.enabled) {
      if (system.pac) {
        if (!pacWarned) {
          pacWarned = true
          report('the system proxy uses a PAC script, which is not supported; connecting directly')
        }
      } else {
        pacWarned = false
      }
      await switchTo(DIRECT_ROUTE)
      return
    }
    pacWarned = false
    if (system.httpProxy === undefined && system.httpsProxy === undefined) {
      if (!unsupportedWarned) {
        unsupportedWarned = true
        report('the system proxy has no supported http/https server; connecting directly')
      }
      await switchTo(DIRECT_ROUTE)
      return
    }
    unsupportedWarned = false
    const reachable = await probeProxy(new URL(system.httpsProxy ?? system.httpProxy))
    if (stopped) return
    if (reachable) {
      await switchTo({
        key: `proxy|${system.httpProxy ?? ''}|${system.httpsProxy ?? ''}`,
        httpProxy: system.httpProxy,
        httpsProxy: system.httpsProxy,
      })
    } else {
      await switchTo(DIRECT_ROUTE)
    }
  }

  const maybeTick = () => {
    if (stopped || ticking !== undefined) return
    ticking = tick()
      .catch((error) => {
        if (!monitorWarned) {
          monitorWarned = true
          report(`proxy monitor error: ${errorMessage(error)}`)
        }
      })
      .finally(() => {
        ticking = undefined
      })
  }

  maybeTick()
  timer = setInterval(maybeTick, PROBE_INTERVAL_MS)
  timer.unref?.()

  return async () => {
    stopped = true
    offCreated()
    if (timer !== undefined) clearInterval(timer)
    for (const dispose of agentDisposers.values()) dispose()
    agentDisposers.clear()
    if (ticking !== undefined) await ticking.catch(() => {})
    const last = active
    active = undefined
    if (last !== undefined) {
      try {
        await last.dispose()
      } catch (error) {
        report(`failed to release the proxy dispatcher: ${errorMessage(error)}`)
      }
    }
  }
}
