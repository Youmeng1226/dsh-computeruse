/**
 * Resolve native modules (`koffi`, `sharp`) from the DSH runtime itself.
 *
 * The plugin lives in a profile directory with no `node_modules` of its own, while the
 * harness already ships both modules. A plain `require` from this file cannot see them,
 * so resolution walks the known runtime layouts: the installed Electron payload
 * (`resources/app`), its unpacked asar twin (where native `.node` binaries live), and the
 * running executable's own resources directory.
 *
 * @module dsh-computeruse/host-modules
 */
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Candidate `node_modules` roots, most specific first, evaluated lazily. */
const ROOTS = [
  () => (process.resourcesPath ? join(process.resourcesPath, 'app', 'dsh', 'node_modules') : undefined),
  () => (process.resourcesPath ? join(process.resourcesPath, 'app.asar.unpacked', 'dsh', 'node_modules') : undefined),
  () => (process.execPath ? join(dirname(process.execPath), 'resources', 'app', 'dsh', 'node_modules') : undefined),
  () => (process.execPath ? join(dirname(process.execPath), 'resources', 'app.asar.unpacked', 'dsh', 'node_modules') : undefined),
]

const cache = new Map()
let diagLogged = false

/**
 * Require one module, trying this plugin first and then every runtime root.
 * @param {string} id - module specifier, for example `koffi`.
 * @returns {any} the module namespace.
 * @throws {Error} when no candidate root provides the module.
 */
export function hostRequire(id) {
  const hit = cache.get(id)
  if (hit !== undefined) return hit

  const attempts = []
  const own = createRequire(import.meta.url)
  try {
    const value = own(id)
    cache.set(id, value)
    return value
  } catch (error) {
    attempts.push(`plugin scope: ${error.message}`)
  }

  for (const root of ROOTS) {
    let dir
    try {
      dir = root()
    } catch {
      dir = undefined
    }
    if (dir === undefined || !existsSync(dir)) continue
    const requireFrom = createRequire(join(dir, 'index.js'))
    try {
      const value = requireFrom(id)
      cache.set(id, value)
      if (!diagLogged) {
        diagLogged = true
        console.log(`[computeruse] resolved native modules from ${dir}`)
      }
      return value
    } catch (error) {
      attempts.push(`${dir}: ${error.message}`)
    }
  }

  throw new Error(`dsh-computeruse: cannot resolve "${id}" from the DSH runtime (${attempts.join(' | ')})`)
}
