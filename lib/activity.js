/**
 * Action activity feed: the in-memory "what is the agent doing now" state the Web panel polls,
 * plus an optional append-only JSONL trail on disk.
 *
 * @module dsh-computeruse/activity
 */
import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { computerUseHome } from './config-store.js'

/** Keep the ring small: the panel only renders the tail. */
const LIMIT = 120

/**
 * @param {{enabled: () => boolean}} options - `enabled` decides whether entries reach disk.
 */
export function createActivity(options) {
  const entries = []
  let current

  /** @param {Record<string, any>} value - push into the ring, newest last. */
  function remember(value) {
    entries.push(value)
    if (entries.length > LIMIT) entries.splice(0, entries.length - LIMIT)
  }

  /**
   * Mark the start of one action.
   * @param {string} tool - owning tool name.
   * @param {string} action - action id or `capture`.
   * @param {string} text - the line shown in the HUD.
   * @param {Record<string, any>} [detail] - extra fields for the panel.
   */
  function begin(tool, action, text, detail) {
    current = { tool, action, text, startedAt: new Date().toISOString(), startedMs: Date.now(), detail }
    return current
  }

  /**
   * Close the current action and record it.
   * @param {{ok: boolean, summary: string, level?: string}} outcome - what happened.
   */
  async function finish(outcome) {
    if (current === undefined) return
    const elapsed = Date.now() - current.startedMs
    const entry = {
      tool: current.tool,
      action: current.action,
      text: current.text,
      summary: outcome.summary,
      ok: outcome.ok !== false,
      level: outcome.level ?? (outcome.ok === false ? 'error' : 'done'),
      at: current.startedAt,
      ms: elapsed,
      detail: current.detail,
    }
    current = undefined
    remember(entry)
    if (options?.enabled?.() === true) {
      try {
        await mkdir(computerUseHome(), { recursive: true })
        await appendFile(join(computerUseHome(), 'actions.jsonl'), `${JSON.stringify(entry)}\n`, 'utf8')
      } catch {
        void 0
      }
    }
  }

  /** @returns {{busy: boolean, current: Record<string, any>|undefined, entries: Array<Record<string, any>>}} */
  function snapshot() {
    return {
      busy: current !== undefined,
      current,
      entries: entries.slice(-40).reverse(),
    }
  }

  return { begin, finish, snapshot, remember }
}
