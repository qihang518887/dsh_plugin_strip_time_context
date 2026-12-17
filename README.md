# Strip time reminders

Removes DSH's automatic `time-context` reminders — the `<system-reminder>`
blocks beginning with "Time sampled while preparing turn …" — from every
agent in every mode.

## Why this form

`time-context` is not a toggleable plugin. It is a child plugin declared
inside the official presets, so overriding a preset's plugin list freezes the
whole list and breaks on the next DSH update. This plugin instead filters the
injected message at request preparation, keyed by DSH's own stable marker
`source.kind === 'time-context'`. It edits no preset, so official updates
cannot undo it.

## Scope

- Applies to all agents through the `agent/created` event, independent of the
  selected preset (standard, chat, PTC, minimal, Creator, ops-ptc, custom).
- Removes only injected time readings. User messages, tool results, runtime
  context, skill catalogues and system messages are untouched.
- Takes effect for steps after activation; readings already committed to an
  existing session's history are not rewritten.
