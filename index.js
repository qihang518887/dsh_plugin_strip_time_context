/**
 * Strip injected time-context reminders from every Agent's model input.
 *
 * How it works:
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
 *
 * Nothing touches preset composition, so DSH updates cannot overwrite this.
 * It is scoped by the Agent event carrier, so it covers every mode that is
 * actually used (standard, chat, PTC, minimal, Creator/cordis, ops-ptc, ...).
 */

const SOURCE_KIND = 'time-context'

function stripTimeContext(decision) {
  if (decision.kind === 'reject') return decision
  const messages = decision.messages
  if (!messages.some((message) => message.source?.kind === SOURCE_KIND)) return decision
  return {
    ...decision,
    messages: messages.filter((message) => message.source?.kind !== SOURCE_KIND),
  }
}

export function apply(ctx) {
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
        async (_payload, next) => stripTimeContext(await next()),
        { prepend: true },
      )
      return () => {
        off()
        agentDisposers.delete(agent)
      }
    })
    agentDisposers.set(agent, dispose)
  })

  return () => {
    offCreated()
    for (const dispose of agentDisposers.values()) dispose()
    agentDisposers.clear()
  }
}
