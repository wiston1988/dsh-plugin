import { basename, dirname, join, resolve } from 'node:path'

const readers = new Set(['basename', 'cat', 'cd', 'cmp', 'cut', 'diff', 'dirname', 'echo', 'file', 'grep', 'head', 'ls',
  'printf', 'pwd', 'readlink', 'realpath', 'rg', 'stat', 'tail', 'test', 'tr', 'type', 'wc', 'which'])
const gitReaders = new Set(['status', 'log', 'diff', 'show', 'ls-files', 'rev-parse', 'grep'])
const findWriters = /^(?:-delete|-exec(?:dir)?|-ok(?:dir)?|-f(?:ls|print(?:0)?|printf))$/u
const executableOptions = /^--(?:pre(?:-glob)?|hostname-bin|compress-program|ext-diff|textconv|output|pager|open-files-in-pager|to-command|rotate-to|skip-to)(?:=|$)/u

function readonlySegment({ words: [program, ...args], redirect }) {
  if (redirect || !program || args.some(arg => executableOptions.test(arg))) return false
  if (program === 'git') {
    if (args[0] === 'branch') return args.length === 2 && args[1] === '--show-current'
    if (args[0] === 'grep' && args.some(arg => /^-[^-]*O/u.test(arg))) return false
    return gitReaders.has(args[0])
  }
  if (program === 'find') return !args.some(arg => findWriters.test(arg))
  if (program === 'sort') return !args.some(arg => /^-[^-]*o/u.test(arg))
  if (program === 'file' && args.some(arg => /^-[^-]*C/u.test(arg))) return false
  return readers.has(program)
}

// 仅识别字面量命令。保留引号内的管道、分号和正则转义，不解释展开或嵌套脚本。
function parse(args) {
  const command = typeof args?.command === 'string' ? args.command.trim() : ''
  if (!command || command.length > 4000 || /[\0\r\n]/u.test(command)
    || args.run_in_background || args.sandbox_permissions !== undefined || args.justification !== undefined
    || (args.description !== undefined && typeof args.description !== 'string')
    || (args.workdir !== undefined && typeof args.workdir !== 'string')
    || (args.timeoutMs !== undefined && (!Number.isFinite(args.timeoutMs) || args.timeoutMs <= 0))) return
  const segments = []
  let words = []
  let redirect
  let i = 0
  while (i < command.length) {
    const ch = command[i]
    if (/[ \t]/u.test(ch)) { i++; continue }
    const nullSink = /^(?:[012]?>)\s*\/dev\/null(?=$|\s|[;|&])/u.exec(command.slice(i))
    if (nullSink) { i += nullSink[0].length; continue }
    if (/^\d+>/u.test(command.slice(i))) return
    if (';&|'.includes(ch)) {
      const separator = command.startsWith('&&', i) || command.startsWith('||', i) ? command.slice(i, i + 2) : ch
      if (separator === '&' || !words.length || (redirect && !redirect.path)) return
      segments.push({ words, redirect, separator })
      words = []
      redirect = undefined
      i += separator.length
      continue
    }
    if (ch === '>') {
      if (redirect || !words.length) return
      const operator = command.startsWith('>>', i) ? '>>' : '>'
      redirect = { operator }
      i += operator.length
      continue
    }
    let word = ''
    while (i < command.length && !/[ \t;|&>]/u.test(command[i])) {
      const c = command[i++]
      if (c === "'" || c === '"') {
        while (i < command.length && command[i] !== c) {
          const literal = command[i++]
          if (c === '"' && literal === '\\' && command[i] === '"' && /[;|&]/u.test(command[i + 1])) return
          if (c === '"' && /[$\x60]/u.test(literal)) return
          if (c === '"' && literal === '\\' && /["\\$\x60]/u.test(command[i])) word += command[i++]
          else word += literal
        }
        if (command[i++] !== c) return
      } else {
        if (/[<(){}#\\$\x60]/u.test(c)) return
        word += c
      }
    }
    if (redirect) {
      if (redirect.path !== undefined || !word) return
      redirect.path = word
    } else words.push(word)
  }
  if (!words.length || redirect && !redirect.path) return
  segments.push({ words, redirect })
  return { command, segments }
}

export function readonlyBashArgs(args) {
  const parsed = parse(args)
  if (!parsed?.segments.every(readonlySegment)) return
  const description = args.description?.trim() || '查询工作区只读信息'
  return { command: parsed.command, description, ...(args.workdir === undefined ? {} : { workdir: args.workdir }) }
}

function quote(word) {
  return "'" + word.replaceAll("'", "'\\''") + "'"
}

// 脚本只接受单条替换，禁止执行修饰符、额外语句、外部读写及嵌入代码。
function substitution(script) {
  if (!script || /[\x60$@;]|\\[Ee]|[(][?][?]?\{|\{\{/u.test(script)) return false
  const delimiter = script[1]
  if (script[0] !== 's' || !['/', '#', '|', '~'].includes(delimiter)) return false
  let fields = 0
  for (let i = 2; i < script.length; i++) {
    if (script[i] === '\\') { i++; continue }
    if (script[i] === delimiter && ++fields === 2) return /^[gi]*$/u.test(script.slice(i + 1))
  }
  return false
}

// 写命令从解析后的字面量重新构造，只在隔离副本中运行。绝不拼接原始 Shell。
export function artifactBashPlan(args, workspace, directory, names) {
  const parsed = parse(args)
  if (!parsed || !directory || args.workdir?.split('/').includes('..')) return
  const segments = [...parsed.segments]
  let cwd = resolve(workspace, args.workdir ?? '.')
  if (segments[0].words[0] === 'cd') {
    const cd = segments.shift()
    if (cd.words.length !== 2 || cd.words[1].split('/').includes('..') || cd.redirect || cd.separator !== '&&' || !segments.length) return
    cwd = resolve(cwd, cd.words[1])
  }
  const root = resolve(workspace, directory)
  if (cwd !== root && cwd !== workspace) return
  function file(arg) {
    if (!arg || arg.startsWith('-') || arg.split('/').includes('..') || /[*?[\]~\\]/u.test(arg)) return
    const target = resolve(cwd, arg)
    return dirname(target) === root && names.has(basename(target)) ? basename(target) : undefined
  }
  const { words: [tool, ...rest], separator, redirect } = segments.shift()
  let outputs
  let inputs
  let command
  if (separator === '|' && !redirect && ['echo', 'printf'].includes(tool)) {
    const tee = segments.shift()
    if (!tee || tee.words[0] !== 'tee' || tee.redirect || tee.separator || rest[0]?.startsWith('-')) return
    const append = tee.words[1] === '-a'
    outputs = tee.words.slice(append ? 2 : 1).map(file)
    if (!outputs.length || outputs.some(name => !name) || new Set(outputs).size !== outputs.length) return
    inputs = append ? outputs : []
    command = 'set -o pipefail; ' + [tool, ...rest].map(quote).join(' ') + ' | tee ' + (append ? '-a ' : '') + outputs.map(quote).join(' ')
  } else if (redirect && ['echo', 'printf'].includes(tool)) {
    outputs = [file(redirect.path)]
    if (!outputs[0] || rest[0]?.startsWith('-')) return
    inputs = redirect.operator === '>>' ? outputs : []
    command = [tool, ...rest].map(quote).join(' ') + ' ' + redirect.operator + ' ' + quote(outputs[0])
  } else if (!redirect && tool === 'cp' && rest.length === 2) {
    inputs = [file(rest[0])]
    outputs = [file(rest[1])]
    if (!inputs[0] || !outputs[0]) return
    command = ['cp', ...inputs, ...outputs].map(quote).join(' ')
  } else if (!redirect && ['perl', 'sed'].includes(tool)) {
    const perl = tool === 'perl'
    if (perl) {
      if (['-pi', '-ip'].includes(rest[0]) && rest[1] === '-e') rest.splice(0, 2)
      else if (rest[0] === '-pie') rest.shift()
      else return
    } else {
      if (rest.shift() !== '-i') return
      if (rest[0] === '') rest.shift()
      if (rest[0] === '-e') rest.shift()
    }
    const script = rest.shift()
    if (!substitution(script)) return
    outputs = rest.map(file)
    if (!outputs.length || outputs.some(name => !name) || new Set(outputs).size !== outputs.length) return
    inputs = outputs
    const flags = perl ? ['-pi', '-e'] : process.platform === 'darwin' ? ['-i', '', '-e'] : ['-i', '-e']
    command = [tool, ...flags, script, ...outputs].map(quote).join(' ')
  } else return
  // 允许原地替换后紧跟一次限定在同批产物内的检索。未匹配是有效的核对结果。
  const postCheck = segments.length > 0
  if (postCheck) {
    if (segments.length !== 1 || separator !== '&&' || segments[0].redirect) return
    const [reader, ...args] = segments[0].words
    if (reader !== 'grep') return
    const flags = []
    while (/^-[cFinEvq]+$/u.test(args[0])) flags.push(args.shift())
    const pattern = args.shift()
    const files = args.map(file)
    if (!pattern || !files.length || files.some(name => !outputs.includes(name))) return
    command += ' || exit 2; ' + ['grep', ...flags, '--', pattern, ...files].map(quote).join(' ')
  }
  return { command, postCheck, cwd: directory, paths: outputs.map(name => join(directory, name)),
    inputs: inputs.map(name => join(directory, name)) }
}
