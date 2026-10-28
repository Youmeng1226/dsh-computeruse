/**
 * Screenshot folder housekeeping.
 *
 * Saved frames (`~/.dsh/computeruse/shots`) are worth keeping for a few minutes of history and
 * no longer. This module prunes them by count and age, throttled so a burst of captures does a
 * single directory scan.
 *
 * @module dsh-computeruse/shots
 */
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { shotsDirectory } from './screen.js'

/** Never scan the folder more often than this while capturing. */
const THROTTLE_MS = 20_000

let lastScan = 0

/**
 * List saved frames, newest first.
 * @returns {Promise<Array<{name: string, path: string, size: number, mtimeMs: number}>>} frames.
 */
export async function listShots() {
  const directory = shotsDirectory()
  let names
  try {
    names = await readdir(directory)
  } catch {
    return []
  }
  const entries = []
  for (const name of names) {
    if (!/^screen-.*\.(png|jpg|jpeg)$/iu.test(name)) continue
    const path = join(directory, name)
    try {
      const info = await stat(path)
      if (!info.isFile()) continue
      entries.push({ name, path, size: info.size, mtimeMs: info.mtimeMs })
    } catch {
      void 0
    }
  }
  // Newest first; identical mtimes fall back to the timestamped file name.
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.name < b.name ? 1 : -1))
  return entries
}

/**
 * Delete frames beyond the retention window.
 * @param {{keepCount?: number, keepHours?: number}} policy - how many / how old to keep.
 * @returns {Promise<{scanned: number, deleted: number, freedBytes: number, kept: number}>} outcome.
 */
export async function pruneShots(policy = {}) {
  const keepCount = Number.isFinite(policy.keepCount) ? Math.max(1, Math.floor(policy.keepCount)) : 200
  const keepHours = Number.isFinite(policy.keepHours) && policy.keepHours > 0 ? policy.keepHours : 0
  const cutoff = keepHours > 0 ? Date.now() - keepHours * 3600_000 : 0

  const frames = await listShots()
  let deleted = 0
  let freedBytes = 0
  const survivors = []
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index]
    const tooMany = index >= keepCount
    const tooOld = cutoff > 0 && frame.mtimeMs < cutoff
    if (!tooMany && !tooOld) {
      survivors.push(frame)
      continue
    }
    try {
      await rm(frame.path, { force: true })
      deleted += 1
      freedBytes += frame.size
    } catch {
      survivors.push(frame)
    }
  }
  return { scanned: frames.length, deleted, freedBytes, kept: survivors.length }
}

/**
 * Throttled prune used from the capture path.
 * @param {{autoClean?: boolean, keepCount?: number, keepHours?: number}} policy - `shots` config.
 * @returns {Promise<{deleted: number, freedBytes: number}|undefined>} outcome, or undefined when skipped.
 */
export async function autoPrune(policy = {}) {
  if (policy.autoClean === false) return undefined
  const now = Date.now()
  if (now - lastScan < THROTTLE_MS) return undefined
  lastScan = now
  try {
    return await pruneShots({ keepCount: policy.keepCount, keepHours: policy.keepHours })
  } catch {
    return undefined
  }
}

/** @returns {number} epoch ms of the last automatic scan (0 when never). */
export function lastPruneAt() {
  return lastScan
}
