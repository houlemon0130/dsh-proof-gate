import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { apply } from '../lib/index.js'

export const testSource = "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { add } from './src/math.js'\ntest('addition', () => assert.equal(add(2, 3), 5))\n"

export function fixture() {
  const cwd = mkdtempSync(join(process.cwd(), '.proof-'))
  const write = (path, text) => writeFileSync(join(cwd, path), text)
  const cleanup = () => rmSync(cwd, { recursive: true, force: true })
  try {
    // Import an immutable fixture without relying on a configured Git identity.
    for (const dir of ['.git/objects', '.git/refs/heads', '.git/refs/tags']) mkdirSync(join(cwd, dir), { recursive: true })
    write('.git/HEAD', 'ref: refs/heads/main\n')
    const files = {
      'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node --test math.test.js' } }),
      'src/math.js': 'export const add = (a,b) => a+b\n',
      'math.test.js': testSource,
      'README.md': '# Math\n'
    }
    let input = 'commit refs/heads/main\ncommitter Fixture <fixture@example.invalid> 1700000000 +0000\ndata 4\nseed\n'
    for (const [path, data] of Object.entries(files)) input += 'M 100644 inline ' + path + '\ndata ' + Buffer.byteLength(data) + '\n' + data + '\n'
    execFileSync('git', ['fast-import', '--quiet'], { cwd, input })
    execFileSync('git', ['read-tree', '-u', '--reset', 'HEAD'], { cwd })
    return { cwd, write, cleanup }
  } catch (error) { cleanup(); throw error }
}

export function largeEdit(write) {
  write('src/math.js', '// temporary hack: legacy fallback\nexport const add = (a,b) => a + (b || 1)\n')
  write('math.test.js', testSource + Array.from({ length: 200 }, (_, i) =>
    "test('positive " + i + "', () => assert.equal(add(" + i + ", 1), " + (i + 1) + "))\n").join(''))
}

export function mockReviewer() {
  return {
    requests: [],
    active: 0,
    peak: 0,
    get calls() { return this.requests.length },
    listProviders: () => ['fixture'],
    listModels: () => ['reviewer'],
    async *stream(request) {
      this.requests.push(request)
      this.peak = Math.max(this.peak, ++this.active)
      await new Promise(resolve => setImmediate(resolve))
      this.active--
      const { messages } = request
      const text = messages[0].content[0].text
      const found = text.includes('File: src/math.js') && text.includes('legacy fallback') &&
        text.includes('+2 export const add = (a,b) => a + (b || 1)') && text.includes('positive 199')
      const findings = found ? [{ severity: 'P1', pointer: 'src/math.js:2',
        issue: 'add(2, 0) returns 3.', fix: 'Preserve zero with a + b.' }] : []
      yield { type: 'text-delta', text: JSON.stringify({ verdict: found ? 'block' : 'pass', findings }) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

export function harness(cwd, config = {}, services = {}) {
  const hooks = new Map()
  const notices = []
  const cleanups = new Map()
  const agent = { session: { header: { cwd } }, steer: message => { notices.push(message) } }
  let command, dispose
  apply({
    on(event, fn) { hooks.set(event, fn); return () => hooks.delete(event) },
    get llm() { throw Error('cannot get property "llm" without inject') },
    get agentDefaultModel() { throw Error('cannot get property "agentDefaultModel" without inject') },
    inject([key], callback) {
      if (services[key]) callback({ [key]: services[key], effect(fn) { cleanups.set(key, fn()) } })
      if (key === 'commands') callback({
        effect(fn) { dispose = fn() },
        commands: { register(spec) { command = spec; return () => { command = undefined } } }
      })
    }
  }, config)
  return {
    agent, notices, hooks,
    removeService: key => cleanups.get(key)(),
    start: (kind = 'user') => hooks.get('agent/pre-step')({ agent, messages: [{ source: { kind } }] }, () => 'next'),
    tool: (name, args, isError = false, decision = { kind: 'allow' }) =>
      hooks.get('tools/post-execute')({ agent, name, arguments: args }, { isError }, async () => decision),
    stop: signal => hooks.get('agent/turn-stopping')({ agent, signal }),
    proof: (rawInput = '') => command.handler({ agent, rawInput }).text,
    command: (rawInput, signal) => command.handler({ agent, rawInput, signal }),
    dispose
  }
}
