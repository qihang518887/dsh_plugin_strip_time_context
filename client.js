/**
 * Browser half of @local/strip-time-context: one Settings page that edits the
 * plugin's live Config fields through DSH's shared configForms service.
 *
 * The page is a `settings.section` contribution, so it appears in the Settings
 * navigation as its own page. It renders with plain React elements and theme
 * tokens only; it never imports a Harness Client package.
 */

window.__ModuleLoader__.load({
  id: '@local/strip-time-context',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'settings.stripTimeContext'
    const PAGE_ID = 'strip-time-context'
    /** Settings namespace = profile entry id of this plugin. */
    const SETTINGS_NS = 'strip-time-context'

    const zh = {
      nav: '时间提示与系统代理',
      title: '时间提示与系统代理',
      intro: '控制 DSH 是否过滤自动注入的时间提醒，以及是否跟随 Windows 系统代理。',
      stripTitle: '过滤时间提示',
      stripDescription: '开启后不再把 DSH 自动注入的 time-context 时间提醒发给模型。修改立即生效，仅影响之后的步骤。',
      proxyTitle: '跟随 Windows 系统代理',
      proxyDescription: '开启后读取系统的代理开关与代理服务器：系统代理打开时，DSH 自动通过同一代理访问网络；系统代理关闭时，DSH 自动改为直连；再次打开后自动恢复走代理，无需重启 DSH。',
      proxyHint: '每 2 秒检查一次。仅跟随 Windows 手动代理设置（ProxyEnable / ProxyServer）；仅配置 PAC 脚本或 SOCKS 代理时不生效，会保持直连。',
      writeFailed: '保存失败，设置未改变',
      loading: '正在读取设置…',
      readOnly: '当前配置不可写',
      unavailable: '设置暂时不可用',
    }

    const en = {
      nav: 'Time reminders & system proxy',
      title: 'Time reminders & system proxy',
      intro: 'Control whether DSH filters injected time reminders and whether it follows the Windows system proxy.',
      stripTitle: 'Filter time reminders',
      stripDescription: 'When on, the time-context reminder DSH injects automatically is no longer sent to the model. Takes effect immediately for later steps.',
      proxyTitle: 'Follow the Windows system proxy',
      proxyDescription: 'When on, reads the system proxy switch and server: DSH uses the same proxy while the system proxy is on, connects directly while it is off, and switches back automatically when it is turned on again. No restart needed.',
      proxyHint: 'Checked every 2 seconds. Follows the Windows manual proxy setting (ProxyEnable / ProxyServer); PAC-only scripts and SOCKS-only proxies are not supported and stay direct.',
      writeFailed: 'Could not save; the setting is unchanged',
      loading: 'Reading settings…',
      readOnly: 'This configuration is read-only',
      unavailable: 'Settings are unavailable',
    }

    const styles = {
      page: {
        display: 'flex', flexDirection: 'column', gap: '14px', padding: '4px 0 24px',
        color: 'var(--dsw-alias-label-primary, inherit)', maxWidth: '720px',
      },
      heading: { margin: 0, fontSize: '20px', lineHeight: '28px', fontWeight: 600 },
      intro: { margin: '6px 0 0', fontSize: '13px', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary, rgba(127,127,127,0.85))' },
      card: {
        border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.2))', borderRadius: '12px',
        padding: '16px 18px', background: 'var(--dsw-alias-bg-layer-1, transparent)',
        display: 'flex', flexDirection: 'column', gap: '10px',
      },
      row: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '24px' },
      title: { fontSize: '14px', lineHeight: '20px', fontWeight: 600 },
      description: { marginTop: '4px', fontSize: '12.5px', lineHeight: '19px', color: 'var(--dsw-alias-label-secondary, rgba(127,127,127,0.85))' },
      hint: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, rgba(127,127,127,0.85))' },
      notice: { fontSize: '12.5px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, rgba(127,127,127,0.85))' },
      error: { fontSize: '12.5px', lineHeight: '18px', color: 'var(--dsw-alias-state-error-primary, #c0392b)' },
    }

    function Toggle({ checked, disabled, label, onChange }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked,
        'aria-label': label,
        disabled,
        onClick: () => { if (!disabled) onChange(!checked) },
        style: {
          boxSizing: 'border-box', position: 'relative', flex: '0 0 auto', width: '36px', height: '20px',
          padding: '2px', border: 0, borderRadius: '999px',
          background: checked ? 'var(--dsw-alias-brand-primary, #2f6fed)' : 'var(--dsw-alias-border-l3, rgba(127,127,127,0.35))',
          cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1,
        },
      }, h('span', {
        style: {
          display: 'block', width: '16px', height: '16px', borderRadius: '50%',
          background: checked
            ? 'var(--dsw-alias-label-primary-foreground, #ffffff)'
            : 'var(--dsw-alias-switch-thumb, var(--dsw-alias-label-primary-foreground, #ffffff))',
          transform: checked ? 'translateX(16px)' : 'none', transition: 'transform 120ms ease',
        },
      }))
    }

    function SettingsPage(props) {
      const { useSettings, setField, t } = props
      const snapshot = useSettings((value) => value)
      const value = snapshot?.value
      const ready = snapshot?.status === 'ready' && value !== undefined && snapshot.writable === true
      const [busyField, setBusyField] = React.useState(null)
      const [failed, setFailed] = React.useState(false)

      const applyField = async (field, next) => {
        setBusyField(field)
        setFailed(false)
        let ok = false
        try {
          ok = await setField(field, next)
        } catch (_error) {
          // A transport failure leaves the accepted value in place; reported below.
        }
        setBusyField(null)
        if (!ok) setFailed(true)
      }

      return h('div', { style: styles.page },
        h('div', null,
          h('h2', { style: styles.heading }, t('title')),
          h('p', { style: styles.intro }, t('intro')),
        ),
        snapshot?.status === 'loading' && h('p', { style: styles.notice, role: 'status' }, t('loading')),
        snapshot?.status === 'unavailable' && h('p', { style: styles.notice, role: 'status' }, t('unavailable')),
        snapshot?.status === 'ready' && snapshot.writable !== true && h('p', { style: styles.notice, role: 'status' }, t('readOnly')),
        h('section', { style: styles.card },
          h('div', { style: styles.row },
            h('div', null,
              h('div', { style: styles.title }, t('stripTitle')),
              h('div', { style: styles.description }, t('stripDescription')),
            ),
            h(Toggle, {
              checked: value?.stripTimeContext !== false,
              disabled: !ready || busyField !== null,
              label: t('stripTitle'),
              onChange: (next) => { void applyField('stripTimeContext', next) },
            }),
          ),
        ),
        h('section', { style: styles.card },
          h('div', { style: styles.row },
            h('div', null,
              h('div', { style: styles.title }, t('proxyTitle')),
              h('div', { style: styles.description }, t('proxyDescription')),
            ),
            h(Toggle, {
              checked: value?.proxyEnabled === true,
              disabled: !ready || busyField !== null,
              label: t('proxyTitle'),
              onChange: (next) => { void applyField('proxyEnabled', next) },
            }),
          ),
          h('div', { style: styles.hint }, t('proxyHint')),
        ),
        failed ? h('p', { style: styles.error, role: 'alert' }, t('writeFailed')) : null,
      )
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'strip-time-context: settings locale')
        const form = ctx.configForms.get(SETTINGS_NS)
        const face = () => ({
          hooks: { settings: form },
          setField: (field, value) => form.set(field, value),
        })
        ctx.effect(() => ctx.configForms.whileServed([SETTINGS_NS], () => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: PAGE_ID,
          order: 90,
          label: () => t('nav'),
          locale: NS,
          inject: face,
        }, SettingsPage))), 'strip-time-context: settings page')
      },
    }
  },
})
