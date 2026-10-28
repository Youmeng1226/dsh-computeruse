/**
 * Screen capture: grab a rectangle, downscale it to a model-friendly size, encode it, and
 * remember the coordinate mapping so the next action can be expressed in image pixels.
 *
 * @module dsh-computeruse/screen
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { hostRequire } from './host-modules.js'
import { win32 } from './native.js'

/** Largest long edge produced for the model; bigger captures are downscaled. */
export const MAX_VIEW_EDGE = 1600

/** Default spacing of the coordinate grid, in screen pixels. */
export const GRID_STEP = 100

/** Coordinate mapping for the most recent capture: view pixels → virtual-desktop pixels. */
let lastView

/** @returns {Record<string, any>|undefined} the last captured view mapping. */
export function currentView() {
  return lastView
}

/** @param {Record<string, any>|undefined} view - replace the remembered mapping. */
export function rememberView(view) {
  lastView = view
}

/** @returns {string} the directory that holds saved screenshots. */
export function shotsDirectory() {
  const home = process.env.DSH_HOME && process.env.DSH_HOME.trim() !== '' ? process.env.DSH_HOME : join(homedir(), '.dsh')
  return join(home, 'computeruse', 'shots')
}

/**
 * Resolve a capture target into an on-screen rectangle.
 * @param {{target?: string, region?: {x:number,y:number,width:number,height:number}, window?: string}} request -
 *   `target` is `screen` (the whole virtual desktop), `window` (one matched window's frame), or
 *   `focus` (the foreground window's frame).
 * @returns {{rect: {x:number,y:number,width:number,height:number}, label: string, window?: Record<string, any>}}
 */
export function resolveCaptureRect(request = {}) {
  const api = win32()
  const target = request.target ?? 'screen'
  if (target === 'screen') {
    const screen = api.virtualScreen()
    const region = request.region
    if (region === undefined) return { rect: screen, label: 'virtual desktop' }
    const rect = {
      x: Math.round(region.x),
      y: Math.round(region.y),
      width: Math.max(1, Math.round(region.width)),
      height: Math.max(1, Math.round(region.height)),
    }
    const inside =
      rect.x >= screen.x &&
      rect.y >= screen.y &&
      rect.x + rect.width <= screen.x + screen.width &&
      rect.y + rect.height <= screen.y + screen.height
    if (!inside) throw new Error(`region ${JSON.stringify(rect)} is outside the virtual desktop ${JSON.stringify(screen)}`)
    return { rect, label: 'region' }
  }

  const window = target === 'focus' ? api.foregroundWindow() : matchWindow(api, request.window)
  if (window === undefined) throw new Error(`no window matched ${JSON.stringify(request.window ?? '(foreground)')}`)
  if (window.rect === undefined || window.rect.width <= 0 || window.rect.height <= 0) {
    throw new Error(`window "${window.title}" has no on-screen frame; restore it first`)
  }
  const screen = api.virtualScreen()
  const left = Math.max(screen.x, window.rect.x)
  const top = Math.max(screen.y, window.rect.y)
  const right = Math.min(screen.x + screen.width, window.rect.x + window.rect.width)
  const bottom = Math.min(screen.y + screen.height, window.rect.y + window.rect.height)
  return {
    rect: { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) },
    label: `window "${window.title}"`,
    window,
  }
}

/**
 * Match a window by exact handle, or by a case-insensitive substring of its title, preferring
 * the foreground window, then non-minimized windows, then the shortest title.
 * @param {ReturnType<typeof win32>} api - the Win32 surface.
 * @param {string|undefined} needle - handle text or title fragment.
 * @returns {Record<string, any>|undefined} the best match.
 */
export function matchWindow(api, needle) {
  const windows = api.listWindows({ visibleOnly: true, titledOnly: true })
  if (needle === undefined || needle === '') return api.foregroundWindow() ?? windows[0]
  const trimmed = String(needle).trim()
  const byHandle = windows.find((entry) => entry.hwnd === trimmed)
  if (byHandle !== undefined) return byHandle
  const lowered = trimmed.toLowerCase()
  const candidates = windows.filter((entry) => entry.title.toLowerCase().includes(lowered))
  if (candidates.length === 0) return undefined
  const foreground = api.foregroundWindow()
  return (
    candidates.find((entry) => foreground !== undefined && entry.hwnd === foreground.hwnd) ??
    candidates.find((entry) => entry.minimized !== true) ??
    candidates.sort((a, b) => a.title.length - b.title.length)[0]
  )
}

/**
 * Capture, downscale, encode, and (optionally) mark the cursor.
 * @param {object} request - capture request.
 * @param {number} [request.scale] - explicit scale, 0.1–1.
 * @param {'png'|'jpeg'} [request.format] - encoder choice.
 * @param {number} [request.quality] - JPEG quality, 40–95.
 * @param {boolean} [request.annotateCursor] - draw a ring at the pointer.
 * @param {boolean} [request.save] - keep a copy on disk.
 * @param {number} [request.maxViewEdge] - longest edge of the produced frame.
 * @param {AbortSignal} [request.signal] - cooperative cancellation.
 * @returns {Promise<Record<string, any>>} encoded bytes plus the view mapping.
 */
export async function capture(request = {}) {
  const api = win32()
  if (request.signal?.aborted) throw new Error('capture aborted')
  const { rect, label, window } = resolveCaptureRect(request)

  const screen = api.virtualScreen()
  const requestedScale = request.scale
  const maxEdge = Number.isFinite(request.maxViewEdge) && request.maxViewEdge > 0 ? request.maxViewEdge : MAX_VIEW_EDGE
  const fitScale = Math.min(1, maxEdge / Math.max(rect.width, rect.height))
  const scale = Math.min(1, Math.max(0.1, requestedScale ?? Math.min(1, fitScale)))

  const grabbed = api.captureRect(rect)
  const viewWidth = Math.max(1, Math.round(grabbed.width * scale))
  const viewHeight = Math.max(1, Math.round(grabbed.height * scale))

  const sharp = hostRequire('sharp')
  let pipeline = sharp(grabbed.data, { raw: { width: grabbed.width, height: grabbed.height, channels: 4 } })
  if (viewWidth !== grabbed.width || viewHeight !== grabbed.height) {
    pipeline = pipeline.resize({ width: viewWidth, height: viewHeight, fit: 'fill', kernel: 'lanczos3' })
  }

  // Build every overlay first, then composite once: chaining several `.composite()` calls onto
  // one lazy sharp pipeline silently drops all but the last one.
  const overlays = []
  if (request.grid) {
    const grid = await buildGridOverlay({
      width: viewWidth,
      height: viewHeight,
      scale,
      originX: rect.x,
      originY: rect.y,
      step: Number(request.grid) > 1 ? Number(request.grid) : GRID_STEP,
    })
    if (grid !== undefined) overlays.push(grid)
  }
  if (request.annotateCursor === true) {
    const ring = await buildCursorOverlay(api, rect, scale)
    if (ring !== undefined) overlays.push(ring)
  }
  if (overlays.length > 0) pipeline = pipeline.composite(overlays)

  const format = request.format === 'jpeg' ? 'jpeg' : 'png'
  const quality = Math.min(95, Math.max(40, Math.round(request.quality ?? 82)))
  const data =
    format === 'jpeg'
      ? await pipeline.flatten({ background: '#000000' }).jpeg({ quality, chromaSubsampling: '4:2:0' }).toBuffer()
      : await pipeline.png({ compressionLevel: 6, palette: false }).toBuffer()

  const view = {
    originX: rect.x,
    originY: rect.y,
    scale: scale,
    width: viewWidth,
    height: viewHeight,
    captureWidth: grabbed.width,
    captureHeight: grabbed.height,
    screenWidth: screen.width,
    screenHeight: screen.height,
    label,
    format,
    at: new Date().toISOString(),
  }
  rememberView(view)

  let savedPath
  if (request.save === true || typeof request.save === 'string') {
    const directory = typeof request.save === 'string' ? request.save : shotsDirectory()
    await mkdir(directory, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
    savedPath = join(directory, `screen-${stamp}.${format === 'jpeg' ? 'jpg' : 'png'}`)
    await writeFile(savedPath, data)
  }

  return {
    data,
    mediaType: format === 'jpeg' ? 'image/jpeg' : 'image/png',
    view,
    screen,
    capturedWidth: grabbed.width,
    capturedHeight: grabbed.height,
    cursor: api.cursorPosition(),
    foreground: api.foregroundWindow(),
    window,
    savedPath,
  }
}

/**
 * Build a coordinate grid with screen-pixel labels, ready to composite.
 *
 * The grid is what turns "eyeball the downscaled frame" into "read the number off the line":
 * an unlabelled 0.5× screenshot is easy to misjudge by 50–90 px, which is what made earlier
 * clicks land next to their target instead of on it.
 *
 * @param {{width: number, height: number, scale: number, originX: number, originY: number, step: number}} view -
 *   viewport geometry; `step` is the spacing in screen pixels.
 * @returns {Promise<{input: Buffer, left: number, top: number}|undefined>} composite input.
 */
async function buildGridOverlay(view) {
  try {
    const { width, height, scale, originX, originY } = view
    const stepView = Math.max(24, Math.round(view.step * scale))
    const parts = []
    for (let x = 0; x <= width; x += stepView) {
      parts.push(`<line x1="${x}" y1="0" x2="${x}" y2="${height}" stroke="#00e5ff" stroke-opacity="0.42" stroke-width="1"/>`)
      const label = String(Math.round(originX + x / scale))
      const boxWidth = 11 + label.length * 6
      parts.push(`<rect x="${x}" y="0" width="${boxWidth}" height="14" fill="#000000" fill-opacity="0.55"/>`)
      parts.push(
        `<text x="${x + 3}" y="10.5" fill="#00e5ff" font-size="11" font-weight="bold" font-family="Consolas, monospace">${label}</text>`,
      )
    }
    for (let y = 0; y <= height; y += stepView) {
      parts.push(`<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="#00e5ff" stroke-opacity="0.42" stroke-width="1"/>`)
      const label = String(Math.round(originY + y / scale))
      const boxWidth = 11 + label.length * 6
      parts.push(`<rect x="0" y="${y}" width="${boxWidth}" height="14" fill="#000000" fill-opacity="0.55"/>`)
      parts.push(
        `<text x="3" y="${y + 10.5}" fill="#00e5ff" font-size="11" font-weight="bold" font-family="Consolas, monospace">${label}</text>`,
      )
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${parts.join('')}</svg>`
    const overlay = await hostRequire('sharp')(Buffer.from(svg)).png().toBuffer()
    return { input: overlay, left: 0, top: 0 }
  } catch (error) {
    console.log(`[computeruse] grid overlay skipped: ${error?.message ?? error}`)
    return undefined
  }
}

/**
 * Build a pointer ring, ready to composite, so the result shows where the click landed.
 * @param {ReturnType<typeof win32>} api - the Win32 surface.
 * @param {{x:number,y:number,width:number,height:number}} rect - captured rectangle.
 * @param {number} scale - capture scale.
 * @returns {Promise<{input: Buffer, left: number, top: number}|undefined>} composite input.
 */
async function buildCursorOverlay(api, rect, scale) {
  try {
    const cursor = api.cursorPosition()
    const x = (cursor.x - rect.x) * scale
    const y = (cursor.y - rect.y) * scale
    if (x < 0 || y < 0) return undefined
    const radius = 13
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(radius * 2 + 6)}" height="${Math.ceil(radius * 2 + 6)}">
      <circle cx="${radius + 3}" cy="${radius + 3}" r="${radius}" fill="none" stroke="#00e5ff" stroke-width="2.5"/>
      <circle cx="${radius + 3}" cy="${radius + 3}" r="2.5" fill="#ff3b30"/>
    </svg>`
    const overlay = await hostRequire('sharp')(Buffer.from(svg)).png().toBuffer()
    return {
      input: overlay,
      left: Math.max(0, Math.round(x - radius - 3)),
      top: Math.max(0, Math.round(y - radius - 3)),
    }
  } catch (error) {
    console.log(`[computeruse] cursor ring skipped: ${error?.message ?? error}`)
    return undefined
  }
}

/**
 * Take a cheap fingerprint of the screen, used to wait for visual change.
 * @param {{x:number,y:number,width:number,height:number}} [rect] - area to sample.
 * @returns {{hash:string, average:number}} a coarse fingerprint.
 */
export function screenFingerprint(rect) {
  const api = win32()
  const area = rect ?? api.virtualScreen()
  const grabbed = api.captureRect(area)
  const stepY = Math.max(1, Math.floor(grabbed.height / 48))
  const stepX = Math.max(1, Math.floor(grabbed.width / 64))
  let hash = 2166136261
  let total = 0
  let count = 0
  for (let y = 0; y < grabbed.height; y += stepY) {
    for (let x = 0; x < grabbed.width; x += stepX) {
      const index = (y * grabbed.width + x) * 4
      const value = (grabbed.data[index] + grabbed.data[index + 1] + grabbed.data[index + 2]) / 3
      total += value
      count += 1
      hash ^= Math.round(value)
      hash = Math.imul(hash, 16777619)
    }
  }
  return { hash: (hash >>> 0).toString(16), average: count === 0 ? 0 : total / count }
}
