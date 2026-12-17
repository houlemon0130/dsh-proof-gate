import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { detectVerifyCommand, runVerify } from '../lib/verifier.js'

function folder(t) {
  const dir = mkdtempSync(join(process.cwd(), '.proof-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('Node detection, lockfiles and explicit priority', t => {
  const cwd = folder(t)
  const write = (file, data = '') => writeFileSync(join(cwd, file), data)
  const pkg = scripts => write('package.json', JSON.stringify({ scripts }))
  const detect = () => detectVerifyCommand(cwd)
  write('.dsh-proof-gate.json', '{')
  pkg({ test: 'echo "Error: no test specified" && exit 1' })
  assert.equal(detect(), null)
  pkg({ typecheck: 'tsc', lint: 'eslint' })
  assert.equal(detect(), 'npm run typecheck')
  pkg({ test: 'jest' })
  assert.equal(detect(), 'npm test')
  write('yarn.lock')
  assert.equal(detect(), 'yarn test')
  write('pnpm-lock.yaml')
  assert.equal(detect(), 'pnpm test')
  pkg({ verify: 'custom', test: 'jest' })
  assert.equal(detect(), 'pnpm run verify')
  write('.dsh-proof-gate.json', '{"verifyCommand":"make test"}')
  assert.equal(detect(), 'make test')
  assert.equal(detectVerifyCommand(cwd, { verifyCommand: 'make check' }), 'make check')
})
for (const [file, cmd] of [['pyproject.toml','pytest -q'], ['pytest.ini','pytest -q'], ['tests/test_a.py','pytest -q'], ['go.mod','go test ./...'], ['Cargo.toml','cargo test --quiet']]) {
  test(file, t => {
    const cwd = folder(t)
    mkdirSync(join(cwd, 'tests'))
    writeFileSync(join(cwd, file), '')
    assert.equal(detectVerifyCommand(cwd), cmd)
  })
}
test('pass, fail and bounded tail', async () => {
  assert.equal((await runVerify('node -v')).ok, true)
  const result = await runVerify('node -e "console.error(1);process.exit(1)"')
  assert.equal(result.ok, false)
  assert.match(result.output, /1/)
})
const wait = 'node -e "setTimeout(()=>{},5000)"'
test('timeout', async () => assert.equal((await runVerify(wait, { timeoutMs: 80 })).timedOut, true))
test('abort', async () => {
  const ac = new AbortController()
  const pending = runVerify(wait, { signal: ac.signal })
  ac.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})
