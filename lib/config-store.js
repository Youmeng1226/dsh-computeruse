/**
 * Config store for dsh-computeruse.
 *
 * The runtime config lives in one small JSON file under the DSH home, so both the tools and
 * the Web settings panel read the same source. Tool execution always reads the current value
 * (never a snapshot taken at load), which is what makes "apply without restart" work.
 *
 * @module dsh-computeruse/config-store
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Directory that holds config, HUD state, logs, and saved screenshots. */
export function computerUseHome() {
  const home = process.env.DSH_HOME && process.env.DSH_HOME.trim() !== '' ? process.env.DSH_HOME : join(homedir(), '.dsh')
  return join(home, 'computeruse')
}

/** @returns {string} absolute path of the runtime config file. */
export function configPath() {
  return join(computerUseHome(), 'config.json')
}

/** Every knob the panel exposes, with the value used before anything is saved. */
export const DEFAULTS = {
  /** Master switch: with `false` the tools stay registered but refuse to run. */
  enabled: true,
  /** Read-only mode: `computer_screen` works, every `computer_act` action is refused. */
  readonly: false,
  /** Rehearse actions: log and show them in the HUD without touching the mouse or keyboard. */
  dryRun: false,
  /** Animate the pointer and jitter press durations. */
  humanize: true,
  /** Capture the screen after every action unless the call overrides it. */
  observeByDefault: true,
  /** Default downscale for captures (0.1–1). */
  defaultScale: 0.5,
  /** Encoder for auto-captured frames. */
  format: 'png',
  /** JPEG quality when `format` is `jpeg`. */
  jpegQuality: 82,
  /** Longest edge of a captured frame, in pixels. */
  maxViewEdge: 1600,
  /** Move the pointer to the target before pressing (hover menus need this). */
  moveBeforeClick: true,
  /** Restore the previous clipboard text after a paste. */
  restoreClipboard: true,
  /** Minimum pause between two actions, in milliseconds. */
  actionDelayMs: 120,
  /** Append every executed action to `actions.jsonl`. */
  logActions: true,
  /** Keep the screenshot folder from growing without bound. */
  shots: {
    /** Delete older frames automatically after each saved capture. */
    autoClean: true,
    /** How many of the newest frames to keep. */
    keepCount: 200,
    /** Also delete frames older than this many hours (0 disables the age rule). */
    keepHours: 0,
  },
  /** Screen overlay showing what the agent is doing. */
  hud: {
    enabled: true,
    position: 'top-center',
    fontSize: 15,
    opacity: 0.94,
    width: 880,
    /** Keep the last line on screen for a moment after the action finishes. */
    lingerMs: 2500,
  },
}

/** Merge plain objects one level deep for the nested `hud` / `shots` blocks. */
function merge(base, patch) {
  const next = { ...base }
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === null || value === undefined) continue
    if ((key === 'hud' || key === 'shots') && typeof value === 'object') {
      next[key] = { ...base[key], ...value }
      continue
    }
    next[key] = value
  }
  return next
}

/** Clamp numeric fields into their supported ranges after a load or patch. */
function normalize(config) {
  const bounded = (value, low, high, fallback) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback
  return {
    ...config,
    defaultScale: bounded(config.defaultScale, 0.1, 1, DEFAULTS.defaultScale),
    jpegQuality: Math.round(bounded(config.jpegQuality, 40, 95, DEFAULTS.jpegQuality)),
    maxViewEdge: Math.round(bounded(config.maxViewEdge, 600, 4000, DEFAULTS.maxViewEdge)),
    actionDelayMs: Math.round(bounded(config.actionDelayMs, 0, 3000, DEFAULTS.actionDelayMs)),
    shots: {
      ...config.shots,
      autoClean: config.shots?.autoClean !== false,
      keepCount: Math.round(bounded(config.shots?.keepCount, 1, 5000, DEFAULTS.shots.keepCount)),
      keepHours: Math.round(bounded(config.shots?.keepHours, 0, 720, DEFAULTS.shots.keepHours)),
    },
    hud: {
      ...config.hud,
      position: ['top-center', 'top-left', 'bottom-center', 'bottom-left'].includes(config.hud.position)
        ? config.hud.position
        : DEFAULTS.hud.position,
      fontSize: Math.round(bounded(config.hud.fontSize, 10, 28, DEFAULTS.hud.fontSize)),
      opacity: bounded(config.hud.opacity, 0.3, 1, DEFAULTS.hud.opacity),
      width: Math.round(bounded(config.hud.width, 420, 1800, DEFAULTS.hud.width)),
      lingerMs: Math.round(bounded(config.hud.lingerMs, 400, 15000, DEFAULTS.hud.lingerMs)),
    },
  }
}

/**
 * Create the shared config store.
 * @returns {{load: Function, get: Function, update: Function, replace: Function, reset: Function, subscribe: Function}}
 */
export function createConfigStore() {
  let current = normalize({ ...DEFAULTS })
  const listeners = new Set()
  let loaded = false

  /** @returns {Promise<Record<string, any>>} the on-disk config merged over the defaults. */
  async function load() {
    if (loaded) return current
    try {
      const raw = await readFile(configPath(), 'utf8')
      const parsed = JSON.parse(raw)
      current = normalize(merge(DEFAULTS, parsed))
    } catch {
      current = normalize({ ...DEFAULTS })
    }
    loaded = true
    return current
  }

  /** @returns {Record<string, any>} the live config object (read-only by convention). */
  function get() {
    return current
  }

  /** Notify subscribers; failures here must never break a tool call. */
  function emit() {
    for (const listener of listeners) {
      try {
        listener(current)
      } catch {
        void 0
      }
    }
  }

  /** @param {(config: Record<string, any>) => void} listener - called after every change. */
  function subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  /** Persist the current value, creating the directory on first write. */
  async function persist() {
    const file = configPath()
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, `${JSON.stringify(current, null, 2)}\n`, 'utf8')
  }

  /**
   * Merge a patch into the config and persist it.
   * @param {Record<string, any>} patch - partial config.
   * @returns {Promise<Record<string, any>>} the new config.
   */
  async function update(patch) {
    await load()
    current = normalize(merge(current, patch))
    await persist()
    emit()
    return current
  }

  /** @returns {Promise<Record<string, any>>} the defaults, persisted. */
  async function reset() {
    current = normalize({ ...DEFAULTS })
    await persist()
    emit()
    return current
  }

  return { load, get, update, reset, subscribe }
}
