// 扩展名使用各着色器已有的键。没有扩展名的文件也能走同一套语法和图标映射。
const FILE_NAMES = new Map([
  ['dockerfile', 'dockerfile'],
  ['containerfile', 'dockerfile'],
  ['makefile', 'mk'],
  ['gnumakefile', 'mk'],
  ['bsdmakefile', 'mk'],
  ['cmakelists.txt', 'cmake'],
  ['gemfile', 'rb'],
  ['rakefile', 'rb'],
  ['jenkinsfile', 'groovy'],
  ['.gitignore', 'gitignore'],
  ['.dockerignore', 'gitignore'],
  ['.editorconfig', 'ini'],
  ['.envrc', 'sh'],
  ['.profile', 'sh'],
  ['.bashrc', 'sh'],
  ['.bash_profile', 'sh'],
  ['.zshrc', 'sh'],
  ['.zshenv', 'sh'],
  ['.zprofile', 'sh'],
  ['apkbuild', 'sh'],
  ['pkgbuild', 'sh'],
])

export function fileNameLanguage(path: string): string | undefined {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1).toLowerCase()
  const exact = FILE_NAMES.get(name)
  if (exact !== undefined)
    return exact
  if (/^(?:dockerfile|containerfile)\./u.test(name) || /\.dockerfile$/u.test(name))
    return 'dockerfile'
  if (/^\.env(?:\.|$)/u.test(name))
    return 'env'
  return undefined
}

export function firstLineLanguage(content?: string): string | undefined {
  // 只读取有限长度的首行，兼容 UTF-8 BOM、CRLF 和 env -S。
  const line = content?.slice(0, 1000).split(/[\r\n]/u, 1)[0]?.replace(/^\uFEFF/u, '')
  if (line === undefined)
    return undefined
  if (/^#\s*-\*-[^*]*mode:\s*shell-script[^*]*-\*-/iu.test(line))
    return 'sh'
  const command = /^#!\s*(\S+)(.*)$/u.exec(line)
  if (command === null)
    return undefined
  let interpreter = command[1]!.split('/').pop()
  if (interpreter === 'env') {
    interpreter = /^\s+(?:-S\s+|--split-string\s+)?(?:[A-Z_]\w*=\S+\s+)*(\S+)/iu.exec(command[2]!)?.[1]?.split('/').pop()
  }
  if (interpreter === undefined)
    return undefined
  if (/^(?:bash|sh|zsh|fish|dash|ash|ksh|dtksh|pdksh|mksh|yash|csh|jcsh|tcsh|itcsh)$/u.test(interpreter))
    return 'sh'
  if (/^(?:python|pypy)(?:\d+(?:\.\d+)*)?$/u.test(interpreter))
    return 'py'
  if (/^(?:node|nodejs|deno|bun)$/u.test(interpreter))
    return 'js'
  if (/^ruby(?:\d+(?:\.\d+)*)?$/u.test(interpreter))
    return 'rb'
  if (/^perl(?:\d+(?:\.\d+)*)?$/u.test(interpreter))
    return 'pl'
  if (/^lua(?:\d+(?:\.\d+)*)?$/u.test(interpreter))
    return 'lua'
  if (interpreter === 'php')
    return 'php'
  return undefined
}

export function languageKeyForExt(ext: string): string | null {
  switch (ext) {
    case 'js': case 'mjs': case 'cjs': return 'js'
    case 'jsx': return 'jsx'
    case 'ts': case 'mts': case 'cts': return 'ts'
    case 'tsx': return 'tsx'
    case 'json': case 'jsonc': return 'json'
    // Newline-delimited JSON: one record per line, each an independent
    // document — hence its own per-line language rather than `json`, whose
    // grammar treats every record after the first as an error (see
    // lang-jsonl.ts).
    case 'jsonl': case 'ndjson': return 'jsonl'
    case 'md': case 'markdown': case 'mdx': return 'md'
    case 'py': case 'pyw': return 'python'
    case 'html': case 'htm': return 'html'
    case 'css': return 'css'
    case 'xml': case 'xsl': return 'xml'
    case 'yaml': case 'yml': return 'yaml'
    case 'sql': return 'sql'
    case 'java': return 'java'
    case 'cs': return 'csharp'
    case 'kt': case 'kts': return 'kotlin'
    case 'swift': return 'swift'
    case 'c': case 'h': return 'c'
    case 'cc': case 'cpp': case 'cxx': case 'hpp': case 'hh': case 'hxx': return 'cpp'
    case 'rs': return 'rust'
    case 'go': return 'go'
    case 'php': return 'php'
    case 'sh': case 'bash': case 'zsh': return 'shell'
    case 'toml': return 'toml'
    case 'nginx': case 'conf': return 'nginx'
    case 'dockerfile': case 'docker': return 'dockerfile'
    case 'properties': case 'env': case 'ini': case 'gitignore': return 'properties'
    case 'mk': return 'makefile'
    case 'vue': return 'vue'
    case 'scss': return 'scss'
    case 'sass': return 'sass'
    case 'less': return 'less'
    case 'styl': return 'stylus'
    case 'rb': return 'ruby'
    case 'lua': return 'lua'
    case 'pl': case 'pm': return 'perl'
    case 'r': return 'r'
    case 'dart': return 'dart'
    case 'scala': case 'sc': return 'scala'
    case 'groovy': return 'groovy'
    case 'ps1': case 'psm1': return 'powershell'
    case 'diff': case 'patch': return 'diff'
    case 'proto': return 'protobuf'
    case 'cmake': return 'cmake'
    case 'pug': return 'pug'
    case 'tcl': return 'tcl'
    case 'hs': return 'haskell'
    case 'clj': case 'cljs': return 'clojure'
    case 'erl': return 'erlang'
    case 'jl': return 'julia'
    case 'pas': return 'pascal'
    case 'vb': return 'vb'
    case 'f90': case 'f95': return 'fortran'
    case 'vhd': return 'vhdl'
    case 'tex': return 'stex'
    case 'mm': return 'objectivecpp'
    // '.v' (Verilog/Coq/V) 与 '.m' (Objective-C/MATLAB) 存在跨语言歧义，
    // 故意不映射——错配高亮比纯文本更误导。
    default: return null
  }
}

export function fileLanguageExtension(path: string, content?: string): string | undefined {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  const exact = fileNameLanguage(path)
  if (exact !== undefined)
    return exact
  if (dot >= 0) {
    const extension = name.slice(dot + 1).toLowerCase()
    if (languageKeyForExt(extension) !== null)
      return extension
  }
  return firstLineLanguage(content)
}

// 采用 DSH 已有图标类别。按文件名识别时保留已有的专用图标。
const SCRIPT_ICONS = new Map([
  ['sh', 'shell'],
  ['py', 'python'],
  ['js', 'javascript'],
  ['rb', 'ruby'],
  ['pl', 'perl'],
  ['lua', 'lua'],
  ['php', 'php'],
  ['dockerfile', 'docker'],
  ['mk', 'makefile'],
  ['cmake', 'cmake'],
  ['ini', 'ini'],
  ['env', 'env'],
  ['gitignore', 'git'],
])

export function languageIconKind(language?: string): string | undefined {
  return SCRIPT_ICONS.get(language ?? '')
}
