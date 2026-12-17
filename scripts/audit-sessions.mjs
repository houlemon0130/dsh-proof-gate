import * as zlib from 'node:zlib'
import { readdirSync, statSync, openSync, closeSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { classify } from '../lib/tools.js'

function parse(text) {
  try { return JSON.parse(text) } catch { return null }
}

export function audit(lines, stats) {
  const calls = new Map()
  let dirty = false, passed = false, previous, failures = 0
  function finish() {
    if (dirty) {
      stats.codingTurns++
      if (!passed) stats.withoutPassingProof++
    }
    dirty = passed = false
    previous = undefined
    failures = 0
    calls.clear()
  }
  function result(id, event) {
    const call = calls.get(id)
    if (!call) return
    calls.delete(id)
    const output = event.output ?? event.content
    const exit = typeof output === 'string' ? output.match(/^(?:Process exited with code|Exit code:)\s*(-?\d+)/im)?.[1] : undefined
    const code = event.exitCode ?? exit
    const error = event.isError ?? event.is_error
    const failed = error === true || (code != null && Number(code) !== 0)
    failures = failed ? (previous === call.name ? failures + 1 : 1) : 0
    previous = call.name
    if (failures === 3) stats.failureStreaks++
    if (failed) return
    if (call.edits?.length) { dirty = true; passed = false }
    if (call.verify && (error === false || Number(code) === 0 || event.type === 'tool_result')) passed = true
  }
  for (const line of lines) {
    const row = parse(line)
    const data = row?.data
    if (row?.type === 'turn/start' || row?.type === 'user/message') {
      const source = data?.message?.source
      if (row.type === 'turn/start' || !source || source.kind === 'user') finish()
      continue
    }
    if (row?.type === 'tool/call' && data?.callId != null) {
      calls.set(data.callId, { name: data.name, ...classify({ name: data.name, arguments: data.arguments }) })
      continue
    }
    if (row?.type === 'tool/result' && data?.message) {
      result(data.message.toolCallId, data.message)
      continue
    }
    const event = row?.payload ?? row
    const msg = event?.message && typeof event.message === 'object' ? event.message : event
    if (!msg) continue
    const blocks = Array.isArray(msg.content) ? msg.content : []
    if (msg.type === 'user_message' || (msg.role === 'user' && !blocks.some(b => b?.type === 'tool_result') && (!msg.source || msg.source.kind === 'user'))) finish()
    for (const item of [msg, ...blocks]) {
      if (!item) continue
      const id = item.call_id ?? item.tool_use_id ?? item.toolCallId ?? item.callId ?? item.id
      if (['tool_use', 'function_call', 'custom_tool_call', 'tool-call', 'tool_call', 'toolCall'].includes(item.type)) {
        calls.set(id, { name: item.name, ...classify({ name: item.name, arguments: item.arguments ?? item.input }) })
      } else if (['tool_result', 'function_call_output', 'custom_tool_call_output', 'tool-result', 'toolResult'].includes(item.type) || item.role === 'tool') result(id, item)
    }
  }
  finish()
}

const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

function decodeFrames(buffer) {
  const chunks = []
  let remaining = 32 * 1024 * 1024
  let start = buffer.indexOf(magic)
  while (start >= 0 && remaining > 0) {
    const next = buffer.indexOf(magic, start + magic.length)
    const frame = buffer.subarray(start, next < 0 ? buffer.length : next)
    try {
      const chunk = zlib.zstdDecompressSync(frame, { maxOutputLength: remaining })
      chunks.push(chunk)
      remaining -= chunk.length
    } catch {
      // A corrupt or unfinished frame must not hide later complete records.
      chunks.push(Buffer.from('\n'))
    }
    start = next
  }
  return Buffer.concat(chunks).toString('utf8')
}

export function scan(home) {
  const stats = { sessions: 0, codingTurns: 0, withoutPassingProof: 0, failureStreaks: 0 }
  const recent = []
  function visit(dir, depth, budget) {
    if (!depth || budget.left <= 0) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries.reverse()) {
      if (--budget.left < 0) break
      const path = join(dir, entry.name)
      if (entry.isDirectory()) visit(path, depth - 1, budget)
      if (!entry.isFile() || !/\.jsonl(?:\.zstd)?$/.test(entry.name)) continue
      const compressed = entry.name.endsWith('.zstd')
      if (compressed && typeof zlib.zstdDecompressSync !== 'function') continue
      try {
        const { size, mtimeMs } = statSync(path)
        recent.push({ path, size, mtimeMs, compressed })
      } catch {}
    }
  }
  for (const dir of ['.dsh/sessions', '.codex/sessions', '.claude/projects']) visit(join(home, dir), 8, { left: 10000 })
  for (const { path, size, compressed } of recent.sort((a,b) => b.mtimeMs - a.mtimeMs).slice(0, 100)) {
    let fd
    try {
      fd = openSync(path, 'r')
      const buffer = Buffer.alloc(Math.min(size, (compressed ? 2 : 1) * 1024 * 1024))
      const n = readSync(fd, buffer, 0, buffer.length, size - buffer.length)
      const text = compressed ? decodeFrames(buffer.subarray(0, n)) : buffer.toString('utf8', 0, n)
      const lines = text.split('\n')
      if (!compressed && size > buffer.length) lines.shift()
      audit(lines, stats)
      stats.sessions++
    } catch {} finally { if (fd !== undefined) closeSync(fd) }
  }
  return stats
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(scan(homedir()), null, 2))
