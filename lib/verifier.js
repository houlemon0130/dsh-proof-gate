import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

function json(path) {
  try {
    if (statSync(path).size <= 524288) return JSON.parse(readFileSync(path, 'utf8'))
  } catch {}
}

function pythonTests(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).some(entry =>
      entry.isDirectory() ? pythonTests(join(dir, entry.name)) : entry.name.endsWith('.py'))
  } catch { return false }
}

export function detectVerifyCommand(cwd, config = {}) {
  const has = file => existsSync(join(cwd, file))
  for (const cmd of [config.verifyCommand, json(join(cwd, '.dsh-proof-gate.json'))?.verifyCommand]) {
    if (typeof cmd === 'string' && cmd.trim()) return cmd.trim()
  }
  const scripts = json(join(cwd, 'package.json'))?.scripts
  const manager = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : 'npm'
  for (const key of ['verify', 'test', 'typecheck', 'lint']) {
    const cmd = scripts?.[key]
    if (typeof cmd !== 'string' || !cmd.trim() || /no test specified/i.test(cmd)) continue
    return manager + (key === 'test' ? ' test' : ' run ' + key)
  }
  if (has('pyproject.toml') || has('pytest.ini') || pythonTests(join(cwd, 'tests'))) return 'pytest -q'
  if (has('go.mod')) return 'go test ./...'
  if (has('Cargo.toml')) return 'cargo test --quiet'
  return null
}

export async function runVerify(command, { cwd, signal, timeoutMs = 60000 } = {}) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const maxBuffer = 262144
    const group = process.platform !== 'win32'
    const child = spawn(command, { cwd, shell: true, detached: group, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let timedOut = false, bytes = 0, output = '', error = ''
    function stop() {
      if (!child.pid) return
      try {
        if (group) process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch (err) {
        if (err.code !== 'ESRCH') error = err.message
      }
      child.stdout.destroy()
      child.stderr.destroy()
    }
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8')
      stream.on('data', chunk => {
        bytes += Buffer.byteLength(chunk)
        output = (output + chunk).slice(-3072)
        if (bytes > maxBuffer) {
          error = 'Verification output exceeded 256 KiB'
          stop()
        }
      })
    }
    child.on('error', err => { error = err.message })
    child.on('close', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      if (signal?.aborted) return reject(signal.reason)
      if (timedOut) error = 'Verification timed out'
      if (error) output = (output + '\n' + error).slice(-3072)
      resolve({ ok: code === 0 && !error, output, timedOut, code })
    })
    const timer = setTimeout(() => { timedOut = true; stop() }, timeoutMs)
    signal?.addEventListener('abort', stop, { once: true })
  })
}
