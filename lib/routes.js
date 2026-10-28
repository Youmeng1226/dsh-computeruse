/**
 * HTTP surface for the Web settings panel.
 *
 * The desktop shell runs the runtime as a child process, but the panel talks to the same
 * origin as the GUI (`location.origin`), and `webServer.register` is the documented way for a
 * plugin to answer there. One prefix route keeps the whole `/computeruse/*` namespace in a
 * single handler.
 *
 * @module dsh-computeruse/routes
 */
import { DEFAULTS } from './config-store.js'
import { hudStatePath } from './hud.js'
import { listShots, pruneShots } from './shots.js'
import { win32 } from './native.js'

/** @returns {void} */
function sendJson(response, status, payload) {
  response.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(JSON.stringify(payload))
}

/** Read a JSON body, capped so a hostile page cannot exhaust the host. */
async function readJsonBody(request, maxBytes = 64 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > maxBytes) throw new Error('request body too large')
    chunks.push(buffer)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  return raw === '' ? {} : JSON.parse(raw)
}

/** Best-effort screen geometry for the panel's HUD preview. */
function desktopInfo() {
  try {
    const api = win32()
    return { screen: api.virtualScreen(), dpi: api.dpiState() }
  } catch (error) {
    return { error: String(error?.message ?? error) }
  }
}

/**
 * Register `/computeruse/*` on the profile's web server.
 * @param {Record<string, any>} webServer - the `webServer` service.
 * @param {{store: Record<string, any>, hud: Record<string, any>, activity: Record<string, any>}} services - plugin state.
 * @returns {() => void} disposer.
 */
export function installRoutes(webServer, services) {
  const { store, hud, activity } = services

  /** @returns {Promise<Record<string, any>>} the payload every GET returns. */
  async function snapshot() {
    const config = store.get()
    const state = activity.snapshot()
    let shots = { count: 0, bytes: 0 }
    try {
      const frames = await listShots()
      shots = { count: frames.length, bytes: frames.reduce((sum, frame) => sum + frame.size, 0) }
    } catch {
      void 0
    }
    return {
      ok: true,
      config,
      defaults: DEFAULTS,
      status: {
        busy: state.busy,
        current: state.current ?? null,
        entries: state.entries,
        hudStateFile: hudStatePath(),
      },
      shots,
      desktop: desktopInfo(),
      at: new Date().toISOString(),
    }
  }

  /**
   * Apply a config patch and repaint the overlay when its geometry changed.
   * @param {Record<string, any>} body - `{ patch?, action? }`.
   * @returns {Promise<Record<string, any>>} the fresh snapshot.
   */
  async function apply(body) {
    const previous = store.get()
    if (body?.action === 'reset') {
      await store.reset()
    } else if (body?.action === 'hud-test') {
      await hud.busy(`HUD 自检 · ${new Date().toLocaleTimeString('zh-CN')}`, 'info')
      return snapshot()
    } else if (body?.action === 'hud-hide') {
      await hud.hide()
      return snapshot()
    } else if (body?.action === 'clean-shots') {
      const policy = store.get().shots ?? {}
      const result = await pruneShots({
        keepCount: body?.keepCount ?? policy.keepCount,
        keepHours: body?.keepHours ?? policy.keepHours,
      })
      return { ...(await snapshot()), cleaned: result }
    } else if (body?.patch !== undefined) {
      await store.update(body.patch)
    } else {
      return snapshot()
    }

    const next = store.get()
    const before = previous.hud ?? {}
    const after = next.hud ?? {}
    const geometryChanged =
      before.enabled !== after.enabled ||
      before.position !== after.position ||
      before.fontSize !== after.fontSize ||
      before.opacity !== after.opacity ||
      before.width !== after.width
    if (geometryChanged) {
      await hud.restart()
      if (after.enabled === false) await hud.hide()
    }
    return snapshot()
  }

  const handler = async (request, response) => {
    if (request.method === 'OPTIONS') {
      response.writeHead(204, { 'cache-control': 'no-store' })
      response.end()
      return
    }
    const url = new URL(request.url ?? '', 'http://127.0.0.1')
    const tail = url.pathname.replace(/^\/computeruse\/?/u, '').replace(/\/$/u, '')
    try {
      if (request.method === 'GET') {
        if (tail === '' || tail === 'status' || tail === 'config') {
          sendJson(response, 200, await snapshot())
          return
        }
        if (tail === 'log') {
          const limit = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get('limit') ?? '50', 10) || 50))
          sendJson(response, 200, { ok: true, entries: activity.snapshot().entries.slice(0, limit) })
          return
        }
        sendJson(response, 404, { ok: false, error: `unknown endpoint /computeruse/${tail}` })
        return
      }
      if (request.method === 'POST') {
        if (tail === '' || tail === 'config') {
          const body = await readJsonBody(request)
          sendJson(response, 200, await apply(body))
          return
        }
        if (tail === 'hud') {
          const body = await readJsonBody(request)
          const text = String(body?.text ?? '').trim()
          if (text === '') {
            await hud.hide()
          } else {
            await hud.busy(text, body?.level ?? 'info')
          }
          sendJson(response, 200, await snapshot())
          return
        }
        sendJson(response, 404, { ok: false, error: `unknown endpoint /computeruse/${tail}` })
        return
      }
      response.writeHead(405, { allow: 'GET, POST, OPTIONS' })
      response.end()
    } catch (error) {
      sendJson(response, 500, { ok: false, error: String(error?.message ?? error) })
    }
  }

  try {
    return webServer.register({ kind: 'prefix', path: '/computeruse', handler })
  } catch (error) {
    console.warn(`[computeruse] route registration failed: ${error?.message ?? error}`)
    return () => {}
  }
}
