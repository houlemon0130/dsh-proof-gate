import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, harness, testSource } from '../bench/fixture.mjs'
import { apply, normalizeConfig } from '../lib/index.js'

async function setup(t, options = {}) {
  const f = fixture()
  t.after(f.cleanup)
  const h = harness(f.cwd, { verifyCommand: 'exit 1', ...options })
  assert.equal(await h.start(), 'next')
  return { ...h, ...f, edit: () => h.tool('edit', { path: 'src/math.js' }) }
}
test('bounds', () => {
  const c = normalizeConfig({ verifyTimeoutMs: 0, failureLoopThreshold: 12, maxSteersPerTurn: 99 })
  assert.deepEqual([c.verifyTimeoutMs, c.failureLoopThreshold, c.maxSteersPerTurn], [1000, 10, 5])
})
test('auto pass is silent and remembered', async t => {
  const h = await setup(t, { verifyCommand: 'node -v' })
  await h.edit()
  await h.stop()
  await h.stop()
  assert.equal(h.notices.length, 0)
  assert.match(await h.proof(), /silentAutoPasses=1/)
})
test('passing proof before last edit expires, bounded failure, breaker and reset', async t => {
  const h = await setup(t, { verifyCommand: 'node -e "console.error(String(0).repeat(4000));console.error(123);process.exitCode=1"', maxSteersPerTurn: 1 })
  await h.tool('bash', { command: 'npm test' })
  await h.edit()
  await h.start('plugin')
  await h.stop()
  await h.stop()
  assert.equal(h.notices.length, 1)
  const text = h.notices[0].content[0].text
  assert.match(text, /untrusted tool output/)
  assert.match(text, /123\s*$/)
  assert.ok(text.length < 3400)
  await h.start()
  await h.stop()
  assert.equal(h.notices.length, 1)
})
test('failure streak enriches block exactly once', async t => {
  const h = await setup(t)
  const block = { kind: 'block', additionalContexts: ['existing'] }
  for (let i = 1; i <= 4; i++) {
    const decision = await h.tool('bash', { command: 'npm test' }, true, block)
    if (i !== 3) assert.equal(decision, block)
    else {
      assert.equal(decision.kind, 'block')
      const [notice, original] = decision.additionalContexts
      assert.equal(original, 'existing')
      assert.ok([notice, notice.source, notice.content, notice.content[0]].every(Object.isFrozen))
    }
  }
  assert.match(await h.proof(), /failureLoopNudges=1/)
})
test('tampering takes priority over successful verification', async t => {
  const h = await setup(t)
  h.write('math.test.js', testSource.replace('test(', 'test.skip('))
  await h.tool('bash', { command: 'npm test' })
  await h.stop()
  assert.match(h.notices[0].content[0].text, /math\.test\.js.*test\.skip/)
  assert.match(await h.proof(), /tamperingBlocked=1/)
})
test('shell changes to dirty files invalidate proof and pre-existing suppressions are ignored', async t => {
  const h = await setup(t)
  h.write('src/math.js', '// @ts-ignore\n')
  await h.start()
  await h.tool('bash', { command: 'npm test' })
  h.write('src/math.js', '// @ts-ignore\nthrow 1\n')
  await h.tool('bash', { command: 'echo ...' })
  await h.stop()
  assert.equal(h.notices[0].source.summary, 'Verification failed')
})
test('docs skip verification, abort and pause respect agent state', async t => {
  const h = await setup(t)
  h.write('README.md', 'docs')
  await h.tool('apply_patch', { input: '*** Update File: README.md' })
  await h.stop()
  assert.match(await h.proof(), /turnsChecked=0/)
  await h.edit()
  await h.stop(AbortSignal.abort())
  await h.proof('off')
  await h.stop()
  assert.equal(h.notices.length, 0)
  await h.proof('on')
  await h.stop()
  assert.equal(h.notices.length, 1)
  h.dispose()
  assert.throws(() => h.proof())
})
test('blocked verification cannot supply proof, fresh success can', async t => {
  const h = await setup(t)
  await h.edit()
  await h.tool('bash', { command: 'npm test' }, false, { kind: 'block' })
  await h.stop()
  await h.tool('bash', { command: 'pytest -q' })
  await h.stop()
  assert.equal(h.notices.length, 1)
})

test('/proof only accesses commands inside the injected context', () => {
  let command, registrations = 0
  const ctx = {
    on() {},
    get commands() { throw new Error('cannot get property "commands" without inject') },
    effect(fn) { fn() },
    inject(services, callback) {
      if (services[0] !== 'commands') return
      callback({
        effect(fn) { assert.equal(typeof fn(), 'function') },
        commands: { register(spec) { registrations++; command = spec; return () => {} } }
      })
    }
  }
  assert.doesNotThrow(() => apply(ctx))
  assert.equal(registrations, 1)
  assert.equal(command.name, 'proof')
  assert.match(command.description, /review/)
  assert.equal(command.input.hint, '[on|off|review]')
  const agent = {}
  for (const rawInput of [' off ', '', 'on']) {
    const result = command.handler({ agent, rawInput })
    assert.equal(result.kind, 'success')
    assert.match(result.text, rawInput === 'on' ? /^Proof on\n/ : /^Proof off\n/)
  }
  assert.doesNotThrow(() => apply({ on() {} }))
  apply({ on() {}, inject: (_, callback) => callback({ commands: { register() { registrations++ } } }) })
  assert.equal(registrations, 2)
})
