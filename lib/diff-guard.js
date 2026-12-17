import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { isCode } from './tools.js'

const run = promisify(execFile)
const limit = 512 * 1024
const skip = /\b(?:it|test|describe|suite)\.(?:skip|only)\s*\(|\b(?:xit|xtest|xdescribe)\s*\(|@pytest\.mark\.skip\b|@Disabled\b|@Ignore\b|\bt\.Skip\s*\(/
const suppress = /@ts-(?:ignore|nocheck)\b|eslint-disable(?:-next-line|-line)?\b|#\s*type:\s*ignore\b|#\s*noqa\b/
const assertion = /\b(?:expect\s*\(|assert(?:Equal)?\b)/
const testFile = /\.(?:test|spec)\.|(?:^|\/)(?:tests\/|test_[^/]+\.py$)|_test\.go$/

export function scanDiff(diff, path = '', visit) {
  const findings = []
  let removed, added, hunk = false
  function finish() {
    if (removed && !added && testFile.test(path)) findings.push({ path, reason: 'assertion removed', snippet: removed })
    removed = undefined
    added = false
  }
  let oldLine = 1, newLine = 1
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) { finish(); hunk = false; continue }
    if (line.startsWith('@@')) {
      hunk = true
      const range = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line)
      if (range) { oldLine = +range[1]; newLine = +range[2] }
      continue
    }
    if (!hunk && /^(\+\+\+|---) /.test(line)) {
      const file = line.slice(4).split('\t')[0].replace(/^[ab]\//, '')
      if (file !== '/dev/null') path = file
      continue
    }
    if (line.startsWith(' ')) { oldLine++; newLine++; continue }
    if (line.startsWith('-')) visit?.(path, oldLine++, line)
    if (line.startsWith('+')) visit?.(path, newLine++, line)
    const snippet = line.slice(1).trim().slice(0, 200)
    if (line.startsWith('-') && assertion.test(line)) removed = snippet
    if (!line.startsWith('+')) continue
    if (assertion.test(line)) added = true
    const reason = skip.test(line) ? 'test skipped or narrowed' : suppress.test(line) ? 'check suppressed' : null
    if (reason) findings.push({ path, reason, snippet })
  }
  finish()
  return findings
}

async function git(cwd, args, signal) {
  const { stdout } = await run('git', ['-c', 'core.quotePath=false', ...args], { cwd, signal, maxBuffer: limit, timeout: 10000 })
  return stdout
}

export async function snapshot(cwd, signal) {
  if (!cwd) return null
  try {
    const files = new Map()
    const entries = (await git(cwd, ['status', '--porcelain', '-z', '-uall', '--no-renames', '--', '.'], signal)).split('\0')
    const prefix = !entries[0] || existsSync(join(cwd, '.git')) ? '' : (await git(cwd, ['rev-parse', '--show-prefix'], signal)).trimEnd()
    for (const entry of entries) {
      if (!entry) continue
      const path = entry.slice(3 + prefix.length)
      if (!isCode(path)) continue
      const info = await lstat(join(cwd, path), { bigint: true }).catch(() => null)
      files.set(path, entry.slice(0, 2) + ':' + info?.mtimeNs + ':' + info?.size)
    }
    return files
  } catch { signal?.throwIfAborted(); return null }
}

export function changes(before, after) {
  const paths = new Set([...(before?.keys() ?? []), ...(after?.keys() ?? [])])
  return [...paths].filter(path => before?.get(path) !== after?.get(path))
}

export async function auditDiff(cwd, files, signal) {
  return (await analyzeDiff(cwd, files, signal)).tampering
}

async function trackedDiff(cwd, paths, signal) {
  if (!paths.length) return ''
  const args = ['diff', '--unified=0', '--no-ext-diff', '--no-textconv', '--no-color', '--relative', '--no-renames']
  try {
    return await git(cwd, [...args, 'HEAD', '--', ...paths], signal)
  } catch (error) {
    signal?.throwIfAborted()
    if (error.code !== 128) throw error
    return git(cwd, [...args, '--', ...paths], signal)
  }
}

export async function analyzeDiff(cwd, files, signal) {
  const entries = [...(files ?? [])].filter(([path]) => isCode(path))
  const paths = entries.filter(([, status]) => !status.startsWith('??')).map(([path]) => ':(literal)' + path)
  const tracked = await trackedDiff(cwd, paths, signal)
  const hash = createHash('sha256').update(tracked)
  let lines = 0, markers = 0, todos = 0, comments = 0, code = 0
  let header, diff = '', room = 24 * 1024
  function visit(path, number, line) {
    lines++
    if (room > 0) {
      const row = (header === path ? '' : 'File: ' + path + '\n') + line[0] + number + ' ' + line.slice(1) + '\n'
      header = path
      const bytes = Buffer.byteLength(row)
      if (bytes <= room) diff += row
      else diff += Buffer.from(row).subarray(0, room).toString().replace(/\uFFFD$/, '')
      room -= bytes
    }
    if (line[0] !== '+') return
    const value = line.slice(1).trim()
    if (!value) return
    if (/backwards?[-_ ]compat|legacy[-_ ]fallback|temporary[-_ ]hack|向后兼容|临时兜底/i.test(value)) markers++
    todos += value.match(/\b(?:TODO|FIXME|HACK)\b/g)?.length ?? 0
    if (/^(?:\/\/|\/\*|\*|#|-- |<!--)/.test(value)) comments++
    else code++
  }
  const tampering = scanDiff(tracked, '', visit)
  let left = limit - Buffer.byteLength(tracked)
  for (const [path, status] of entries) {
    if (!status.startsWith('??')) continue
    const file = join(cwd, path)
    const info = await lstat(file)
    if (!info.isFile() || info.size > left) continue
    left -= info.size
    const source = await readFile(file, { encoding: 'utf8', signal })
    if (!source || source.includes('\0')) continue
    hash.update('\0' + path + '\0' + source)
    tampering.push(...scanDiff('@@\n+' + source.replace(/\n$/, '').replaceAll('\n', '\n+'), path, visit))
  }
  const count = entries.length
  const tier = lines >= 200 || count >= 6 ? 'large' : lines >= 50 || count >= 3 ? 'medium' : 'small'
  const lenses = ['Skeptic']
  if (tier !== 'small') lenses.push('Architect')
  if (tier === 'large') lenses.push('Minimalist')
  const hygiene = []
  if (markers) hygiene.push('Compatibility or temporary hack markers: ' + markers)
  if (todos) hygiene.push('TODO/FIXME/HACK: ' + todos)
  if (comments >= 8 && comments / (comments + code) > 0.45) hygiene.push('High comment ratio: ' + comments + '/' + (comments + code))
  return { tier, lines, files: count, lenses, hygiene, diff, tampering, fingerprint: hash.digest('hex') }
}
