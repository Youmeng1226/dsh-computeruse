/**
 * Win32 binding layer: screen capture, synthetic mouse/keyboard input, and window control,
 * all through `koffi` FFI against `user32.dll` / `gdi32.dll` / `kernel32.dll`.
 *
 * Everything here is synchronous at the syscall level; the few deliberate human-like pauses
 * are exposed as async wrappers so the host event loop keeps breathing.
 *
 * @module dsh-computeruse/native
 */
import { hostRequire } from './host-modules.js'

/** `BitBlt` raster operation: copy source pixels verbatim. */
const SRCCOPY = 0x00cc0020
/** `GetSystemMetrics` indexes describing the virtual desktop (all monitors). */
const SM = { XVIRTUALSCREEN: 76, YVIRTUALSCREEN: 77, CXVIRTUALSCREEN: 78, CYVIRTUALSCREEN: 79 }
/** `SetProcessDpiAwarenessContext` value for per-monitor-v2 awareness. */
const DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
/** `mouse_event` flags. */
const MOUSEEVENTF = {
  MOVE: 0x0001,
  LEFTDOWN: 0x0002,
  LEFTUP: 0x0004,
  RIGHTDOWN: 0x0008,
  RIGHTUP: 0x0010,
  MIDDLEDOWN: 0x0020,
  MIDDLEUP: 0x0040,
  WHEEL: 0x0800,
  HWHEEL: 0x1000,
}
/** `keybd_event` flags. */
const KEYEVENTF = { EXTENDEDKEY: 0x0001, KEYUP: 0x0002, UNICODE: 0x0004 }
/** `ShowWindow` commands used by window actions. */
const SW = { NORMAL: 1, MAXIMIZE: 3, MINIMIZE: 6, RESTORE: 9 }
/** `OpenProcess` right for `QueryFullProcessImageNameW`. */
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
/** `WM_CLOSE`. */
const WM_CLOSE = 0x0010

/** @returns {Promise<void>} resolves after roughly `ms` milliseconds. */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let apiCache
let dpiState = 'unknown'

/**
 * Build (once) the full Win32 surface.
 * @returns {Record<string, any>} the bound functions plus small helpers.
 */
function createApi() {
  const koffi = hostRequire('koffi')
  const user32 = koffi.load('user32.dll')
  const gdi32 = koffi.load('gdi32.dll')
  const kernel32 = koffi.load('kernel32.dll')

  const f = {
    // --- process / DPI ---------------------------------------------------
    SetProcessDpiAwarenessContext: user32.func('bool __stdcall SetProcessDpiAwarenessContext(intptr_t)'),
    SetProcessDPIAware: user32.func('bool __stdcall SetProcessDPIAware()'),
    GetSystemMetrics: user32.func('int __stdcall GetSystemMetrics(int)'),
    // --- capture ---------------------------------------------------------
    GetDC: user32.func('void* __stdcall GetDC(void*)'),
    ReleaseDC: user32.func('int __stdcall ReleaseDC(void*, void*)'),
    CreateCompatibleDC: gdi32.func('void* __stdcall CreateCompatibleDC(void*)'),
    CreateCompatibleBitmap: gdi32.func('void* __stdcall CreateCompatibleBitmap(void*, int, int)'),
    SelectObject: gdi32.func('void* __stdcall SelectObject(void*, void*)'),
    BitBlt: gdi32.func('bool __stdcall BitBlt(void*, int, int, int, int, void*, int, int, uint32_t)'),
    GetDIBits: gdi32.func('int __stdcall GetDIBits(void*, void*, uint32_t, uint32_t, void*, void*, uint32_t)'),
    DeleteObject: gdi32.func('bool __stdcall DeleteObject(void*)'),
    DeleteDC: gdi32.func('bool __stdcall DeleteDC(void*)'),
    // --- pointer ---------------------------------------------------------
    GetCursorPos: user32.func('bool __stdcall GetCursorPos(void*)'),
    SetCursorPos: user32.func('bool __stdcall SetCursorPos(int, int)'),
    mouse_event: user32.func('void __stdcall mouse_event(uint32_t, uint32_t, uint32_t, uint32_t, uintptr_t)'),
    GetDoubleClickTime: user32.func('uint32_t __stdcall GetDoubleClickTime()'),
    // --- keyboard --------------------------------------------------------
    keybd_event: user32.func('void __stdcall keybd_event(uint8_t, uint8_t, uint32_t, uintptr_t)'),
    GetKeyState: user32.func('short __stdcall GetKeyState(int)'),
    // --- windows ---------------------------------------------------------
    GetForegroundWindow: user32.func('void* __stdcall GetForegroundWindow()'),
    SetForegroundWindow: user32.func('bool __stdcall SetForegroundWindow(void*)'),
    SwitchToThisWindow: user32.func('void __stdcall SwitchToThisWindow(void*, bool)'),
    ShowWindow: user32.func('bool __stdcall ShowWindow(void*, int)'),
    IsWindowVisible: user32.func('bool __stdcall IsWindowVisible(void*)'),
    IsIconic: user32.func('bool __stdcall IsIconic(void*)'),
    IsZoomed: user32.func('bool __stdcall IsZoomed(void*)'),
    GetWindowTextLengthW: user32.func('int __stdcall GetWindowTextLengthW(void*)'),
    GetWindowTextW: user32.func('int __stdcall GetWindowTextW(void*, void*, int)'),
    GetClassNameW: user32.func('int __stdcall GetClassNameW(void*, void*, int)'),
    GetWindowRect: user32.func('bool __stdcall GetWindowRect(void*, void*)'),
    GetWindowThreadProcessId: user32.func('uint32_t __stdcall GetWindowThreadProcessId(void*, void*)'),
    GetWindow: user32.func('void* __stdcall GetWindow(void*, uint32_t)'),
    PostMessageW: user32.func('bool __stdcall PostMessageW(void*, uint32_t, uintptr_t, intptr_t)'),
    SetWindowPos: user32.func('bool __stdcall SetWindowPos(void*, void*, int, int, int, int, uint32_t)'),
    EnumWindows: user32.func('bool __stdcall EnumWindows(void*, intptr_t)'),
    // --- clipboard -------------------------------------------------------
    OpenClipboard: user32.func('bool __stdcall OpenClipboard(void*)'),
    CloseClipboard: user32.func('bool __stdcall CloseClipboard()'),
    EmptyClipboard: user32.func('bool __stdcall EmptyClipboard()'),
    GetClipboardData: user32.func('void* __stdcall GetClipboardData(uint32_t)'),
    SetClipboardData: user32.func('void* __stdcall SetClipboardData(uint32_t, void*)'),
    IsClipboardFormatAvailable: user32.func('bool __stdcall IsClipboardFormatAvailable(uint32_t)'),
    // --- processes -------------------------------------------------------
    OpenProcess: kernel32.func('void* __stdcall OpenProcess(uint32_t, bool, uint32_t)'),
    CloseHandle: kernel32.func('bool __stdcall CloseHandle(void*)'),
    QueryFullProcessImageNameW: kernel32.func('bool __stdcall QueryFullProcessImageNameW(void*, uint32_t, void*, void*)'),
    GlobalAlloc: kernel32.func('void* __stdcall GlobalAlloc(uint32_t, uintptr_t)'),
    GlobalLock: kernel32.func('void* __stdcall GlobalLock(void*)'),
    GlobalUnlock: kernel32.func('bool __stdcall GlobalUnlock(void*)'),
    GlobalFree: kernel32.func('void* __stdcall GlobalFree(void*)'),
  }

  /** `EnumWindows` callback prototype; koffi type names must be registered exactly once. */
  const EnumWindowsProto = koffi.proto('int __stdcall COMPUTERUSE_WNDENUMPROC(void* hwnd, intptr_t lparam)')

  /**
   * Declare per-monitor DPI awareness once, so `GetSystemMetrics`, `GetWindowRect`, and
   * `SetCursorPos` all speak the same physical-pixel language as `BitBlt`.
   * @returns {string} the resulting awareness state, for diagnostics.
   */
  function ensureDpiAware() {
    if (dpiState !== 'unknown') return dpiState
    try {
      dpiState = f.SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) ? 'per-monitor-v2' : 'unchanged'
    } catch {
      dpiState = 'unsupported'
    }
    if (dpiState === 'unchanged' || dpiState === 'unsupported') {
      try {
        f.SetProcessDPIAware()
        dpiState = 'system'
      } catch {
        // Leave the calling process un-aware; capture still works, coordinates stay scaled.
      }
    }
    return dpiState
  }

  /** @returns {{x:number,y:number,width:number,height:number}} the virtual desktop bounds. */
  function virtualScreen() {
    ensureDpiAware()
    return {
      x: f.GetSystemMetrics(SM.XVIRTUALSCREEN),
      y: f.GetSystemMetrics(SM.YVIRTUALSCREEN),
      width: f.GetSystemMetrics(SM.CXVIRTUALSCREEN),
      height: f.GetSystemMetrics(SM.CYVIRTUALSCREEN),
    }
  }

  /** @returns {{x:number,y:number}} the cursor position in virtual-desktop pixels. */
  function cursorPosition() {
    const buf = Buffer.alloc(8)
    if (!f.GetCursorPos(buf)) throw new Error('GetCursorPos failed')
    return { x: buf.readInt32LE(0), y: buf.readInt32LE(4) }
  }

  function moveCursor(x, y) {
    f.SetCursorPos(Math.round(x), Math.round(y))
  }

  /**
   * Capture a screen rectangle as top-down RGBA bytes.
   * @param {{x:number,y:number,width:number,height:number}} rect - virtual-desktop pixels.
   * @returns {{data:Buffer,width:number,height:number}}
   */
  function captureRect(rect) {
    const width = Math.max(1, Math.round(rect.width))
    const height = Math.max(1, Math.round(rect.height))
    const screenDC = f.GetDC(null)
    if (!screenDC) throw new Error('GetDC(NULL) failed')
    const memDC = f.CreateCompatibleDC(screenDC)
    if (!memDC) {
      f.ReleaseDC(null, screenDC)
      throw new Error('CreateCompatibleDC failed')
    }
    const bitmap = f.CreateCompatibleBitmap(screenDC, width, height)
    const previous = f.SelectObject(memDC, bitmap)
    try {
      if (!f.BitBlt(memDC, 0, 0, width, height, screenDC, Math.round(rect.x), Math.round(rect.y), SRCCOPY)) {
        throw new Error('BitBlt failed')
      }
      const header = Buffer.alloc(40)
      header.writeUInt32LE(40, 0)
      header.writeInt32LE(width, 4)
      header.writeInt32LE(-height, 8) // negative height = top-down rows
      header.writeUInt16LE(1, 12)
      header.writeUInt16LE(32, 14)
      header.writeUInt32LE(0, 16)
      const pixels = Buffer.alloc(width * height * 4)
      const lines = f.GetDIBits(memDC, bitmap, 0, height, pixels, header, 0)
      if (lines !== height) throw new Error(`GetDIBits returned ${lines}/${height} scan lines`)
      // DIB 32bpp is BGRA with an undefined alpha; swap to RGBA and force alpha opaque.
      for (let i = 0; i < pixels.length; i += 4) {
        const blue = pixels[i]
        pixels[i] = pixels[i + 2]
        pixels[i + 2] = blue
        pixels[i + 3] = 255
      }
      return { data: pixels, width, height }
    } finally {
      if (previous) f.SelectObject(memDC, previous)
      f.DeleteObject(bitmap)
      f.DeleteDC(memDC)
      f.ReleaseDC(null, screenDC)
    }
  }

  /**
   * Glide the cursor to a point along an ease-out curve, the way a hand would.
   * @param {number} toX - target x in virtual-desktop pixels.
   * @param {number} toY - target y in virtual-desktop pixels.
   * @param {boolean} humanize - whether to animate instead of teleporting.
   */
  async function glideTo(toX, toY, humanize = true) {
    if (!humanize) {
      moveCursor(toX, toY)
      return
    }
    const from = cursorPosition()
    const distance = Math.hypot(toX - from.x, toY - from.y)
    const steps = Math.max(3, Math.min(26, Math.round(distance / 42)))
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps
      const eased = 1 - (1 - t) * (1 - t)
      moveCursor(from.x + (toX - from.x) * eased, from.y + (toY - from.y) * eased)
      await sleep(4 + Math.random() * 7)
    }
    moveCursor(toX, toY)
  }

  /** @param {'left'|'right'|'middle'} button - which button to hold down. */
  function mouseDown(button) {
    f.mouse_event(button === 'right' ? MOUSEEVENTF.RIGHTDOWN : button === 'middle' ? MOUSEEVENTF.MIDDLEDOWN : MOUSEEVENTF.LEFTDOWN, 0, 0, 0, 0)
  }

  /** @param {'left'|'right'|'middle'} button - which button to release. */
  function mouseUp(button) {
    f.mouse_event(button === 'right' ? MOUSEEVENTF.RIGHTUP : button === 'middle' ? MOUSEEVENTF.MIDDLEUP : MOUSEEVENTF.LEFTUP, 0, 0, 0, 0)
  }

  /**
   * Press a mouse button down, wait like a human, then release.
   * @param {'left'|'right'|'middle'} button - which button.
   * @param {number} holdMs - base hold duration; jitter is added.
   */
  async function pressButton(button, holdMs = 45) {
    mouseDown(button)
    await sleep(holdMs + Math.random() * 45)
    mouseUp(button)
  }

  /**
   * Scroll the wheel by a number of notches.
   * @param {number} vertical - positive scrolls down, negative scrolls up.
   * @param {number} horizontal - positive scrolls right.
   */
  function scrollWheel(vertical, horizontal) {
    const notches = Math.trunc(vertical || 0)
    for (let i = 0; i < Math.abs(notches); i += 1) {
      f.mouse_event(MOUSEEVENTF.WHEEL, 0, 0, notches > 0 ? -120 : 120, 0)
    }
    const sideways = Math.trunc(horizontal || 0)
    for (let i = 0; i < Math.abs(sideways); i += 1) {
      f.mouse_event(MOUSEEVENTF.HWHEEL, 0, 0, sideways > 0 ? 120 : -120, 0)
    }
  }

  /** Windows virtual-key table; keys not listed here must arrive as `vk:0xNN`. */
  const VK = {
    backspace: 0x08,
    tab: 0x09,
    enter: 0x0d,
    return: 0x0d,
    shift: 0x10,
    ctrl: 0x11,
    control: 0x11,
    alt: 0x12,
    menu: 0x12,
    pause: 0x13,
    capslock: 0x14,
    esc: 0x1b,
    escape: 0x1b,
    space: 0x20,
    pageup: 0x21,
    pgup: 0x21,
    pagedown: 0x22,
    pgdn: 0x22,
    end: 0x23,
    home: 0x24,
    left: 0x25,
    up: 0x26,
    right: 0x27,
    down: 0x28,
    printscreen: 0x2c,
    prtsc: 0x2c,
    insert: 0x2d,
    delete: 0x2e,
    del: 0x2e,
    win: 0x5b,
    lwin: 0x5b,
    rwin: 0x5c,
    apps: 0x5d,
    numlock: 0x90,
    scrolllock: 0x91,
    volumedown: 0xae,
    volumeup: 0xaf,
    volumemute: 0xad,
    ';': 0xba,
    '=': 0xbb,
    ',': 0xbc,
    '-': 0xbd,
    '.': 0xbe,
    '/': 0xbf,
    '`': 0xc0,
    '[': 0xdb,
    '\\': 0xdc,
    ']': 0xdd,
    "'": 0xde,
  }

  /**
   * Translate one key token into a virtual-key code.
   * @param {string} token - a name (`enter`), a letter (`a`), a digit (`1`), or `vk:0xNN`.
   * @returns {number} the virtual-key code.
   */
  function keyCode(token) {
    const lowered = token.trim().toLowerCase()
    if (lowered === '') throw new Error('empty key token')
    if (Object.prototype.hasOwnProperty.call(VK, lowered)) return VK[lowered]
    if (/^vk:0x[0-9a-f]+$/.test(lowered)) return Number.parseInt(lowered.slice(3), 16)
    if (/^f([1-9]|1[0-9]|2[0-4])$/.test(lowered)) return 0x70 + Number(lowered.slice(1)) - 1
    if (/^[a-z]$/.test(lowered)) return lowered.toUpperCase().charCodeAt(0)
    if (/^[0-9]$/.test(lowered)) return lowered.charCodeAt(0)
    throw new Error(`unknown key "${token}" — use a name like enter/f5/win, a single character, or vk:0xNN`)
  }

  /** Keys that must be sent as extended-key events to reach the right scan path. */
  const EXTENDED = new Set([0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2c, 0x2d, 0x2e, 0x5b, 0x5c, 0x5d, 0x90, 0xae, 0xaf, 0xad])

  function keyDown(vk) {
    f.keybd_event(vk, 0, EXTENDED.has(vk) ? KEYEVENTF.EXTENDEDKEY : 0, 0)
  }

  function keyUp(vk) {
    f.keybd_event(vk, 0, KEYEVENTF.KEYUP | (EXTENDED.has(vk) ? KEYEVENTF.EXTENDEDKEY : 0), 0)
  }

  /**
   * Press a chord: every key goes down in order, then releases in reverse, with a short
   * overlap so the OS sees a real combination.
   * @param {string[]} tokens - key tokens, for example `['ctrl', 'shift', 'esc']`.
   * @param {number} repeat - how many times to press the chord.
   */
  async function pressChord(tokens, repeat = 1) {
    const codes = tokens.map(keyCode)
    for (let run = 0; run < Math.max(1, repeat); run += 1) {
      for (const code of codes) {
        keyDown(code)
        await sleep(8)
      }
      await sleep(30 + Math.random() * 30)
      for (const code of [...codes].reverse()) {
        keyUp(code)
        await sleep(8)
      }
      if (run + 1 < Math.max(1, repeat)) await sleep(60)
    }
  }

  /**
   * Type text as Unicode key events, bypassing the keyboard layout. Surrogate pairs are sent
   * as their two UTF-16 code units, which Windows recombines for characters outside the BMP.
   * @param {string} text - text to type.
   */
  async function typeUnicode(text) {
    for (let index = 0; index < text.length; index += 1) {
      const unit = text.charCodeAt(index)
      f.keybd_event(0, unit & 0xff, KEYEVENTF.UNICODE, 0)
      f.keybd_event(0, unit & 0xff, KEYEVENTF.UNICODE | KEYEVENTF.KEYUP, 0)
      await sleep(6 + Math.random() * 10)
    }
  }

  /**
   * Read one window's UTF-16 title.
   * @param {bigint|number} hwnd - window handle or raw address.
   * @returns {string} the title, or `''`.
   */
  function windowTitle(hwnd) {
    const pointer = typeof hwnd === 'bigint' ? koffi.as(hwnd, 'void*') : hwnd
    const length = f.GetWindowTextLengthW(pointer)
    if (length <= 0) return ''
    const buffer = Buffer.alloc((length + 2) * 2)
    f.GetWindowTextW(pointer, buffer, length + 1)
    return buffer.subarray(0, length * 2).toString('utf16le')
  }

  function windowClass(hwnd) {
    const pointer = typeof hwnd === 'bigint' ? koffi.as(hwnd, 'void*') : hwnd
    const buffer = Buffer.alloc(256 * 2)
    const written = f.GetClassNameW(pointer, buffer, 256)
    return written > 0 ? buffer.subarray(0, written * 2).toString('utf16le') : ''
  }

  function windowRect(hwnd) {
    const pointer = typeof hwnd === 'bigint' ? koffi.as(hwnd, 'void*') : hwnd
    const buffer = Buffer.alloc(16)
    if (!f.GetWindowRect(pointer, buffer)) return undefined
    const left = buffer.readInt32LE(0)
    const top = buffer.readInt32LE(4)
    const right = buffer.readInt32LE(8)
    const bottom = buffer.readInt32LE(12)
    return { x: left, y: top, width: right - left, height: bottom - top }
  }

  function processNameOf(hwnd) {
    const pointer = typeof hwnd === 'bigint' ? koffi.as(hwnd, 'void*') : hwnd
    const pidBuffer = Buffer.alloc(4)
    f.GetWindowThreadProcessId(pointer, pidBuffer)
    const pid = pidBuffer.readUInt32LE(0)
    const handle = f.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
    if (!handle) return { pid, process: undefined }
    try {
      const buffer = Buffer.alloc(1024 * 2)
      const sizeBuffer = Buffer.alloc(4)
      sizeBuffer.writeUInt32LE(1024, 0)
      if (!f.QueryFullProcessImageNameW(handle, 0, buffer, sizeBuffer)) return { pid, process: undefined }
      const size = sizeBuffer.readUInt32LE(0)
      const full = buffer.subarray(0, size * 2).toString('utf16le')
      return { pid, process: full.split(/[\\/]/u).pop() }
    } finally {
      f.CloseHandle(handle)
    }
  }

  /**
   * Enumerate top-level windows with their geometry and owning process.
   * @param {{visibleOnly?: boolean, titledOnly?: boolean}} options - filters.
   * @returns {Array<Record<string, any>>} windows in Z order, front first.
   */
  function listWindows(options = {}) {
    const visibleOnly = options.visibleOnly !== false
    const titledOnly = options.titledOnly !== false
    const result = []
    const callback = koffi.register((hwnd) => {
      try {
        if (visibleOnly && !f.IsWindowVisible(hwnd)) return 1
        const title = windowTitle(hwnd)
        if (titledOnly && title === '') return 1
        const rect = windowRect(hwnd)
        const owner = f.GetWindow(hwnd, 4) // GW_OWNER
        const { pid, process } = processNameOf(hwnd)
        result.push({
          hwnd: koffi.address(hwnd).toString(),
          title,
          className: windowClass(hwnd),
          rect,
          pid,
          process,
          minimized: f.IsIconic(hwnd),
          maximized: f.IsZoomed(hwnd),
          owned: Boolean(owner),
        })
      } catch {
        return 1
      }
      return 1
    }, koffi.pointer(EnumWindowsProto))
    try {
      f.EnumWindows(callback, 0)
    } finally {
      koffi.unregister(callback)
    }
    return result
  }

  /** @returns {Record<string, any>|undefined} the foreground window descriptor. */
  function foregroundWindow() {
    const hwnd = f.GetForegroundWindow()
    if (!hwnd) return undefined
    const address = koffi.address(hwnd)
    const { pid, process } = processNameOf(hwnd)
    return {
      hwnd: address.toString(),
      title: windowTitle(hwnd),
      className: windowClass(hwnd),
      rect: windowRect(hwnd),
      pid,
      process,
      minimized: f.IsIconic(hwnd),
      maximized: f.IsZoomed(hwnd),
    }
  }

  /**
   * Bring a window to the foreground, restoring it first when minimized.
   * @param {string} hwnd - handle text as returned by {@link listWindows}.
   * @returns {boolean} whether the window ended up in front.
   */
  async function activateWindow(hwnd) {
    const pointer = koffi.as(BigInt(hwnd), 'void*')
    if (f.IsIconic(pointer)) {
      f.ShowWindow(pointer, SW.RESTORE)
      await sleep(220)
    }
    if (f.SetForegroundWindow(pointer)) {
      await sleep(120)
      return true
    }
    try {
      f.SwitchToThisWindow(pointer, true)
    } catch {
      return false
    }
    await sleep(180)
    const now = f.GetForegroundWindow()
    return Boolean(now) && koffi.address(now).toString() === BigInt(hwnd).toString()
  }

  /**
   * Show, minimize, maximize, restore, or close a window.
   * @param {string} hwnd - handle text.
   * @param {'minimize'|'maximize'|'restore'|'close'} action - what to do.
   * @returns {boolean} whether the request was issued.
   */
  function windowCommand(hwnd, action) {
    const pointer = koffi.as(BigInt(hwnd), 'void*')
    if (action === 'close') return Boolean(f.PostMessageW(pointer, WM_CLOSE, 0, 0))
    const command = action === 'minimize' ? SW.MINIMIZE : action === 'maximize' ? SW.MAXIMIZE : SW.RESTORE
    return Boolean(f.ShowWindow(pointer, command))
  }

  /** @returns {number} the OS double-click interval in milliseconds. */
  function doubleClickTime() {
    try {
      return f.GetDoubleClickTime() || 500
    } catch {
      return 500
    }
  }

  return {
    koffi,
    raw: f,
    ensureDpiAware,
    dpiState: () => dpiState,
    virtualScreen,
    cursorPosition,
    moveCursor,
    captureRect,
    glideTo,
    mouseDown,
    mouseUp,
    pressButton,
    scrollWheel,
    keyCode,
    keyDown,
    keyUp,
    pressChord,
    typeUnicode,
    windowTitle,
    windowClass,
    windowRect,
    listWindows,
    foregroundWindow,
    activateWindow,
    windowCommand,
    doubleClickTime,
  }
}

/** @returns {ReturnType<typeof createApi>} the shared Win32 surface. */
export function win32() {
  if (apiCache === undefined) apiCache = createApi()
  return apiCache
}

/** @returns {boolean} whether this process can drive a Windows desktop at all. */
export function isSupported() {
  return process.platform === 'win32'
}
