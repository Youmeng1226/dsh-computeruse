/**
 * The two model-facing tools: `computer_screen` (look) and `computer_act` (do).
 *
 * Both tools are registered as plain registry definitions — the plugin compiles its own JSON
 * Schemas instead of importing the harness `defineTool` helper, so this package has no
 * build-time or runtime dependency on harness internals beyond the `ctx` services it uses.
 *
 * @module dsh-computeruse/tools
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sleep, win32 } from './native.js'
import { capture, currentView, matchWindow, screenFingerprint, shotsDirectory } from './screen.js'
import { autoPrune } from './shots.js'
import { readClipboardText, replaceClipboardText, writeClipboardText } from './clipboard.js'

/** Actions the actuator understands. */
const ACTIONS = [
  'click',
  'double_click',
  'right_click',
  'middle_click',
  'move',
  'drag',
  'scroll',
  'type',
  'key',
  'launch',
  'run',
  'wait',
  'clipboard_read',
  'clipboard_write',
  'window_activate',
  'window_close',
  'window_minimize',
  'window_maximize',
  'window_restore',
]

/** Image metadata carried in a tool value when the attachment store accepted the capture. */
const IMAGE_VALUE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['attachmentId', 'mediaType', 'bytes', 'width', 'height'],
  properties: {
    attachmentId: { type: 'string' },
    mediaType: { type: 'string' },
    bytes: { type: 'integer' },
    width: { type: 'integer' },
    height: { type: 'integer' },
  },
}

/** The view mapping echoed back so the model can convert image pixels to screen pixels. */
const VIEW_VALUE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['originX', 'originY', 'scale', 'width', 'height', 'screenWidth', 'screenHeight'],
  properties: {
    originX: { type: 'integer' },
    originY: { type: 'integer' },
    scale: { type: 'number' },
    width: { type: 'integer' },
    height: { type: 'integer' },
    captureWidth: { type: 'integer' },
    captureHeight: { type: 'integer' },
    screenWidth: { type: 'integer' },
    screenHeight: { type: 'integer' },
    label: { type: 'string' },
    format: { type: 'string' },
    at: { type: 'string' },
  },
}

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ok', 'note'],
  properties: {
    ok: { type: 'boolean' },
    note: { type: 'string' },
    at: { type: 'string' },
    view: VIEW_VALUE_SCHEMA,
    image: IMAGE_VALUE_SCHEMA,
    savedPath: { type: 'string' },
    clipboard: { type: 'string' },
    windows: { type: 'string' },
  },
}

/**
 * Project a capture view into the tool value, dropping undefined members so the declared
 * output schema stays exact.
 * @param {Record<string, any>} view - the capture view mapping.
 * @returns {Record<string, any>} a schema-clean view record.
 */
function viewValue(view) {
  return {
    originX: view.originX,
    originY: view.originY,
    scale: view.scale,
    width: view.width,
    height: view.height,
    ...(view.captureWidth === undefined ? {} : { captureWidth: view.captureWidth }),
    ...(view.captureHeight === undefined ? {} : { captureHeight: view.captureHeight }),
    screenWidth: view.screenWidth,
    screenHeight: view.screenHeight,
    ...(view.label === undefined ? {} : { label: view.label }),
    ...(view.format === undefined ? {} : { format: view.format }),
    ...(view.at === undefined ? {} : { at: view.at }),
  }
}

/**
 * Render a captured frame as a text envelope plus the image block itself.
 * @param {Record<string, any>} value - the tool value.
 * @returns {Array<Record<string, any>>} content parts.
 */
function renderCapture(value) {
  const parts = [{ type: 'text', text: value.note }]
  if (value.image !== undefined) {
    parts.push({
      type: 'image',
      attachment: {
        attachmentId: value.image.attachmentId,
        mediaType: value.image.mediaType,
        bytes: value.image.bytes,
        width: value.image.width,
        height: value.image.height,
      },
    })
  } else if (value.savedPath !== undefined) {
    parts[0] = { type: 'text', text: `${value.note}\nThe frame is saved at ${value.savedPath} — call read_image on that path to see it.` }
  }
  return parts
}

/**
 * Build the human-readable state envelope attached to every capture.
 * @param {Record<string, any>} captured - the capture result.
 * @param {string} label - what the frame shows.
 * @returns {string} the envelope text.
 */
function formatEnvelope(captured, label) {
  const view = captured.view
  const screen = captured.screen
  const foreground = captured.foreground
  const cursor = captured.cursor
  const lines = [
    `<screen at="${new Date().toISOString()}" showing="${label}" captured="${captured.capturedWidth}x${captured.capturedHeight}" view="${view.width}x${view.height}" scale="${view.scale.toFixed(3)}" origin="${view.originX},${view.originY}" desktop="${screen.width}x${screen.height}">`,
    `  foreground_window: ${foreground === undefined ? '(none)' : `"${foreground.title}" [${foreground.process ?? '?'}] ${foreground.rect ? `${foreground.rect.width}x${foreground.rect.height}${foreground.maximized ? ' maximized' : ''}${foreground.minimized ? ' minimized' : ''}` : ''}`}`,
    `  cursor_at_screen: ${cursor.x},${cursor.y}`,
    `  coordinate_rule: screen_x = ${view.originX} + view_x / ${view.scale.toFixed(3)}; screen_y = ${view.originY} + view_y / ${view.scale.toFixed(3)}`,
    `  convention: computer_act x/y are VIEW pixels of this frame unless you pass space="screen"`,
  ]
  if (view.scale < 0.75) lines.push('  detail_hint: this frame is downscaled — capture a region with a higher scale before clicking small targets')
  lines.push('</screen>')
  return lines.join('\n')
}

/**
 * Format the window inventory for the model.
 * @param {Array<Record<string, any>>} windows - window descriptors in Z order.
 * @param {number} limit - maximum rows.
 * @returns {string} one line per window.
 */
function formatWindows(windows, limit = 40) {
  const rows = windows.slice(0, limit).map((entry) => {
    const size = entry.rect ? `${entry.rect.width}x${entry.rect.height}@${entry.rect.x},${entry.rect.y}` : 'no-frame'
    const flags = [entry.minimized ? 'minimized' : '', entry.maximized ? 'maximized' : ''].filter(Boolean).join(',')
    return `  hwnd=${entry.hwnd} "${entry.title}" [${entry.process ?? '?'}] ${size}${flags === '' ? '' : ` ${flags}`}`
  })
  const rest = windows.length > limit ? `\n  … ${windows.length - limit} more` : ''
  return `<windows count="${windows.length}">\n${rows.join('\n')}${rest}\n</windows>`
}

/**
 * Publish encoded bytes through the attachment store, falling back to a file on disk.
 * @param {any} ctx - plugin context supplying the optional `attachments` service.
 * @param {Record<string, any>} captured - capture result.
 * @param {Record<string, any>} [shotsPolicy] - `shots` config block driving housekeeping.
 * @returns {Promise<{image?: Record<string, any>, savedPath?: string}>} transport hints.
 */
async function publishImage(ctx, captured, shotsPolicy) {
  const attachments = ctx.get('attachments')
  if (attachments !== undefined) {
    try {
      const extension = captured.mediaType === 'image/jpeg' ? 'jpg' : 'png'
      const ref = await attachments.saveImage({
        data: captured.data,
        mediaType: captured.mediaType,
        name: `screen-${Date.now()}.${extension}`,
      })
      void autoPrune(shotsPolicy)
      return {
        image: {
          attachmentId: ref.attachmentId,
          mediaType: ref.mediaType,
          bytes: ref.bytes,
          width: ref.width,
          height: ref.height,
        },
        ...(captured.savedPath === undefined ? {} : { savedPath: captured.savedPath }),
      }
    } catch (error) {
      console.log(`[computeruse] attachment store rejected the frame: ${error.message}`)
    }
  }
  const directory = shotsDirectory()
  await mkdir(directory, { recursive: true })
  const extension = captured.mediaType === 'image/jpeg' ? 'jpg' : 'png'
  const path = join(directory, `screen-${Date.now()}.${extension}`)
  await writeFile(path, captured.data)
  void autoPrune(shotsPolicy)
  return { savedPath: path }
}

/**
 * Convert a tool's x/y from view pixels to virtual-desktop pixels.
 * @param {Record<string, any>} args - tool arguments.
 * @returns {{x:number, y:number}} screen coordinates.
 */
function toScreenPoint(args) {
  const x = args.x
  const y = args.y
  if (typeof x !== 'number' || typeof y !== 'number') throw new Error('this action needs numeric x and y')
  if (args.space === 'screen') return { x, y }
  const view = currentView()
  if (view === undefined) throw new Error('no captured frame yet: call computer_screen first, or pass space="screen" to use absolute screen pixels')
  return { x: view.originX + x / view.scale, y: view.originY + y / view.scale }
}

/**
 * Snapshot the visible top-level windows as `pid:title` keys, so a launch can be verified
 * instead of assumed.
 * @param {ReturnType<typeof win32>} api - the Win32 surface.
 * @returns {Set<string>} window keys.
 */
function windowSignature(api) {
  const keys = new Set()
  try {
    for (const window of api.listWindows({ visibleOnly: true, titledOnly: true })) {
      keys.add(`${window.pid}:${window.title}`)
    }
  } catch {
    void 0
  }
  return keys
}

/**
 * Poll for a visible window that did not exist in the earlier snapshot.
 * @param {ReturnType<typeof win32>} api - the Win32 surface.
 * @param {Set<string>} before - keys captured before the launch.
 * @param {number} timeoutMs - how long to keep looking.
 * @returns {Promise<Record<string, any>|undefined>} the first new window, or undefined.
 */
async function waitForNewWindow(api, before, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await sleep(400)
    try {
      for (const window of api.listWindows({ visibleOnly: true, titledOnly: true })) {
        const key = `${window.pid}:${window.title}`
        if (before.has(key)) continue
        if (!window.title || window.title === 'Program Manager') continue
        return window
      }
    } catch {
      void 0
    }
  }
  return undefined
}

/**
 * Paste text through the clipboard, restoring the previous text afterwards.
 * @param {ReturnType<typeof win32>} api - the Win32 surface.
 * @param {string} text - payload.
 * @param {boolean} restore - whether to put the old text back.
 */
async function pasteText(api, text, restore) {
  if (!restore) {
    await writeClipboardText(text)
    await sleep(60)
    await api.pressChord(['ctrl', 'v'])
    return
  }
  const previous = await replaceClipboardText(text)
  await sleep(60)
  await api.pressChord(['ctrl', 'v'])
  if (previous !== '') {
    await sleep(150)
    await writeClipboardText(previous)
  }
}

/**
 * Execute one action and describe what happened.
 * @param {ReturnType<typeof win32>} api - the Win32 surface.
 * @param {Record<string, any>} args - tool arguments.
 * @param {{humanize: boolean}} config - plugin configuration.
 * @returns {Promise<{note: string, clipboard?: string, stop?: boolean}>} action outcome.
 */
async function performAction(api, args, config) {
  const action = args.action
  const humanize = config.humanize !== false

  switch (action) {
    case 'move': {
      const point = toScreenPoint(args)
      await api.glideTo(point.x, point.y, humanize)
      return { note: `moved the pointer to screen (${Math.round(point.x)}, ${Math.round(point.y)})` }
    }
    case 'click':
    case 'double_click':
    case 'right_click':
    case 'middle_click': {
      const point = toScreenPoint(args)
      if (config.moveBeforeClick === false) {
        api.moveCursor(point.x, point.y)
      } else {
        await api.glideTo(point.x, point.y, humanize)
      }
      await sleep(60)
      const button = action === 'right_click' ? 'right' : action === 'middle_click' ? 'middle' : (args.button ?? 'left')
      const clicks = Math.max(1, Math.min(3, Math.round(args.clicks ?? (action === 'double_click' ? 2 : 1))))
      for (let index = 0; index < clicks; index += 1) {
        if (index > 0) await sleep(Math.min(180, Math.round(api.doubleClickTime() * 0.25)))
        await api.pressButton(button, 40)
      }
      return { note: `${action === 'click' ? 'clicked' : action} ${button} button x${clicks} at screen (${Math.round(point.x)}, ${Math.round(point.y)})` }
    }
    case 'drag': {
      const from = toScreenPoint(args)
      if (typeof args.to_x !== 'number' || typeof args.to_y !== 'number') throw new Error('drag needs to_x and to_y')
      const to = args.space === 'screen'
        ? { x: args.to_x, y: args.to_y }
        : (() => {
            const view = currentView()
            if (view === undefined) throw new Error('no captured frame yet: pass space="screen" or capture first')
            return { x: view.originX + args.to_x / view.scale, y: view.originY + args.to_y / view.scale }
          })()
      await api.glideTo(from.x, from.y, humanize)
      await sleep(60)
      api.mouseDown('left')
      const steps = 18
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps
        api.moveCursor(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t)
        await sleep(12)
      }
      await sleep(70)
      api.mouseUp('left')
      return { note: `dragged from (${Math.round(from.x)}, ${Math.round(from.y)}) to (${Math.round(to.x)}, ${Math.round(to.y)})` }
    }
    case 'scroll': {
      if (typeof args.x === 'number' && typeof args.y === 'number') {
        const point = toScreenPoint(args)
        await api.glideTo(point.x, point.y, humanize)
      }
      const dy = typeof args.dy === 'number' ? args.dy : 3
      const dx = typeof args.dx === 'number' ? args.dx : 0
      api.scrollWheel(dy, dx)
      return { note: `scrolled ${dy > 0 ? 'down' : 'up'} ${Math.abs(Math.round(dy))} notch(es)${dx === 0 ? '' : `, ${dx > 0 ? 'right' : 'left'} ${Math.abs(Math.round(dx))}`}` }
    }
    case 'type': {
      const text = args.text
      if (typeof text !== 'string' || text === '') throw new Error('type needs a non-empty text argument')
      const mode = args.mode ?? 'paste'
      if (mode === 'keys') {
        await api.typeUnicode(text)
        return { note: `typed ${text.length} character(s) as Unicode key events` }
      }
      const restore = args.restore_clipboard ?? config.restoreClipboard !== false
      await pasteText(api, text, restore)
      return { note: `typed ${text.length} character(s) via the clipboard (Ctrl+V)` }
    }
    case 'key': {
      const keys = String(args.keys ?? '').trim()
      if (keys === '') throw new Error('key needs keys, for example "ctrl+shift+esc" or "enter"')
      const tokens = keys.split('+').map((token) => token.trim()).filter((token) => token !== '')
      const repeat = Math.max(1, Math.min(50, Math.round(args.repeat ?? 1)))
      await api.pressChord(tokens, repeat)
      return { note: `pressed ${tokens.join('+')}${repeat > 1 ? ` x${repeat}` : ''}` }
    }
    case 'launch':
    case 'run': {
      const name = String(args.name ?? args.text ?? '').trim()
      if (name === '') throw new Error(`${action} needs a name`)
      const viaStartMenu = args.mode === 'start_menu'
      const before = windowSignature(api)
      if (viaStartMenu) {
        await api.pressChord(['win'])
        await sleep(650)
      } else {
        await api.pressChord(['win', 'r'])
        await sleep(450)
      }
      await pasteText(api, name, true)
      await sleep(450)
      await api.pressChord(['enter'])
      await sleep(700)

      // The Run dialog survives a successful start; a lingering modal eats the next clicks.
      const foreground = api.foregroundWindow()
      const dialogOpen =
        foreground !== undefined &&
        (foreground.className === '#32770' || /(^|\s)(运行|Run)$/u.test(foreground.title ?? ''))
      if (dialogOpen) await api.pressChord(['esc'])

      const fresh = await waitForNewWindow(api, before, 6000)
      const label = viaStartMenu ? 'searched the Start menu for' : 'started from the Run dialog'
      if (fresh === undefined) {
        return {
          note:
            `${label}: "${name}" — no new window appeared within 6s. ` +
            'Either it is still starting or the launch was swallowed (a desktop-organiser shell can do that). ' +
            'Check the screenshot; if nothing opened, retry with mode="run" and the full .exe path.',
        }
      }
      return { note: `${label}: "${name}" → new window "${fresh.title}" [${fresh.process ?? '?'}]` }
    }
    case 'wait': {
      const seconds = typeof args.seconds === 'number' ? args.seconds : undefined
      if (seconds !== undefined) {
        const bounded = Math.min(120, Math.max(0.1, seconds))
        await sleep(bounded * 1000)
        return { note: `waited ${bounded}s` }
      }
      const timeout = Math.min(120, Math.max(1, args.timeout ?? 12))
      const before = screenFingerprint()
      const deadline = Date.now() + timeout * 1000
      while (Date.now() < deadline) {
        await sleep(220)
        const now = screenFingerprint()
        if (now.hash !== before.hash) return { note: `the screen changed after ~${((timeout * 1000 - (deadline - Date.now())) / 1000).toFixed(1)}s` }
      }
      return { note: `the screen stayed unchanged for ${timeout}s` }
    }
    case 'clipboard_read': {
      const text = await readClipboardText()
      return { note: `clipboard text is ${text.length} character(s) long`, clipboard: text }
    }
    case 'clipboard_write': {
      const text = args.text ?? ''
      await writeClipboardText(String(text))
      return { note: `wrote ${String(text).length} character(s) to the clipboard` }
    }
    case 'window_activate':
    case 'window_close':
    case 'window_minimize':
    case 'window_maximize':
    case 'window_restore': {
      const target = matchWindow(api, args.name)
      if (target === undefined) throw new Error(`no visible window matches ${JSON.stringify(args.name ?? '(foreground)')}`)
      if (action === 'window_activate') {
        const ok = await api.activateWindow(target.hwnd)
        return { note: `${ok ? 'raised' : 'attempted to raise'} window "${target.title}" [${target.process ?? '?'}]` }
      }
      const command = action.slice('window_'.length)
      const issued = api.windowCommand(target.hwnd, command)
      await sleep(240)
      return { note: `${issued ? 'sent' : 'failed to send'} ${command} to window "${target.title}"` }
    }
    default:
      throw new Error(`unknown action "${String(action)}"`)
  }
}

/** Actions whose natural default is "do not re-read the screen afterwards". */
const QUIET_ACTIONS = new Set(['clipboard_read', 'clipboard_write', 'window_close', 'window_minimize'])

/**
 * One short Chinese line describing an action, for the HUD and the activity feed.
 * @param {Record<string, any>} args - tool arguments.
 * @returns {string} the display line.
 */
function describeAction(args) {
  const at = (x, y) => (typeof x === 'number' && typeof y === 'number' ? `（${Math.round(x)}, ${Math.round(y)}）` : '')
  switch (args.action) {
    case 'click':
      return `点击 ${at(args.x, args.y)}`
    case 'double_click':
      return `双击 ${at(args.x, args.y)}`
    case 'right_click':
      return `右键 ${at(args.x, args.y)}`
    case 'middle_click':
      return `中键 ${at(args.x, args.y)}`
    case 'move':
      return `移动鼠标 ${at(args.x, args.y)}`
    case 'drag':
      return `拖拽到 ${at(args.to_x, args.to_y)}`
    case 'scroll':
      return `滚轮 ${Number(args.dy ?? 3) > 0 ? '向下' : '向上'} ${Math.abs(Math.round(Number(args.dy ?? 3)))} 格`
    case 'type':
      return `输入 ${String(args.text ?? '').length} 个字`
    case 'key':
      return `按键 ${String(args.keys ?? '')}`
    case 'launch':
    case 'run':
      return `启动 ${String(args.name ?? args.text ?? '')}`
    case 'wait':
      return typeof args.seconds === 'number' ? `等待 ${args.seconds}s` : '等待画面变化'
    case 'clipboard_read':
      return '读取剪贴板'
    case 'clipboard_write':
      return `写入剪贴板 ${String(args.text ?? '').length} 字`
    default: {
      const action = String(args.action ?? '')
      if (action.startsWith('window_')) return `窗口 ${action.slice('window_'.length)} · ${String(args.name ?? '')}`
      return action
    }
  }
}

/**
 * Build both tool definitions bound to one plugin context.
 * @param {any} ctx - plugin context (supplies `attachments` when mounted).
 * @param {{store: Record<string, any>, hud: Record<string, any>, activity: Record<string, any>}} deps -
 *   shared runtime state: config store, screen overlay, activity feed.
 * @returns {Array<Record<string, any>>} registry-ready definitions.
 */
export function createTools(ctx, deps) {
  const store = deps?.store ?? { get: () => ({}) }
  const hud = deps?.hud
  const activity = deps?.activity
  const configOf = () => store.get() ?? {}

  const screenTool = {
    name: 'computer_screen',
    description:
      'Read the screen: capture the desktop (or one window) and return the image itself plus the coordinate mapping. ' +
      'Use this first, and again after every action, exactly like a person looking at the monitor. ' +
      'Downscaled frames lose small text — capture a region with scale=1 to zoom in before clicking small targets.',
    parameters: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          enum: ['screen', 'focus', 'window'],
          description: 'screen (whole virtual desktop, default), focus (foreground window frame), or window (match by title).',
        },
        window: { type: 'string', description: 'Window title fragment or hwnd, used when target="window".' },
        region: {
          type: 'object',
          additionalProperties: false,
          required: ['x', 'y', 'width', 'height'],
          properties: {
            x: { type: 'integer', description: 'Left edge in screen pixels.' },
            y: { type: 'integer', description: 'Top edge in screen pixels.' },
            width: { type: 'integer', description: 'Width in screen pixels.' },
            height: { type: 'integer', description: 'Height in screen pixels.' },
          },
          description: 'Crop area in absolute screen pixels (target="screen" only).',
        },
        scale: { type: 'number', description: 'Downscale factor 0.1–1. Omit for the configured default (auto-fits a 1600px long edge).' },
        format: { type: 'string', enum: ['png', 'jpeg'], description: 'Encoder; png (default) keeps text crisp, jpeg is smaller.' },
        annotateCursor: { type: 'boolean', description: 'Draw a ring where the mouse pointer is.' },
        grid: {
          type: 'number',
          description:
            'Overlay a coordinate grid labelled with screen pixels, spacing in px (pass 1 for the 100px default). ' +
            'Use this whenever you must click something small: read the number off the line instead of estimating.',
        },
        save: { type: 'boolean', description: 'Also keep a PNG/JPEG copy under ~/.dsh/computeruse/shots.' },
        listWindows: { type: 'boolean', description: 'Append the visible window inventory (titles, handles, geometry).' },
      },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => renderCapture(value),
      presentationMeta: (_args, value) => (typeof value.savedPath === 'string' ? { savedPath: value.savedPath } : {}),
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const api = win32()
      const config = configOf()
      if (config.enabled === false) throw new Error('dsh-computeruse is disabled in the plugin settings; enable it before using these tools')
      if (exec?.signal?.aborted) throw new Error('cancelled before capture')
      const target = args.target ?? 'screen'
      activity?.begin('computer_screen', 'capture', `读屏 · ${target}`, { target })
      await hud?.busy(`正在读屏 · ${target}`, 'info')
      try {
        const captured = await capture({
          target: args.target,
          window: args.window,
          region: args.region,
          scale: args.scale ?? config.defaultScale,
          format: args.format ?? config.format,
          quality: config.jpegQuality,
          maxViewEdge: config.maxViewEdge,
          annotateCursor: args.annotateCursor === true,
          grid: typeof args.grid === 'number' && args.grid > 0 ? args.grid : undefined,
          save: args.save === true,
          signal: exec?.signal,
        })
        const envelope = formatEnvelope(captured, captured.view.label)
        const published = await publishImage(ctx, captured, config.shots)
        const value = {
          ok: true,
          note: envelope,
          at: new Date().toISOString(),
          view: viewValue(captured.view),
          ...(published.image === undefined ? {} : { image: published.image }),
          ...(published.savedPath === undefined ? {} : { savedPath: published.savedPath }),
        }
        if (args.listWindows === true) {
          value.windows = formatWindows(api.listWindows({ visibleOnly: true, titledOnly: true }))
          value.note = `${value.note}\n${value.windows}`
        }
        await activity?.finish({ ok: true, summary: `${captured.view.width}×${captured.view.height} @${captured.view.scale.toFixed(2)}`, level: 'done' })
        await hud?.settle(`读屏完成 · ${captured.view.width}×${captured.view.height}`)
        return value
      } catch (error) {
        await activity?.finish({ ok: false, summary: String(error?.message ?? error), level: 'error' })
        await hud?.settle(`读屏失败 · ${String(error?.message ?? error).slice(0, 80)}`, 'error')
        throw error
      }
    },
  }

  const actTool = {
    name: 'computer_act',
    description:
      'Drive the desktop the way a person does: move, click, drag, scroll, type, press keys, switch or close windows, and open a program by typing its name into the Run dialog. ' +
      'x/y are pixels of the most recent computer_screen frame (pass space="screen" for absolute screen pixels). ' +
      'By default the tool returns a fresh screenshot of the result, so look at it before choosing the next step. ' +
      'Prefer this over shell commands whenever the goal is visible on screen.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ACTIONS, description: 'What to do.' },
        x: { type: 'number', description: 'Target x, in view pixels (or screen pixels with space="screen").' },
        y: { type: 'number', description: 'Target y, in view pixels (or screen pixels with space="screen").' },
        space: { type: 'string', enum: ['view', 'screen'], description: 'Coordinate space for x/y: view (default) or screen.' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button for click (default left).' },
        clicks: { type: 'integer', description: 'Click count 1–3 (default 1; double_click defaults to 2).' },
        to_x: { type: 'number', description: 'Drag end x.' },
        to_y: { type: 'number', description: 'Drag end y.' },
        dx: { type: 'number', description: 'Horizontal wheel notches, positive scrolls right.' },
        dy: { type: 'number', description: 'Vertical wheel notches, positive scrolls down (default 3).' },
        text: { type: 'string', description: 'Text for type / clipboard_write.' },
        keys: { type: 'string', description: 'Key chord such as "ctrl+shift+esc", "alt+tab", "enter", "win+up".' },
        repeat: { type: 'integer', description: 'How many times to press the chord (default 1).' },
        name: { type: 'string', description: 'Window title fragment for window_* actions, or the program/search text for launch.' },
        seconds: { type: 'number', description: 'wait: fixed sleep in seconds.' },
        timeout: { type: 'number', description: 'wait: max seconds to wait for the screen to change (default 12).' },
        mode: {
          type: 'string',
          enum: ['paste', 'keys', 'run', 'start_menu'],
          description:
            'type: paste (clipboard, default, handles Chinese/emoji) or keys (Unicode key events). launch: run (Win+R dialog, default, deterministic) or start_menu (Win search).',
        },
        observe: { type: 'boolean', description: 'Capture the screen after acting (default true).' },
        scale: { type: 'number', description: 'Scale for the post-action screenshot.' },
        restore_clipboard: { type: 'boolean', description: 'type: restore the previous clipboard text afterwards (default true).' },
      },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => renderCapture(value),
      presentationMeta: (_args, value) => (typeof value.savedPath === 'string' ? { savedPath: value.savedPath } : {}),
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const api = win32()
      const config = configOf()
      if (config.enabled === false) throw new Error('dsh-computeruse is disabled in the plugin settings; enable it before using these tools')
      if (config.readonly === true) throw new Error(`read-only mode is on: "${args.action}" is blocked; computer_screen still works`)
      if (exec?.signal?.aborted) throw new Error('cancelled before acting')

      const label = describeAction(args)
      activity?.begin('computer_act', args.action, label, { x: args.x, y: args.y, name: args.name })
      await hud?.busy(label, 'action')

      if (config.dryRun === true) {
        await activity?.finish({ ok: true, summary: 'dry run — nothing was sent', level: 'info' })
        await hud?.settle(`演练模式 · 未执行 ${label}`, 'info')
        return {
          ok: true,
          note: `dry run: "${args.action}" was not executed (disable dry run in the plugin settings to act for real) — ${label}`,
          at: new Date().toISOString(),
        }
      }

      try {
        const outcome = await performAction(api, args, config)
        if (Number(config.actionDelayMs) > 0) await sleep(Number(config.actionDelayMs))
        const observe = typeof args.observe === 'boolean' ? args.observe : config.observeByDefault !== false && !QUIET_ACTIONS.has(args.action)
        const value = {
          ok: true,
          note: outcome.note,
          at: new Date().toISOString(),
          ...(outcome.clipboard === undefined ? {} : { clipboard: outcome.clipboard }),
        }
        if (observe) {
          const previous = currentView()
          // Re-read exactly the frame the model is reasoning about, so the next click keeps the
          // same coordinate mapping instead of silently switching to a full-desktop view.
          const request =
            previous === undefined
              ? { scale: args.scale ?? config.defaultScale }
              : {
                  region: {
                    x: previous.originX,
                    y: previous.originY,
                    width: previous.captureWidth ?? Math.round(previous.width / previous.scale),
                    height: previous.captureHeight ?? Math.round(previous.height / previous.scale),
                  },
                  scale: args.scale ?? previous.scale,
                }
          const captured = await capture({
            ...request,
            format: config.format,
            quality: config.jpegQuality,
            maxViewEdge: config.maxViewEdge,
            // Always ring the pointer: it shows whether the click landed where it was aimed.
            annotateCursor: true,
            signal: exec?.signal,
          })
          const published = await publishImage(ctx, captured, config.shots)
          value.view = viewValue(captured.view)
          if (published.image !== undefined) value.image = published.image
          if (published.savedPath !== undefined) value.savedPath = published.savedPath
          value.note = `${outcome.note}\n\nAfter that action:\n${formatEnvelope(captured, captured.view.label)}`
        }
        await activity?.finish({ ok: true, summary: outcome.note, level: 'done' })
        await hud?.settle(`完成 · ${outcome.note}`)
        return value
      } catch (error) {
        await activity?.finish({ ok: false, summary: String(error?.message ?? error), level: 'error' })
        await hud?.settle(`失败 · ${String(error?.message ?? error).slice(0, 80)}`, 'error')
        throw error
      }
    },
  }

  return [screenTool, actTool]
}
