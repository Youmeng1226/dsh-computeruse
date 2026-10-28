/**
 * Text clipboard access.
 *
 * Three transports, best first:
 * 1. the Electron main-process `clipboard` module — synchronous and sub-millisecond, available
 *    whenever the host plugin runs inside the desktop app's main process;
 * 2. a PowerShell helper through a UTF-8 temp file — always available on Windows, ~1.5 s per
 *    call, and immune to quoting/encoding damage for Chinese text and newlines;
 * 3. nothing, where both fail: the caller then falls back to Unicode key events.
 *
 * @module dsh-computeruse/clipboard
 */
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PS = process.env.SystemRoot
  ? join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  : 'powershell.exe'

let electronClipboard
let probed = false

/**
 * Resolve the Electron clipboard when the host runs inside the desktop main process.
 * Under `ELECTRON_RUN_AS_NODE` the module resolves to the executable path, so the probe stays
 * negative there and the PowerShell transport takes over.
 * @returns {{writeText: Function, readText: Function}|undefined} the Electron clipboard, if any.
 */
function electronClipboardOf() {
  if (probed) return electronClipboard
  probed = true
  try {
    const electron = createRequire(import.meta.url)('electron')
    if (electron !== null && typeof electron === 'object' && typeof electron.clipboard?.readText === 'function') {
      electronClipboard = electron.clipboard
    }
  } catch {
    electronClipboard = undefined
  }
  return electronClipboard
}

/**
 * Run a PowerShell command without a window and resolve its stdout.
 * @param {string} script - the command text.
 * @returns {Promise<string>} trimmed stdout.
 */
function runPowerShell(script) {
  return new Promise((resolve, reject) => {
    execFile(
      PS,
      ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 20_000, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`clipboard helper failed: ${(stderr || error.message).trim()}`))
          return
        }
        resolve(String(stdout).trim())
      },
    )
  })
}

/** @returns {Promise<string>} the current clipboard text, or `''` when it holds no text. */
export async function readClipboardText() {
  const fast = electronClipboardOf()
  if (fast !== undefined) {
    try {
      return String(fast.readText() ?? '')
    } catch {
      // Fall through to the helper.
    }
  }
  const directory = await mkdtemp(join(tmpdir(), 'dsh-cu-'))
  const out = join(directory, 'clip.txt')
  try {
    const escaped = out.replace(/'/gu, "''")
    await runPowerShell(
      `$ErrorActionPreference='Stop'; try { $t = Get-Clipboard -Raw -ErrorAction Stop } catch { $t = $null }; if ($null -eq $t) { $t = '' }; [IO.File]::WriteAllText('${escaped}', $t, (New-Object Text.UTF8Encoding($false)))`,
    )
    return await readFile(out, 'utf8')
  } catch {
    return ''
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Put text on the clipboard and hand back whatever was there before, in one round trip.
 * @param {string} text - the new clipboard text.
 * @returns {Promise<string>} the previous clipboard text (`''` when it held none).
 */
export async function replaceClipboardText(text) {
  const fast = electronClipboardOf()
  if (fast !== undefined) {
    try {
      const previous = String(fast.readText() ?? '')
      fast.writeText(String(text))
      return previous
    } catch {
      // Fall through to the helper.
    }
  }
  const directory = await mkdtemp(join(tmpdir(), 'dsh-cu-'))
  const previousFile = join(directory, 'previous.txt')
  const nextFile = join(directory, 'next.txt')
  try {
    await writeFile(nextFile, String(text), 'utf8')
    const previousPath = previousFile.replace(/'/gu, "''")
    const nextPath = nextFile.replace(/'/gu, "''")
    await runPowerShell(
      `$ErrorActionPreference='Stop'; try { $old = Get-Clipboard -Raw -ErrorAction Stop } catch { $old = $null }; if ($null -eq $old) { $old = '' }; [IO.File]::WriteAllText('${previousPath}', $old, (New-Object Text.UTF8Encoding($false))); Set-Clipboard -Value ([IO.File]::ReadAllText('${nextPath}', (New-Object Text.UTF8Encoding($false))))`,
    )
    return await readFile(previousFile, 'utf8')
  } catch {
    await writeClipboardText(text).catch(() => {})
    return ''
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Put text on the clipboard.
 * @param {string} text - payload; an empty string clears the text clipboard.
 * @returns {Promise<void>} resolves once the value is committed.
 */
export async function writeClipboardText(text) {
  const fast = electronClipboardOf()
  if (fast !== undefined) {
    try {
      fast.writeText(String(text))
      return
    } catch {
      // Fall through to the helper.
    }
  }
  const directory = await mkdtemp(join(tmpdir(), 'dsh-cu-'))
  const source = join(directory, 'clip.txt')
  try {
    await writeFile(source, text, 'utf8')
    const escaped = source.replace(/'/gu, "''")
    await runPowerShell(
      `$ErrorActionPreference='Stop'; $t = [IO.File]::ReadAllText('${escaped}', (New-Object Text.UTF8Encoding($false))); Set-Clipboard -Value $t`,
    )
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {})
  }
}
