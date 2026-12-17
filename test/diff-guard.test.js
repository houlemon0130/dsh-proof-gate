import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scanDiff } from '../lib/diff-guard.js'

const diff = body => scanDiff('--- a/tests/example.js\n+++ b/tests/example.js\n@@ -1 +1 @@\n' + body)
for (const line of ['it.skip("x")', 'test.only (', 'xit(', 'xdescribe(', '@pytest.mark.skip', '@Disabled', '@Ignore', 't.Skip(', '// @ts-ignore', '// @ts-nocheck', '// eslint-disable-next-line', '# type: ignore', '# noqa']) {
  test('detect ' + line, () => assert.equal(diff('+' + line)[0].snippet, line))
}
test('assertions counted per file across hunks', () => {
  assert.equal(diff('-expect(x)\n+return true')[0].reason, 'assertion removed')
  assert.equal(diff('-assertEqual(x,y)\n@@ -2 +2 @@\n+assert.ok(x)').length, 0)
  assert.equal(diff('-assert x\ndiff --git a/b.test.js b/b.test.js\n+++ b/b.test.js\n@@\n+expect(y)').length, 1)
})
test('removal of skip and normal code pass', () => {
  assert.deepEqual(diff('-test.skip("x")\n+test("x")\n+x++'), [])
  assert.deepEqual(scanDiff('--- a/main.js\n+++ b/main.js\n@@\n-assert(x)'), [])
})
