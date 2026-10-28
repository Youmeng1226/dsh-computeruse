// Hook-order regression guard for client.js.
//
// A hook called after an early `return` changes the hook count between renders. React treats
// that as fatal and unmounts the whole `shell.overlay` slot, which makes the launcher badge and
// the status strip disappear without any visible error. This check catches it before shipping.
//
// Run with the harness runtime:
//   $env:ELECTRON_RUN_AS_NODE = 1
//   & "<install dir>\DeepSeek Harness.exe" tests\hooks.mjs
import { readFile } from 'node:fs/promises'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

/* ---------------------------------------------------------------- static scan */

const HOOKS = ['useState', 'useEffect', 'useCallback', 'useRef', 'useMemo', 'useStripHidden', 'useSnapshot']

/** Slice one function body out of the source by brace matching. */
function bodyOf(text, startIndex) {
  let depth = 0
  let started = false
  for (let index = startIndex; index < text.length; index += 1) {
    const char = text[index]
    if (char === '{') {
      depth += 1
      started = true
    } else if (char === '}') {
      depth -= 1
      if (started && depth === 0) return text.slice(startIndex, index + 1)
    }
  }
  return text.slice(startIndex)
}

/**
 * @param {string} label - component function name.
 * @returns {{label: string, ok: boolean, note: string}} whether hooks precede any early return.
 */
function checkComponent(label) {
  const marker = `function ${label}(`
  const at = source.indexOf(marker)
  if (at < 0) return { label, ok: false, note: 'component not found' }
  const body = bodyOf(source, source.indexOf('{', at))
  const lines = body.split('\n')
  const guard = lines.findIndex((line) => /^if \(!data\)/.test(line.trim()))
  if (guard < 0) return { label, ok: true, note: 'no early return' }
  const late = lines.slice(guard + 1).filter((line) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('//')) return false
    return HOOKS.some((hook) => new RegExp(`\\b${hook}\\(`).test(trimmed))
  })
  return {
    label,
    ok: late.length === 0,
    note: late.length === 0 ? 'all hooks precede the early return' : `${late.length} hook call(s) after "if (!data)"`,
  }
}

let ok = true
console.log('[static] hook placement')
for (const label of ['Panel', 'StatusStrip', 'Launcher']) {
  const result = checkComponent(label)
  console.log(`  ${result.ok ? 'ok  ' : 'FAIL'} ${result.label}: ${result.note}`)
  ok = ok && result.ok
}

/* --------------------------------------------------------------- render check */

const counts = new Map()
let owner = '(module)'
const bump = () => counts.set(owner, (counts.get(owner) ?? 0) + 1)

const reactShim = {
  Fragment: Symbol('Fragment'),
  Component: class Component {
    constructor(props) {
      this.props = props ?? {}
      this.state = {}
    }
  },
  createElement(type, props, ...children) {
    const flat = children.flat()
    const merged = Object.assign({}, props)
    if (flat.length > 0) merged.children = flat.length === 1 ? flat[0] : flat
    return { type, props: merged, children: flat }
  },
  useState(initial) {
    bump()
    return [typeof initial === 'function' ? initial() : initial, () => {}]
  },
  useEffect() {
    bump()
  },
  useCallback(fn) {
    bump()
    return fn
  },
  useRef(value) {
    bump()
    return { current: value }
  },
}

let spec
globalThis.window = {
  location: { origin: 'http://127.0.0.1' },
  innerWidth: 1280,
  innerHeight: 800,
  localStorage: { getItem() { return null }, setItem() {}, removeItem() {} },
  addEventListener() {},
  removeEventListener() {},
  __ModuleLoader__: { load(input) { spec = input } },
}
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.setTimeout = () => 0
globalThis.fetch = async () => ({
  ok: true,
  status: 200,
  text: async () => '{"ok":true,"config":{},"status":{"busy":false,"current":null,"entries":[]}}',
})

new Function('window', 'setInterval', 'clearInterval', 'setTimeout', 'fetch', source)(
  globalThis.window,
  globalThis.setInterval,
  globalThis.clearInterval,
  globalThis.setTimeout,
  globalThis.fetch,
)

const mod = spec.factory((id) => {
  if (id === 'react') return reactShim
  if (id === 'react-dom') return { createPortal: (node) => node }
  throw new Error(`unexpected require: ${id}`)
})

const registered = []
mod.apply({
  slots: {
    inject(_name, callback) {
      callback()
    },
    register(definition, component) {
      registered.push({ definition, component })
    },
  },
})

const overlay = registered[0].component()

/** Render twice and compare how many hooks the component asked for. */
function hookStability(label, renderOnce) {
  const measure = () => {
    owner = label
    const before = counts.get(label) ?? 0
    const output = renderOnce()
    const after = counts.get(label) ?? 0
    return { hooks: after - before, output }
  }
  const first = measure()
  const second = measure()
  // A null render is legitimate ("nothing to show yet"); only the hook count must be stable.
  const stable = first.hooks === second.hooks
  console.log(`  ${stable ? 'ok  ' : 'FAIL'} ${label}: hooks ${first.hooks} vs ${second.hooks}, output=${second.output === null ? 'null' : 'element'}`)
  return stable
}

console.log('\n[render] hook stability')
let renderOk = true
for (const child of overlay.children) {
  const inner = child.props.children
  const label = inner.type.name || 'widget'
  renderOk = hookStability(label, () => inner.type(inner.props)) && renderOk
}

const passed = ok && renderOk
console.log(passed ? '\nALL HOOK CHECKS PASSED' : '\nHOOK CHECK FAILED')
process.exitCode = passed ? 0 : 1
