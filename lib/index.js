/**
 * dsh-computeruse — host plugin that gives the model eyes and hands on the real desktop.
 *
 * Pieces:
 * - `computer_screen` / `computer_act`: capture and human-style input, straight to Win32.
 * - a config store (`~/.dsh/computeruse/config.json`) the Web panel edits live.
 * - a click-through HUD overlay that narrates what the agent is doing.
 * - `/computeruse/*` HTTP endpoints for the Web panel.
 * - a system-prompt section teaching the look → act → look loop.
 *
 * @module dsh-computeruse
 */
import { createTools } from './tools.js'
import { isSupported, win32 } from './native.js'
import { PROMPT_SECTION } from './prompt.js'
import { createConfigStore } from './config-store.js'
import { createHud } from './hud.js'
import { createActivity } from './activity.js'
import { installRoutes } from './routes.js'

/** Plugin name as mounted by the profile loader. */
export const name = 'computeruse'

/** Services that must exist before the tools can register. */
export const inject = ['tools']

/** Boot-time switches from `cordis.patch.yml` (runtime behavior lives in config.json). */
export const DEFAULT_CONFIG = {
  /** Register the tools at all. */
  enabled: true,
  /** Order of the prompt section inside the assembled system prompt. */
  promptOrder: 4500,
}

/**
 * Register the computer-use surface on a plugin context.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context providing `tools`.
 * @param {Partial<typeof DEFAULT_CONFIG>} [config] - boot configuration.
 */
export function apply(ctx, config = DEFAULT_CONFIG) {
  const boot = { ...DEFAULT_CONFIG, ...(config ?? {}) }
  if (boot.enabled === false) {
    ctx.logger?.info?.('[computeruse] disabled by configuration')
    return
  }
  if (!isSupported()) {
    ctx.logger?.warn?.('[computeruse] this build only drives a Windows desktop; no tools registered')
    return
  }

  try {
    // Touch the FFI surface once at load time so a broken runtime fails loudly here, in the
    // log, instead of on the first click.
    win32().ensureDpiAware()
  } catch (error) {
    ctx.logger?.warn?.(`[computeruse] native layer unavailable: ${error.message}`)
    return
  }

  const store = createConfigStore()
  const hud = createHud(() => store.get())
  const activity = createActivity({ enabled: () => store.get().logActions !== false })

  // Load persisted settings in the background; tool calls fall back to the defaults until the
  // read completes (milliseconds) and always read the store, never a snapshot.
  const ready = store
    .load()
    .catch(() => {})
    .then(() => {
      const settings = store.get()
      ctx.logger?.info?.(
        '[computeruse] settings loaded (hud=%s, humanize=%s, readonly=%s, dryRun=%s)',
        settings.hud?.enabled,
        settings.humanize,
        settings.readonly,
        settings.dryRun,
      )
      if (settings.hud?.enabled !== false) {
        setTimeout(() => {
          void hud.ensureStarted().catch(() => {})
        }, 1200).unref?.()
      }
    })

  let tools
  try {
    tools = createTools(ctx, { store, hud, activity })
  } catch (error) {
    ctx.logger?.warn?.(`[computeruse] tool registration failed: ${error.message}`)
    return
  }

  const disposers = tools.map((definition) => ctx.tools.register(definition))
  ctx.logger?.info?.('[computeruse] registered %s', tools.map((tool) => tool.name).join(', '))

  ctx.inject(['systemPrompt'], (scoped) => {
    scoped.systemPrompt.section({
      name: 'computeruse',
      order: boot.promptOrder,
      text: PROMPT_SECTION,
      interpolate: false,
    })
  })

  // The Web panel (and anything else on the same origin) talks to /computeruse/*.
  ctx.inject(['webServer'], (host) => {
    const dispose = installRoutes(host.webServer, { store, hud, activity })
    ctx.effect?.(() => () => dispose?.(), 'dsh-computeruse: http routes')
  })

  ctx.on?.('dispose', () => {
    void ready
    void hud.stop().catch(() => {})
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        void 0
      }
    }
  })
}
