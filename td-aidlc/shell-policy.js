const readers = new Set(['cat', 'cd', 'echo', 'grep', 'head', 'ls', 'pwd', 'rg', 'tail', 'wc', 'which'])
const gitReaders = new Set(['status', 'log', 'diff', 'show', 'ls-files', 'rev-parse'])
const findWriters = /^(?:-delete|-exec(?:dir)?|-ok(?:dir)?|-f(?:ls|print(?:0)?|printf))$/u
const executableOptions = /^--(?:pre(?:-glob)?|hostname-bin|compress-program|ext-diff|textconv|output|pager)(?:=|$)/u
const separators = new Set([';', '&&', '||', '|'])

function readonlySegment(words) {
  const [program, ...args] = words
  if (!program || args.some(arg => executableOptions.test(arg))) return false
  if (program === 'git') {
    if (args[0] === 'branch') return args.length === 2 && args[1] === '--show-current'
    return gitReaders.has(args[0])
  }
  if (program === 'find') return !args.some(arg => findWriters.test(arg))
  if (program === 'sort') return !args.some(arg => /^-[^-]*o/u.test(arg))
  return readers.has(program)
}

export function readonlyBashArgs(args) {
  const command = typeof args?.command === 'string' ? args.command.trim() : ''
  if (!command || command.length > 4000 || /[\r\n`$\\]/u.test(command)
    || args?.run_in_background === true || args?.sandbox_permissions !== undefined || args?.justification !== undefined
    || (args.description !== undefined && typeof args.description !== 'string')
    || (args.workdir !== undefined && typeof args.workdir !== 'string')
    || (args.timeoutMs !== undefined && (!Number.isFinite(args.timeoutMs) || args.timeoutMs <= 0))) return
  const token = /[ \t]+|[012]?>\s*\/dev\/null(?=$|\s|[;|&])|&&|\|\||[;|]|(?:[^\s;|&<>"'(){}#]+|"[^"\r\n]*"|'[^'\r\n]*')+/gyu
  let words = []
  let offset = 0
  while (offset < command.length) {
    token.lastIndex = offset
    const match = token.exec(command)
    if (!match) return
    const [part] = match
    offset = token.lastIndex
    if (!part.trim() || /^[012]?>/u.test(part)) continue
    if (separators.has(part)) {
      if (!readonlySegment(words)) return
      words = []
      continue
    }
    words.push(part.replaceAll(/['"]/gu, ''))
  }
  if (!readonlySegment(words)) return
  const description = args.description?.trim() || '查询工作区只读信息'
  return { command, description, ...(args.workdir === undefined ? {} : { workdir: args.workdir }) }
}
