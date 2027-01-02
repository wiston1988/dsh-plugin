import { testingPlan } from './testing.js'
import { createHash } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { lstat, readdir, readFile, readlink, realpath } from 'node:fs/promises'
import { isAbsolute, join, posix, relative, resolve, sep, win32 } from 'node:path'
import { digest, WorkflowError } from './store.js'
import { diagnosisPlan } from './bug-diagnosis.js'

const managed = /^(?:aidlc\/(?:intents|memory|templates|knowledge|codekb|sensors|stages|scopes)(?:\/|$)|\.dsh(?:\/|$))/i
const infrastructure = new Set(['.git', 'node_modules'])
const sourceRegistry = '.aidlc-source-paths.json'
const cacheNames = new Set(['.cache', '.codegraph', '.git', '.gradle', '.idea', '.mypy_cache', '.next', '.nuxt',
  '.pytest_cache', '.ruff_cache', '.tox', '.venv', '.vs', 'DerivedData', '__pycache__', 'node_modules', 'venv'])
const outputNames = new Set(['.build-cache', 'build', 'coverage', 'dist', 'logs', 'target', 'tmp'])
const byproductNames = new Set(['.DS_Store', '.coverage', 'Thumbs.db', 'desktop.ini'])
const manifestOutputs = {
  'composer.json': ['vendor'], 'go.mod': ['vendor'], Podfile: ['Pods'], 'mix.exs': ['deps', '_build'],
  'pubspec.yaml': ['.dart_tool'], 'bower.json': ['bower_components'], Gemfile: ['.bundle'], 'stack.yaml': ['.stack-work'],
}
const maxSourceEntries = 120_000
const maxSourceBytes = 1024 * 1024 * 1024

export function isProjectPath(path) {
  return typeof path === 'string' && path.length <= 310 && !/[\\\u0000-\u001f]/u.test(path)
    && !posix.isAbsolute(path) && !win32.isAbsolute(path) && !managed.test(path)
    && path.split('/').every(part => part && !['.', '..'].includes(part) && !infrastructure.has(part.toLowerCase()))
}

function pathsOf(paths) {
  if (!Array.isArray(paths) || paths.length > 300 || paths.some(path => !isProjectPath(path))
    || new Set(paths).size !== paths.length) throw new WorkflowError('计划文件范围必须使用不重复的工作区相对路径。')
  return paths.toSorted()
}

export function implementationPlan(input, task, scopes, issues) {
  const errors = []
  function problem(key, message) {
    const error = new WorkflowError(message)
    error.issueKey = 'implementation.' + key
    errors.push(error)
  }

  function fileList(field, value) {
    if (!Array.isArray(value) || value.length > 300) {
      problem(field + '.size', field + ' 必须是最多 300 项的文件列表。')
      return []
    }
    const files = new Set()
    for (const path of value) {
      if (!isProjectPath(path) || files.has(path)) {
        problem(field + '.path:' + path, field + ' 必须使用不重复的工作区相对路径，需修正 ' + path)
      } else files.add(path)
    }
    return [...files].sort()
  }

  const scope = typeof input.scope === 'string' ? input.scope.trim() : ''
  const declared = Array.isArray(input.unitPaths) ? input.unitPaths.flatMap(unit =>
    Array.isArray(unit?.paths) ? unit.paths.filter(isProjectPath) : []) : []
  const paths = [...new Set([...fileList('paths', input.paths ?? []), ...scopes.flatMap(unit => unit.paths), ...declared])].sort()
  if ((!scope && !paths.length) || scope.length > 4000 || (input.scope !== undefined && !scope)) {
    problem('scope', '请在 implementation.scope 概述实施范围，最多 4000 字符。')
  }
  const newPaths = input.newPaths === undefined ? undefined : fileList('newPaths', input.newPaths)
  const testRepairPaths = fileList('testRepairPaths', input.testRepairPaths ?? [])
  const generatedPaths = fileList('generatedPaths', input.generatedPaths ?? [])
  const sourceRoots = input.sourceRoots === undefined ? undefined : fileList('sourceRoots', input.sourceRoots)
  if (sourceRoots?.some(root => isFrameworkPath(root) || root.split('/').some(part => cacheNames.has(part)))) {
    problem('sourceRoots', '参与验证的仓库根必须位于研发状态和依赖缓存目录之外。')
  }
  const excluded = path => generatedPaths.some(entry => covers(entry, path))
  for (const [field, entries] of [['implementation.newPaths', newPaths ?? []], ['implementation.testRepairPaths', testRepairPaths],
    ['unit-execution-plan.json', scopes.flatMap(unit => unit.paths)]]) {
    for (const path of entries) {
      if (!paths.includes(path)) problem(field + '.missing:' + path, field + ' 的文件必须包含在 implementation.paths 中：' + path)
    }
  }
  for (const path of paths.filter(excluded)) {
    problem('generatedPaths.overlap:' + path, 'implementation.generatedPaths 覆盖了编码文件：' + path + '。请缩小生成物范围。')
  }
  const ids = new Set()
  const units = task.units ?? []
  const pendingUnits = units.filter(unit => !unit.completion)
  const requestedUnits = (Array.isArray(input.unitPaths) && !input.unitPaths.length ? undefined : input.unitPaths) ?? pendingUnits.map(unit => ({
    id: unit.id, paths: scopes.find(item => item.id === unit.id)?.paths ?? [],
  }))
  const unitPaths = []
  if (!Array.isArray(requestedUnits)) {
    problem('unitPaths', '工作单元的文件范围无效。')
  } else if (!pendingUnits.length && requestedUnits.length) {
    problem('unitPaths', '当前任务没有待实施工作单元，请省略 implementation.unitPaths 或传空数组。')
  } else {
    for (const unit of requestedUnits) {
      const id = unit?.id
      const files = fileList('unitPaths.' + id, unit?.paths)
      if (!pendingUnits.some(item => item.id === id) || unitPaths.some(item => item.id === id)
        || files.some(path => !paths.includes(path))) {
        problem('unitPaths.' + id, '请核对单元 ' + id + ' 的编号和批准文件范围。')
      }
      unitPaths.push({ id, paths: files })
    }
    for (const { id } of pendingUnits) {
      const allowed = unitPaths.find(item => item.id === id)
      if (!allowed || scopes.find(item => item.id === id)?.paths.some(path => !allowed.paths.includes(path))) {
        problem('unitPaths.coverage.' + id, '单元 ' + id + ' 缺少文件范围或未覆盖并行计划。')
      }
    }
  }
  const checks = []
  if (!Array.isArray(input.checks) || !input.checks.length || input.checks.length > 40) {
    problem('checks.size', '编码计划必须列出 1 到 40 项验证目标。')
  } else {
    for (const [index, check] of input.checks.entries()) {
      const id = typeof check?.id === 'string' ? check.id.trim() : ''
      const field = 'checks[' + index + ']'
      const unitId = check?.unitId
      const key = 'checks.' + (unitId ?? '') + '.' + (id || index)
      const target = typeof check?.target === 'string' ? check.target.trim() : ''
      const cwd = check?.cwd ?? '.'
      const command = typeof check?.command === 'string' ? check.command.trim() : ''
      const timeoutMs = check?.timeoutMs ?? 120_000
      if (!/^[\w-]{1,48}$/.test(id) || ids.has(id)) problem('checks.' + (unitId ?? '') + '.' + index + '.id', field + '.id 为空、重复或格式无效。')
      if (!target || target.length > 600) problem(key + '.target', field + '.target 需要 1 至 600 字符的验证目标。')
      if ((cwd !== '.' && !isProjectPath(cwd)) || excluded(cwd)) problem(key + '.cwd', field + '.cwd 工作目录无效。')
      if (unitId !== undefined && !units.some(unit => unit.id === unitId)) problem(key + '.unitId', field + '.unitId 未定义：' + unitId)
      if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300_000) {
        problem(key + '.timeoutMs', field + '.timeoutMs 应在 1000 至 300000 之间。')
      }
      if (command.length > 4000 || (check?.command !== undefined && check.command !== '' && !command)) {
        problem(key + '.command', field + '.command 需要有效的命令。')
      } else if (unitId !== undefined && !command && !(check?.acceptance?.length && !input.tdd)) {
        problem(key + '.command', '验证目标 ' + id + ' 属于单元 ' + unitId + '，请填写 implementation.checks 中该目标的 command。')
      }
      ids.add(id)
      checks.push({ id, target, cwd, ...(command ? { command, timeoutMs } : {}), ...(unitId ? { unitId } : {}) })
    }
  }
  for (const unit of pendingUnits) {
    if (!checks.some(check => check.unitId === unit.id && check.command)) {
      problem('checks.missing.' + unit.id, '每个待完成的工作单元至少需要一项可执行的验证命令，缺少命令的单元：' + unit.id)
    }
  }
  let writeCommands
  if (input.writeCommands !== undefined) {
    if (!Array.isArray(input.writeCommands) || input.writeCommands.length > 20) {
      problem('writeCommands.size', '写入命令最多允许 20 项。')
    } else {
      writeCommands = input.writeCommands.map((entry, index) => {
        const id = entry?.id
        const cwd = entry?.cwd ?? '.'
        const outputs = fileList('writeCommands.' + index + '.paths', entry?.paths)
        const command = entry?.command
        const field = 'writeCommands.' + index
        if (typeof id !== 'string' || !/^[\w-]{1,48}$/u.test(id) || ids.has(id)) {
          problem(field + '.id', field + '.id 须为 1 至 48 位字母、数字、下划线或短横线，且不能与验证或写入命令编号重复。')
        }
        if (cwd !== '.' && !isProjectPath(cwd)) problem(field + '.cwd', field + '.cwd 工作目录无效。')
        if (typeof command !== 'string' || !command.trim() || command.length > 4000) {
          problem(field + '.command', field + '.command 需要 1 至 4000 字符的有效命令。')
        }
        const outside = outputs.filter(path => !paths.includes(path))
        if (!outputs.length || outside.length) {
          problem(field + '.paths.scope', field + '.paths 须逐项匹配计划内的工作区相对路径，待修正：'
            + (outside.join('、') || '缺少输出文件') + '。构建和测试只填 implementation.checks，请移除对应的 writeCommands 项。')
        }
        ids.add(id)
        return { id, cwd, command, paths: outputs }
      })
    }
  }
  const diagnosis = diagnosisPlan(input.diagnosis, task.route, checks, problem)
  const reproductionCheckId = input.reproductionCheckId
  if (reproductionCheckId !== undefined && (task.route !== 'bugfix' ||
    !checks.some(check => check.id === reproductionCheckId && check.command))) {
    problem('reproductionCheckId', '仅缺陷修复可指定 reproductionCheckId，且须引用有可执行命令的验证目标。')
  }
  const testing = errors.length ? {} : testingPlan(input, task, checks, problem, isProjectPath)
  if (testing.tdd) {
    for (const { id, testPath, unitId } of checks.filter(check => isProjectPath(check.testPath))) {
      const files = unitPaths.find(unit => unit.id === unitId)?.paths
      if (excluded(testPath) || (files?.length && !files.some(path => covers(path, testPath)))) {
        problem('checks.' + (unitId ?? '') + '.' + id + '.testPath', id + ' 测试文件须位于本单元写入范围内，且不能作为生成物排除。')
      }
    }
  }
  if (issues) issues.push(...errors)
  else if (errors.length) throw new WorkflowError(errors.map(error => error.message).join('\n'), { cause: new AggregateError(errors) })
  return { ...testing, paths, ...(scope && { scope }), ...(newPaths === undefined ? {} : { newPaths }), unitPaths, testRepairPaths, generatedPaths,
    ...(sourceRoots === undefined ? {} : { sourceRoots }), ...(writeCommands === undefined ? {} : { writeCommands }),
    ...(diagnosis && { diagnosis }), ...(reproductionCheckId === undefined ? {} : { reproductionCheckId }), checks }
}

export function approvalDigest(approval, files) {
  return digest(JSON.stringify([approval, files]))
}

function covers(parent, path) {
  return path === parent || path.startsWith(parent + '/')
}

function isFrameworkPath(path) {
  return managed.test(path) || /^(?:\.aidlc(?:\/|$)|aidlc\/(?:spaces|\.aidlc-engine)(?:\/|$))/u.test(path)
    || /(?:^|\/)aidlc\/spaces\/[^/]+\/intents\/(?:[^/]+\/)*\.(?:aidlc-engine|aidlc-sensors)(?:\/|$)/u.test(path)
}

async function registryAt(folder, signal) {
  const path = join(folder, sourceRegistry)
  const stat = await lstat(path, { throwIfNoEntry: false }).catch(error => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (!stat) return { paths: [], exclude: [] }
  if (!stat.isFile() || stat.size > 64_000) throw new WorkflowError(`${path} 必须是小于 64 KB 的普通文件。`)
  let config
  try {
    config = JSON.parse(await readFile(path, { encoding: 'utf8', signal }))
  } catch (error) {
    throw new WorkflowError(`无法读取源码范围配置 ${path}。`, { cause: error })
  }
  if (config?.version !== 1) throw new WorkflowError(`源码范围配置 ${path} 必须使用版本 1，例如 {"version":1,"exclude":[".build-cache"]}。`)
  const unknown = Object.keys(config).filter(key => !['version', 'paths', 'exclude'].includes(key))
  if (unknown.length) throw new WorkflowError(`源码范围配置 ${path} 含未知字段：${unknown.join('、')}。用 exclude 排除缓存，用 paths 纳入源码。`)
  const paths = pathsOf(config.paths ?? [])
  const exclude = pathsOf(config.exclude ?? [])
  if ([...paths, ...exclude].some(entry => isFrameworkPath(entry) || entry === sourceRegistry
    || entry.split('/').some(part => cacheNames.has(part)))) {
    throw new WorkflowError(`源码范围配置 ${path} 不得指定研发流程或固定排除目录。`)
  }
  return { paths, exclude }
}

function sourceText(bytes) {
  // 文本统一使用 LF，二进制保留原始字节。
  if (bytes.includes(0) || !bytes.includes(13) || !isUtf8(bytes)) return bytes
  return Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'))
}

export async function sourceSnapshot(workspace, generatedPaths, signal, { roots = [], requiredPaths = [], probeTag } = {}) {
  workspace = await realpath(workspace)
  const selected = new Map()
  const exclusions = new Set(generatedPaths)
  let visited = 0
  let bytes = 0

  function count(path, size = 0) {
    if (++visited > maxSourceEntries || (bytes += size) > maxSourceBytes) {
      throw new WorkflowError(`源码范围超过扫描上限，涉及 ${path}。确认生成物目录后，将其工作区相对路径加入 ${sourceRegistry} 的 exclude 数组，例如 {"version":1,"exclude":[".build-cache"]}。`)
    }
  }

  async function fileIdentity(full, info, path) {
    count(path, info.size)
    const content = await readFile(full, { signal })
    if (probeTag && content.includes(probeTag)) throw new WorkflowError('请清理遗留的诊断探针 ' + probeTag + '，涉及 ' + path + '。')
    const after = await lstat(full)
    if (info.ino !== after.ino || info.dev !== after.dev || info.size !== after.size || info.mtimeMs !== after.mtimeMs
      || info.ctimeMs !== after.ctimeMs) throw new WorkflowError(`计算源码指纹时文件发生变化：${path}。`)
    return [Boolean(info.mode & 0o111), createHash('sha256').update(sourceText(content)).digest('hex')]
  }

  async function linkIdentity(full, path, seen) {
    let target
    try {
      target = await realpath(full)
    } catch (error) {
      throw new WorkflowError(`验证范围内的符号链接 ${path} 无法解析。`, { cause: error })
    }
    const local = relative(workspace, target).split(sep).join('/')
    if (!isAbsolute(local) && !local.startsWith('../')) {
      return { local, value: ['链接', await readlink(full)] }
    }
    const hash = createHash('sha256')
    async function external(entry, label, ancestors) {
      signal.throwIfAborted()
      count(path)
      const info = await lstat(entry)
      if (info.isSymbolicLink()) {
        const next = await realpath(entry)
        if (ancestors.has(next)) throw new WorkflowError(`验证范围内的符号链接 ${path} 形成循环。`)
        hash.update(JSON.stringify([label, await readlink(entry)]))
        return external(next, label, ancestors)
      }
      if (info.isFile()) {
        hash.update(JSON.stringify([label, await fileIdentity(entry, info, path)]))
        return
      }
      if (!info.isDirectory()) throw new WorkflowError(`验证范围内的符号链接 ${path} 指向特殊文件。`)
      hash.update(JSON.stringify([label, '目录']))
      const descendants = new Set([...ancestors, entry])
      for (const name of (await readdir(entry)).sort()) {
        if (!cacheNames.has(name) && !outputNames.has(name) && !byproductNames.has(name)) {
          await external(join(entry, name), `${label}/${name}`, descendants)
        }
      }
    }
    await external(target, '.', seen)
    return { value: ['外部链接', await readlink(full), hash.digest('hex')] }
  }

  const scopes = new Map()
  async function walk(folder, folderPath, ruleSets, roof = false, excludedAncestor = false) {
    signal.throwIfAborted()
    count(folderPath || '.')
    const entries = await readdir(folder, { withFileTypes: true })
    entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
    const names = new Set(entries.filter(entry => entry.isFile()).map(entry => entry.name))
    const dependencies = new Set(Object.entries(manifestOutputs)
      .filter(([manifest]) => names.has(manifest)).flatMap(([, outputs]) => outputs))
    const dotnet = [...names].some(name => /\.(?:cs|fs|vb)proj$/iu.test(name))
    for (const entry of entries) {
      signal.throwIfAborted()
      const name = entry.name
      const path = folderPath ? folderPath + '/' + name : name
      if (name === sourceRegistry || isFrameworkPath(path) || cacheNames.has(name)
        || (!folderPath && ['aidlc.settings.json', 'aidlc.settings.local.json'].includes(name))) continue
      if (roots.includes(path)) continue
      const declared = ruleSets.flatMap(rule => rule.paths)
      const forced = [...requiredPaths, ...declared]
      const registered = requiredPaths.includes(path) || declared.some(included => covers(included, path))
      const ancestor = forced.some(included => covers(path, included))
      const excluded = [...exclusions, ...ruleSets.flatMap(rule => rule.exclude)].some(entry => covers(entry, path))
      if (excluded && requiredPaths.some(required => covers(path, required)
        && !declared.some(included => covers(included, required)))) {
        throw new WorkflowError(`不能从源码范围排除已批准的编码文件：${path}。`)
      }
      const directory = entry.isDirectory() || entry.isSymbolicLink()
      const generated = directory && (outputNames.has(name) || dependencies.has(name)
        || (names.has('go.mod') && /^\.(?:gomodcache|gocache\d*)$/u.test(name))
        || (dotnet && ['bin', 'obj', 'out'].includes(name)))
      const ignored = excludedAncestor || excluded || generated || byproductNames.has(name) || /^\.coverage\..+|\.sw[pon]$|~$/u.test(name)
        || (roof && directory)
      if (ignored && !registered && !ancestor) continue
      const full = join(folder, name)
      if (entry.isDirectory()) {
        selected.set(path, ['目录'])
        const marker = await lstat(join(full, '.git')).then(() => true, error => {
          if (error.code === 'ENOENT') return false
          throw error
        })
        const rules = marker ? [...ruleSets, await scope(full, path)] : ruleSets
        await walk(full, path, rules, false, ignored && !registered)
      } else if (entry.isSymbolicLink()) {
        count(path)
        const { local, value } = await linkIdentity(full, path, new Set([workspace, folder]))
        selected.set(path, local === undefined ? value : [...value, local])
      } else if (entry.isFile()) {
        selected.set(path, ['文件', ...await fileIdentity(full, await lstat(full), path)])
      } else {
        throw new WorkflowError(`无法验证工作区中的特殊文件 ${path}。`)
      }
    }
  }

  async function scope(folder, prefix) {
    const raw = await registryAt(folder, signal)
    const qualify = path => prefix ? prefix + '/' + path : path
    scopes.set(prefix || '.', raw)
    return { paths: raw.paths.map(qualify), exclude: raw.exclude.map(qualify) }
  }

  const rootRules = await scope(workspace, '')
  await walk(workspace, '', [rootRules], roots.length > 0)
  for (const root of roots) {
    const folder = resolve(workspace, root)
    const info = await lstat(folder).catch(error => {
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    if (!info) {
      selected.set(root, ['仓库缺失'])
      continue
    }
    if (!info.isDirectory() || await realpath(folder) !== folder) {
      throw new WorkflowError(`源码仓库 ${root} 必须是工作区内的普通目录。`)
    }
    selected.set(root, ['仓库'])
    await walk(folder, root, [rootRules, await scope(folder, root)])
  }
  for (const [path, identity] of selected) {
    if (identity[0] === '链接' && !selected.has(identity[2])) {
      throw new WorkflowError(`验证范围内的符号链接 ${path} 指向范围之外。`)
    }
  }
  const records = [...selected].filter(([, identity]) => identity[0] !== '目录')
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
  const configuration = [...scopes]
  return { version: digest(JSON.stringify(['源码指纹版本2', configuration, records])), records, configuration }
}

export async function sourceVersion(workspace, generatedPaths, signal, options) {
  return (await sourceSnapshot(workspace, generatedPaths, signal, options)).version
}

export function verificationSource(task, snapshot, check, stage) {
  if (stage !== '2.6' || !check.unitId) return snapshot.version
  const unitIds = new Set([check.unitId])
  for (const id of unitIds) {
    for (const dependency of task.units?.find(unit => unit.id === id)?.dependsOn ?? []) unitIds.add(dependency)
  }
  const paths = task.implementation.unitPaths.filter(unit => unitIds.has(unit.id)).flatMap(unit => unit.paths).toSorted()
  if (!paths.length) return snapshot.version
  const scoped = task.implementation.unitPaths.flatMap(unit => unit.paths)
  const records = snapshot.records.filter(([path, identity]) => identity[0] !== '目录'
    && (!scoped.some(entry => covers(entry, path)) || paths.some(entry => covers(entry, path))))
  return digest(JSON.stringify(['工作单元源码指纹版本2', snapshot.configuration, paths, records]))
}

export function resultsFor(task, version, checks = task.implementation.checks) {
  return checks.map(check => {
    const latest = task.verification?.[check.id]
    if (!latest || latest.plan !== task.planDigest || latest.source !== (typeof version === 'function' ? version(check) : version) || !check.command) {
      if (latest?.outcome === 'failed') return { ...latest, current: false }
      const base = { id: check.id, target: check.target, cwd: check.cwd, ...(check.command ? { command: check.command } : {}) }
      const prior = latest ? { ...latest, current: false,
        ...(latest.outcome === 'passed' ? { cause: 'stale_source', detail: '源码或编码计划已变化，需要重新验证。' } : {}) } : base
      if (task.requiredReruns?.includes(check.id)) return { ...prior, outcome: 'failed', current: false }
      return { ...prior, outcome: 'unverified' }
    }
    if (latest.outcome === 'unverified' && task.requiredReruns?.includes(check.id)) {
      return { ...latest, outcome: 'failed', current: false }
    }
    return latest
  })
}

export function outcomeOf(results) {
  if (results.some(result => result.outcome === 'failed')) return 'failed'
  return results.length && results.every(result => result.outcome === 'passed') ? 'passed' : 'unverified'
}
