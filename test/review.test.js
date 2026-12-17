import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, harness, largeEdit, mockReviewer } from '../bench/fixture.mjs'
import { analyzeDiff, snapshot } from '../lib/diff-guard.js'
import { reviewDiff, resolveReviewerModel } from '../lib/reviewer.js'
import { normalizeConfig } from '../lib/index.js'

function setup(t) {
  const f = fixture()
  t.after(f.cleanup)
  return f
}

test('review config bounds and defaults', () => {
  const c = normalizeConfig()
  assert.deepEqual([c.adversarialReview, c.maxReviewRounds, c.reviewTimeoutMs, c.preferCrossModel], ['large', 2, 45000, false])
  assert.equal(normalizeConfig({ maxReviewRounds: 99 }).maxReviewRounds, 3)
  assert.equal(normalizeConfig({ reviewTimeoutMs: 0 }).reviewTimeoutMs, 5000)
})

test('line and file boundaries count deletions, additions and untracked code only', async t => {
  const { cwd, write } = setup(t)
  const read = async () => analyzeDiff(cwd, await snapshot(cwd))
  write('README.md', 'test.skip()\n'.repeat(222))
  for (const [lines, tier] of [[49, 'small'], [50, 'medium'], [199, 'medium'], [200, 'large']]) {
    write('src/math.js', 'x\n'.repeat(lines - 1))
    const a = await read()
    assert.deepEqual([a.lines, a.tier, a.files, a.tampering.length], [lines, tier, 1, 0])
    assert.match(a.diff, /File: src\/math.js\n-1 export.*\n\+1 x/)
  }
  write('src/math.js', 'x')
  for (let i = 2; i <= 6; i++) {
    write(i + '.js', 'y')
    const a = await read()
    assert.equal(a.tier, i === 6 ? 'large' : i >= 3 ? 'medium' : 'small')
    assert.equal(a.lines, i + 1)
  }
})

test('advisories, capped prompt and full content fingerprint', async t => {
  const { cwd, write } = setup(t)
  const source = '// TODO FIXME HACK 向后兼容\n// 临时兜底\n' + '// comment\n'.repeat(6) + '字'.repeat(10000)
  write('new.js', source)
  const a = await analyzeDiff(cwd, await snapshot(cwd))
  assert.equal(a.hygiene.length, 3)
  assert.match(a.hygiene.join(' '), /HACK: 3/)
  assert.deepEqual(a.tampering, [])
  assert.ok(Buffer.byteLength(a.diff) <= 24576)
  write('new.js', source + 'x')
  assert.notEqual((await analyzeDiff(cwd, await snapshot(cwd))).fingerprint, a.fingerprint)
})

test('explicit, alternate, default, agent and discovery selection', async () => {
  const llm = { listProviders: () => ['a', { id: 'b' }], listModels: () => ['', { id: 'first' }] }
  const agent = { options: { provider: 'a', model: 'current' } }
  const defaults = { currentSelection: async () => ({ provider: 'd', model: 'default' }) }
  const prefer = { preferCrossModel: true }
  assert.deepEqual(await resolveReviewerModel(llm, defaults, agent, { ...prefer, reviewProvider: 'x', reviewModel: 'z' }), { provider: 'x', model: 'z' })
  assert.deepEqual(await resolveReviewerModel(llm, defaults, agent, prefer), { provider: 'b', model: 'first' })
  assert.deepEqual(await resolveReviewerModel(llm, defaults, agent), await defaults.currentSelection())
  assert.deepEqual(await resolveReviewerModel(llm, null, agent), agent.options)
  assert.deepEqual(await resolveReviewerModel(llm), { provider: 'a', model: 'first' })
})

const analysis = { lenses: ['Skeptic'], hygiene: ['hint'], diff: 'File: a.js\n+1 bug' }
const agent = { options: { provider: 'a', model: 'm' } }
const run = (stream, extra) => reviewDiff({ analysis, llm: { stream }, agent, ...extra })

test('frozen fresh stream, strict JSON and strict blockers', async () => {
  for (const reason of ['stop', { kind: 'stop' }]) {
    let input
    const item = { lens: 'Skeptic', pointer: 'a.js:1', issue: 'broken', fix: 'repair', severity: 'P1' }
    const result = await run(async function* (request) {
      input = request
      const findings = [item, { ...item, severity: 'P0' }, { ...item, severity: 'minor' }, { ...item, pointer: 'a.js' }, { ...item, issue: ' ' }]
      yield { type: 'text-delta', text: JSON.stringify({ verdict: 'block', findings }) }
      yield { type: 'finish', reason }
    })
    assert.deepEqual(result.blockers.map(f => f.severity), ['P0'])
    assert.deepEqual(Object.keys(input).sort(), ['maxTokens', 'messages', 'model', 'provider', 'signal', 'system'])
    assert.equal(input.maxTokens, 4096)
    const [m] = input.messages
    assert.deepEqual(m.source, { kind: 'plugin', plugin: 'dsh-proof-gate' })
    assert.ok([input.messages, m, m.source, m.content, m.content[0]].every(Object.isFrozen))
    assert.match(m.content[0].text, /hint/)
    assert.match(input.system, /untrusted/)
  }
})

test('unavailable, invalid, interrupted and hanging streams fail open', async () => {
  assert.equal(await run(undefined), null)
  assert.equal(await run(() => { throw Error() }), null)
  assert.equal(await run(async function* () { yield { type: 'text-delta', text: 'bad' } }), null)
  for (const reason of ['error', { kind: 'aborted' }]) {
    assert.equal(await run(async function* () {
      yield { type: 'text-delta', text: '{"verdict":"pass","findings":[]}' }
      yield { type: 'finish', reason }
    }), null)
  }
  const hang = () => new Promise(() => {})
  assert.equal(await run(hang, { signal: AbortSignal.abort() }), null)
  assert.equal(await run(hang, { config: { reviewTimeoutMs: 10 } }), null)
})

test('late stream rejection after review timeout stays handled', async t => {
  const unhandled = []
  const record = reason => unhandled.push(reason)
  process.on('unhandledRejection', record)
  t.after(() => process.off('unhandledRejection', record))

  let rejectStream, streamSignal
  const stream = ({ signal }) => new Promise((_, reject) => {
    streamSignal = signal
    rejectStream = reject
  })
  assert.equal(await run(stream, { config: { reviewTimeoutMs: 10 } }), null)
  assert.equal(streamSignal.aborted, true)
  rejectStream(new Error('late provider failure'))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(unhandled, [])
})

test('Lead Judgment stops after two rounds even with spare steers', async t => {
  const { cwd, write } = setup(t)
  const llm = mockReviewer()
  const h = harness(cwd, { checkVerify: false, maxSteersPerTurn: 5 }, { llm })
  await h.start()
  largeEdit(write)
  await h.stop()
  await h.stop()
  await h.stop()
  assert.equal(llm.calls, 6)
  assert.match(h.notices[1].content[0].text, /Lead Judgment.*CONTESTED.*Round 2\/2[\s\S]*src\/math.js:2/)
  assert.match(h.proof(), /reviewsBlocked=2/)
  assert.equal((await h.command('review')).kind, 'success')
  assert.equal(llm.calls, 9)
})

test('configured threshold, fresh proof, pass cache, changed content and service cleanup', async t => {
  const { cwd, write } = setup(t)
  const llm = mockReviewer()
  const agentDefaultModel = { currentSelection: () => ({ provider: 'host', model: 'default' }) }
  const h = harness(cwd, { verifyCommand: 'node -v', adversarialReview: 'all' }, { llm, agentDefaultModel })
  await h.start()
  write('new.js', '// temporary hack')
  await h.stop()
  await h.stop()
  assert.equal(llm.calls, 1)
  write('new.js', 'let x')
  await h.stop()
  assert.match(h.proof(), /reviewsPassed=2/)
  assert.match(h.proof(), /silentAutoPasses=2/)
  assert.equal(h.notices.length, 0)
  assert.match(h.proof('review off'), /Review all/)
  h.removeService('agentDefaultModel')
  h.removeService('llm')
  assert.match((await h.command('review')).text, /unavailable/)
  assert.equal(llm.calls, 2)
})

test('minor-only block verdict passes and failed checks preempt review', async t => {
  const minor = await run(async function* () {
    yield { type: 'text-delta', text: '{"verdict":"block","findings":[{"severity":"minor","pointer":"a.js:1","issue":"typo"}]}' }
  })
  assert.equal(minor.verdict, 'pass')
  const { cwd, write } = setup(t)
  const llm = mockReviewer()
  const h = harness(cwd, { verifyCommand: 'exit 1', adversarialReview: 'all' }, { llm })
  await h.start()
  write('new.js', 'test.skip()')
  await h.stop()
  write('new.js', 'test()')
  await h.stop()
  assert.deepEqual(h.notices.map(n => n.source.summary), ['Verification tampering detected', 'Verification failed'])
  assert.equal(llm.calls, 0)
})

test('manual review without optional services', async t => {
  const { cwd, write } = setup(t)
  const h = harness(cwd, { checkVerify: false, adversarialReview: 'all' })
  await h.start()
  write('new.js', '// TODO')
  await h.stop()
  assert.match(h.proof(), /reviewsSkipped=1/)
  write('new.js', '// TODO\ntest.skip()')
  const result = await h.command('review')
  assert.equal(result.kind, 'success')
  assert.match(result.text, /small.*Skeptic[\s\S]*test skipped[\s\S]*TODO[\s\S]*unavailable/)
})

test('status and toggles ignore unknown actions and review arguments', () => {
  const h = harness()
  const status = h.proof()
  assert.match(status, /^Proof on\nReview large\nturnsChecked=0[\s\S]*Last proof none$/)
  assert.match(h.proof('off'), /^Proof off/)
  assert.equal(h.proof('on'), status)
  for (const input of ['unknown', 'review all', 'review off', 'review medium']) assert.equal(h.proof(input), status)
})

const panel = ['Skeptic', 'Architect', 'Minimalist']
for (const [i, tier] of ['small', 'medium', 'large'].entries()) {
  test(tier + ' dispatches independent lenses concurrently with one selection', async t => {
    const { cwd, write } = setup(t)
    write('extra.js', 'x\n'.repeat([1, 50, 200][i]))
    const analysis = await analyzeDiff(cwd, await snapshot(cwd))
    const llm = mockReviewer()
    let selections = 0
    const defaults = { currentSelection() { selections++; return agent.options } }
    const result = await reviewDiff({ analysis, llm, defaults })
    assert.equal(selections, 1)
    assert.equal(llm.calls, i + 1)
    assert.equal(llm.peak, i + 1)
    assert.deepEqual(result.lensesRun, panel.slice(0, i + 1))
    assert.equal(new Set(llm.requests.map(r => r.signal)).size, 1)
    assert.equal(new Set(llm.requests.map(r => r.messages[0])).size, i + 1)
    for (const [j, request] of llm.requests.entries()) {
      assert.deepEqual(panel.filter(name => request.system.includes(name)), [panel[j]])
      assert.equal(request.messages.length, 1)
    }
  })
}

for (const failure of ['throw', 'timeout']) {
  test('partial ' + failure + ' preserves strongest duplicate and distinct notes', async () => {
    const result = await run(async function* ({ system }) {
      if (system.startsWith('Minimalist')) {
        if (failure === 'timeout') await new Promise(() => {})
        throw Error('provider failed')
      }
      const findings = system.startsWith('Skeptic')
        ? [{ severity: 'P1', pointer: ' A.js:1 ', issue: ' Broken ' },
           { severity: 'minor', pointer: 'a.js:1', issue: 'style' }]
        : [{ severity: 'P0', pointer: 'a.js:1', issue: 'broken', fix: 'repair' }]
      yield { type: 'text-delta', text: JSON.stringify({ verdict: 'pass', findings }) }
    }, { analysis: { ...analysis, lenses: panel }, config: { reviewTimeoutMs: 30 } })
    assert.equal(result.verdict, 'block')
    assert.deepEqual(result.lensesRun, panel.slice(0, 2))
    assert.equal(result.findings.length, 2)
    assert.deepEqual(result.blockers, [{ severity: 'P0', pointer: 'a.js:1', issue: 'broken',
      fix: 'repair', lens: 'Architect', lenses: ['Skeptic', 'Architect'] }])
  })
}

test('all three failures skip review', async () => {
  let calls = 0
  assert.equal(await run(() => { calls++; throw Error() }, { analysis: { ...analysis, lenses: panel } }), null)
  assert.equal(calls, 3)
})
