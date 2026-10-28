/**
 * Screen overlay ("HUD") that tells the user what the agent is doing right now.
 *
 * The host runtime is a plain Node child process, so Electron windows are unavailable here.
 * The overlay is therefore a small PowerShell WinForms form: borderless, click-through,
 * always-on-top, never focusable — driven by a JSON state file this module writes, so updates
 * cost one small file write and no IPC.
 *
 * @module dsh-computeruse/hud
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { computerUseHome } from './config-store.js'

const HERE = dirname(fileURLToPath(import.meta.url))
/** Absolute path of the PowerShell overlay script shipped with the plugin. */
export const OVERLAY_SCRIPT = join(HERE, '..', 'scripts', 'hud-overlay.ps1')

const PS = process.env.SystemRoot
  ? join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  : 'powershell.exe'

/** Where the overlay reads its current line. */
export function hudStatePath() {
  return join(computerUseHome(), 'hud-state.json')
}

/** Where the running overlay records its pid so a later start can replace it. */
export function hudPidPath() {
  return join(computerUseHome(), 'hud.pid')
}

/**
 * Owns one overlay process for the lifetime of the plugin.
 * @param {() => Record<string, any>} getConfig - reads the live config (for hud.* settings).
 * @returns {Record<string, any>} the overlay controller.
 */
export function createHud(getConfig) {
  let child
  let starting
  let lastWrite = 0
  let lingerTimer
  let hidden = true

  function settings() {
    const config = getConfig()
    return config.hud ?? {}
  }

  /** Kill a leftover overlay from a previous plugin generation. */
  async function killStale() {
    try {
      const raw = await readFile(hudPidPath(), 'utf8')
      const pid = Number.parseInt(raw.trim(), 10)
      if (Number.isFinite(pid) && pid > 0) {
        try {
          process.kill(pid)
        } catch {
          void 0
        }
      }
    } catch {
      void 0
    }
    await rm(hudPidPath(), { force: true }).catch(() => {})
  }

  /** Start the overlay if it is not running and the HUD is enabled. */
  async function ensureStarted() {
    if (child !== undefined && child.exitCode === null) return
    if (starting !== undefined) return starting
    const config = settings()
    if (config.enabled === false) return
    if (!existsSync(OVERLAY_SCRIPT)) return
    starting = (async () => {
      await killStale()
      await mkdir(computerUseHome(), { recursive: true })
      const stateFile = hudStatePath()
      await writeFile(stateFile, JSON.stringify({ text: '', visible: false }), 'utf8')
      const args = [
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-File',
        OVERLAY_SCRIPT,
        '-StateFile',
        stateFile,
        '-Width',
        String(config.width ?? 880),
        '-FontSize',
        String(config.fontSize ?? 15),
        '-Opacity',
        String(config.opacity ?? 0.94),
        '-Position',
        String(config.position ?? 'top-center'),
      ]
      try {
        child = spawn(PS, args, { windowsHide: true, stdio: 'ignore', detached: false })
        child.on('error', () => {
          child = undefined
        })
        child.on('exit', () => {
          child = undefined
        })
        if (child.pid !== undefined) await writeFile(hudPidPath(), String(child.pid), 'utf8').catch(() => {})
      } catch {
        child = undefined
      }
    })()
    try {
      await starting
    } finally {
      starting = undefined
    }
  }

  /**
   * Write one state line for the overlay.
   * @param {{text: string, level?: 'info'|'action'|'error'|'done', visible?: boolean}} state - line to show.
   */
  async function paint(state) {
    const config = settings()
    if (config.enabled === false) return
    const now = Date.now()
    // Coalesce bursts: the overlay polls at ~8 Hz, writing faster only burns IO.
    if (now - lastWrite < 60 && state.visible !== false) return
    lastWrite = now
    try {
      await mkdir(computerUseHome(), { recursive: true })
      await writeFile(
        hudStatePath(),
        JSON.stringify({
          text: String(state.text ?? '').slice(0, 400),
          level: state.level ?? 'info',
          visible: state.visible !== false,
        }),
        'utf8',
      )
    } catch {
      void 0
    }
  }

  /**
   * Show "the agent is doing X now".
   * @param {string} text - one short line.
   * @param {'info'|'action'|'error'} [level] - badge color.
   */
  async function busy(text, level = 'action') {
    if (lingerTimer !== undefined) {
      clearTimeout(lingerTimer)
      lingerTimer = undefined
    }
    hidden = false
    await ensureStarted()
    await paint({ text, level, visible: true })
  }

  /**
   * Show a completion line, then fade out after the configured linger time.
   * @param {string} text - result summary.
   * @param {'info'|'error'} [level] - badge color.
   */
  async function settle(text, level = 'done') {
    await busy(text, level)
    const linger = Number(settings().lingerMs ?? 2500)
    if (lingerTimer !== undefined) clearTimeout(lingerTimer)
    lingerTimer = setTimeout(() => {
      lingerTimer = undefined
      void hide()
    }, Math.max(400, linger))
    lingerTimer.unref?.()
  }

  /** Hide the strip without stopping the process. */
  async function hide() {
    if (hidden) return
    hidden = true
    await paint({ text: '', visible: false })
  }

  /** Stop the overlay entirely (plugin dispose). */
  async function stop() {
    if (lingerTimer !== undefined) {
      clearTimeout(lingerTimer)
      lingerTimer = undefined
    }
    try {
      await paint({ text: '', visible: false })
    } catch {
      void 0
    }
    if (child !== undefined && child.exitCode === null) {
      try {
        child.kill()
      } catch {
        void 0
      }
    }
    child = undefined
    await killStale()
  }

  /** Restart the overlay so width/font/position changes apply. */
  async function restart() {
    const wasHidden = hidden
    if (child !== undefined && child.exitCode === null) {
      try {
        child.kill()
      } catch {
        void 0
      }
      child = undefined
    }
    hidden = wasHidden
    if (wasHidden === false) await ensureStarted()
  }

  return { busy, settle, hide, stop, restart, paint, ensureStarted, statePath: () => hudStatePath() }
}
