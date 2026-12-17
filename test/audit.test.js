import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import * as zlib from 'node:zlib'
import { audit, scan } from '../scripts/audit-sessions.mjs'

test('audit counts only completed tool calls and emits anonymous aggregates', t => {
  const home = mkdtempSync(join(process.cwd(), '.proof-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dir = join(home, '.codex/sessions')
  mkdirSync(dir, { recursive: true })
  const events = []
  function call(name, args, code = 0) {
    const call_id = String(events.length)
    events.push({ type: 'function_call', call_id, name, arguments: JSON.stringify(args) },
      { type: 'function_call_output', call_id, output: 'Process exited with code ' + code })
  }
  call('write', { path: 'private.js' })
  call('exec_command', { cmd: 'npm test' })
  events.push({ type: 'user_message', message: 'secret' })
  call('edit', { path: 'private.js' })
  for (let i = 0; i < 4; i++) call('bash', { command: 'pytest' }, 1)
  writeFileSync(join(dir, 'session.jsonl'), events.map(payload => JSON.stringify({ payload })).join('\n'))
  assert.deepEqual(scan(home), { sessions: 1, codingTurns: 2, withoutPassingProof: 1, failureStreaks: 1 })
})

function v4Lines() {
  const rows = []
  function tool(name, args, isError = false) {
    const callId = String(rows.length)
    rows.push({ type: 'tool/call', data: { callId, name, arguments: args } },
      { type: 'tool/result', data: { message: { toolCallId: callId, isError, content: [] } } })
  }
  rows.push({ type: 'turn/start' })
  tool('edit', '{"file_path":"src/a.js"}')
  rows.push({ type: 'user/message', data: { message: { source: { kind: 'plugin' } } } })
  tool('bash', '{"command":"npm test"}')
  rows.push({ type: 'turn/start' })
  tool('write', { path: 'src/b.js' })
  tool('bash', { command: 'npm test' }, true)
  rows.push({ type: 'user/message', data: { message: { source: { kind: 'user' } } } })
  tool('edit', { path: 'src/c.js' })
  rows.push({ type: 'user/message', data: { message: {} } })
  tool('edit', { path: 'src/d.js' })
  return rows.map(row => JSON.stringify(row) + '\n')
}

test('DSH v4 counts user turns and requires successful proof after edits', () => {
  const stats = { codingTurns: 0, withoutPassingProof: 0, failureStreaks: 0 }
  audit(v4Lines(), stats)
  assert.deepEqual(stats, { codingTurns: 4, withoutPassingProof: 3, failureStreaks: 0 })
})

test('scan reads concatenated DSH frames and skips damaged frames', {
  skip: typeof zlib.zstdDecompressSync !== 'function'
}, t => {
  const home = mkdtempSync(join(process.cwd(), '.proof-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dir = join(home, '.dsh/sessions/example')
  mkdirSync(dir, { recursive: true })
  const frames = v4Lines().map(line => zlib.zstdCompressSync(line))
  frames.splice(2, 0, Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0xff]))
  frames.push(frames[0].subarray(0, 7))
  writeFileSync(join(dir, 'session.v4.jsonl.zstd'), Buffer.concat(frames))
  assert.deepEqual(scan(home), { sessions: 1, codingTurns: 4, withoutPassingProof: 3, failureStreaks: 0 })
})
