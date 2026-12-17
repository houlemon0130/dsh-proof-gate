import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classify } from '../lib/tools.js'

test('classify decodes JSON arguments and preserves malformed or raw strings', () => {
  assert.deepEqual(classify({ name: 'edit', arguments: ' {"file_path":"src/a.js"}' }), { edits: ['src/a.js'] })
  assert.deepEqual(classify({ name: 'bash', arguments: '{"command":"npm test"}' }),
    { shell: true, command: 'npm test', verify: true })
  assert.equal(classify({ name: 'bash', arguments: '{bad' }).command, '{bad')
  assert.deepEqual(classify({ name: 'apply_patch', arguments: '*** Update File: src/a.js' }), { edits: ['src/a.js'] })
})
