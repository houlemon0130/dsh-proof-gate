const edits = new Set('write edit edit_file write_file str_replace apply_patch multi_edit multiedit replace_file_content create_file delete_file insert notebookedit str_replace_editor write_to_file replace_in_file writefile editfile patch'.split(' '))
const shells = new Set('bash shell run_command exec terminal exec_command shell_command run_terminal_cmd powershell'.split(' '))
const verification = /^(?:(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:test|verify|lint|typecheck|build|check)|node\s+--test|(?:npx\s+)?(?:vitest|jest|tsc|eslint)|(?:python3?\s+-m\s+)?pytest|go\s+test|cargo\s+test|(?:mvn|gradle)\s+test|ruff)(?:\s|$)/i

export function isCode(path) {
  return !/\.(?:mdx?|txt|rst|png|jpe?g|gif|svg|webp|ico|pdf|avif|bmp|woff2?)$/i.test(path)
}

export function classify(exec) {
  const name = String(exec.name).toLowerCase()
  let args = exec.args ?? exec.input ?? exec.arguments ?? exec.params ?? {}
  if (typeof args === 'string' && args.trimStart().startsWith('{')) {
    try { args = JSON.parse(args) } catch {}
  }
  if (edits.has(name)) {
    const patch = typeof args === 'string' ? args : args.patch ?? args.input ?? args.patchText
    const paths = Array.from(String(patch).matchAll(/^\*\*\* (?:Add|Delete|Update) File: (.+)$|^\*\*\* Move to: (.+)$/gm), m => m[1] ?? m[2])
    if (!paths.length) paths.push(args.file_path ?? args.path ?? args.filePath ?? args.filename ?? args.file ?? '<unknown>')
    return { edits: paths.filter(isCode) }
  }
  if (!shells.has(name)) return {}
  const command = String(typeof args === 'string' ? args : args.command ?? args.cmd ?? args.script ?? '').trim()
  return { shell: true, command, verify: verification.test(command) && !/[;&|\n\x60]|[$]\(/.test(command) }
}
