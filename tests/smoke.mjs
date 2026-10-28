/**
 * Static self-check for dsh-computeruse: schema compliance, registration shape, and prompt
 * section — nothing here touches the real screen or injects input.
 *
 * Run it with the harness' own Node runtime (the app executable with ELECTRON_RUN_AS_NODE):
 *   $env:ELECTRON_RUN_AS_NODE=1
 *   & "<install dir>\DeepSeek Harness.exe" tests\smoke.mjs
 */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { apply, DEFAULT_CONFIG, inject, name } from '../lib/index.js'

const failures = []
const ok = (label, condition, detail = '') => {
  if (condition) {
    console.log(`  ok   ${label}`)
  } else {
    failures.push(label)
    console.log(`  FAIL ${label}${detail === '' ? '' : ` — ${detail}`}`)
  }
}

console.log(`plugin: ${name} (inject: ${inject.join(', ')})`)

const registered = []
const sections = []
const ctx = {
  get: () => undefined,
  logger: { info: () => {}, warn: () => {} },
  tools: { register: (definition) => (registered.push(definition), () => {}) },
  inject: (deps, callback) => {
    if (deps.includes('systemPrompt')) callback({ systemPrompt: { section: (section) => sections.push(section) } })
  },
  on: () => {},
}

apply(ctx, DEFAULT_CONFIG)

console.log('\n[registration]')
ok('two tools registered', registered.length === 2, String(registered.length))
ok('names are stable', registered.map((tool) => tool.name).join(',') === 'computer_screen,computer_act')
ok('prompt section registered', sections.length === 1 && sections[0].name === 'computeruse')
ok('prompt section keeps literal braces', sections[0]?.interpolate === false)

let toolsModule
const moduleRoots = [
  () => (process.resourcesPath ? join(process.resourcesPath, 'app', 'dsh', 'node_modules') : undefined),
  () => (process.resourcesPath ? join(process.resourcesPath, 'app.asar.unpacked', 'dsh', 'node_modules') : undefined),
  () => (process.execPath ? join(dirname(process.execPath), 'resources', 'app', 'dsh', 'node_modules') : undefined),
]
const loadToolsModule = () => {
  try {
    return createRequire(import.meta.url)('@deepseek-ai/dsh-tools')
  } catch {
    void 0
  }
  for (const root of moduleRoots) {
    const directory = root()
    if (!directory) continue
    try {
      return createRequire(join(directory, 'index.js'))('@deepseek-ai/dsh-tools')
    } catch {
      void 0
    }
  }
  return undefined
}
toolsModule = loadToolsModule()
if (toolsModule === undefined) console.log('  note  harness package not resolvable here; skipping schema guard checks')

console.log('\n[schema]')
for (const tool of registered) {
  ok(`${tool.name} declares parameters`, tool.parameters?.type === 'object')
  ok(`${tool.name} declares output.render`, typeof tool.output?.render === 'function')
  if (toolsModule !== undefined) {
    try {
      toolsModule.assertSupportedJsonSchema(tool.parameters)
      toolsModule.assertSupportedJsonSchema(tool.output.schema)
      ok(`${tool.name} accepted by the harness schema guard`, true)
    } catch (error) {
      ok(`${tool.name} accepted by the harness schema guard`, false, error.message)
    }
  }
}

if (toolsModule !== undefined) {
  console.log('\n[argument validation]')
  const act = registered.find((tool) => tool.name === 'computer_act')
  const violations = (args) => toolsModule.validateJsonSchemaValue(act.parameters, args, 'args').length
  ok('rejects a missing action', violations({}) === 1)
  ok('rejects an unknown action', violations({ action: 'teleport' }) === 1)
  ok('accepts a plain click', violations({ action: 'click', x: 10, y: 20 }) === 0)
  ok('rejects an unknown property', violations({ action: 'click', x: 1, y: 1, nope: true }) === 1)
}

console.log('\n[render]')
const screen = registered.find((tool) => tool.name === 'computer_screen')
const parts = screen.output.render({}, { ok: true, note: 'hello' })
ok('renders a text part', Array.isArray(parts) && parts[0]?.type === 'text')

console.log(failures.length === 0 ? '\nALL CHECKS PASSED' : `\n${failures.length} CHECK(S) FAILED`)
process.exitCode = failures.length === 0 ? 0 : 1
