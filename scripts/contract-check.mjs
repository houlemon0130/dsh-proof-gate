import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import * as plugin from '../lib/index.js'
import { analyzeDiff } from '../lib/diff-guard.js'
import { resolveReviewerModel, reviewDiff } from '../lib/reviewer.js'

const read = path => readFileSync(path, 'utf8')
const pkg = JSON.parse(read('package.json'))
assert.equal(pkg.name, 'dsh-proof-gate')
assert.equal(pkg.version, '0.1.0')
assert.equal(pkg.type, 'module')
assert.equal(pkg.license, 'MIT')
assert.equal(pkg.engines.node, '>=22.0.0')
assert.equal(pkg.main, './lib/index.js')
assert.deepEqual(pkg.exports, { '.': pkg.main, './cordis.patch.yml': './cordis.patch.yml', './package.json': './package.json' })
assert.deepEqual(pkg.dsh, { manifestVersion: 1, bundle: { patch: './cordis.patch.yml' } })
assert.equal(read('cordis.patch.yml').trim(), '- insert:\n    - id: dsh-proof-gate\n      name: dsh-proof-gate')
for (const key of ['dependencies', 'optionalDependencies', 'peerDependencies']) assert.deepEqual(pkg[key] ?? {}, {})
for (const key of ['install', 'postinstall', 'preinstall', 'build']) assert.equal(pkg.scripts[key], undefined)
assert.equal(plugin.name, pkg.name)
assert.equal(plugin.version, pkg.version)
assert.deepEqual(plugin.inject, [])
assert.equal(typeof plugin.apply, 'function')
assert.equal(pkg.dependencies, undefined)
for (const fn of [analyzeDiff, resolveReviewerModel, reviewDiff]) assert.equal(typeof fn, 'function')
const config = plugin.normalizeConfig()
assert.deepEqual([config.adversarialReview, config.maxReviewRounds, config.reviewTimeoutMs, config.preferCrossModel], ['large', 2, 45000, false])
assert.doesNotMatch(read('lib/index.js'), /\bctx\??\.(?:llm|agentDefaultModel|commands)\b/)
assert.doesNotMatch(read('lib/reviewer.js'), /\b(?:temperature|reasoningEffort)\b/)
for (const file of ['README.md', 'README.zh-CN.md']) {
  for (const term of ['large-slop-bug', '/proof review', 'adversarialReview']) assert.ok(read(file).includes(term), term)
}
for (const file of [...readdirSync('lib', { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => f.parentPath + '/' + f.name), ...readdirSync('.').filter(f => /^README.*\.md$/.test(f))]) assert.ok(!read(file).includes('\u00b7'), file)
console.log('Contract OK: dsh-proof-gate 0.1.0')
