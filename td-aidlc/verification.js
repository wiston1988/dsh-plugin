import { createHash } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { lstat, readdir, readFile, readlink, realpath } from 'node:fs/promises'
import { isAbsolute, join, posix, relative, resolve, sep, win32 } from 'node:path'
import { digest, WorkflowError } from './store.js'

const managed = /^(?:aidlc\/(?:intents|memory|codekb|sensors|stages)(?:\/|$)|\.dsh(?:\/|$))/i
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

function text(value, label, max = 4000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new WorkflowError(`请提供有效的${label}。`)
  return value.trim()
}

export function implementationPlan(input, task, scopes, issues) {
  const scope = input?.scope === undefined ? undefined : text(input.scope, '实施范围')
  const paths = pathsOf(input?.paths ?? [...new Set(scopes.flatMap(unit => unit.paths))])
  const newPaths = input.newPaths === undefined ? undefined : pathsOf(input.newPaths)
  const testRepairPaths = pathsOf(input?.testRepairPaths ?? [])
  const generatedPaths = pathsOf(input?.generatedPaths ?? [])
  const sourceRoots = input.sourceRoots === undefined ? undefined : pathsOf(input.sourceRoots)
  if (sourceRoots?.some(root => isFrameworkPath(root) || root.split('/').some(part => cacheNames.has(part)))) {
    throw new WorkflowError('参与验证的仓库根必须位于研发状态和依赖缓存目录之外。')
  }
  const excluded = path => generatedPaths.some(entry => path === entry || path.startsWith(entry + '/'))
  const rangeIssues = []
  for (const [field, entries] of [['implementation.newPaths', newPaths ?? []], ['implementation.testRepairPaths', testRepairPaths],
    ['unit-execution-plan.json', scopes.flatMap(unit => unit.paths)]]) {
    const missing = entries.filter(path => !paths.includes(path))
    if (missing.length) rangeIssues.push(`${field} 的下列文件必须包含在 implementation.paths 中：${missing.join('、')}。`)
  }
  const overlaps = paths.filter(excluded)
  if (overlaps.length) rangeIssues.push(`implementation.generatedPaths 覆盖了编码文件：${overlaps.join('、')}。请缩小生成物范围。`)
  const ids = new Set()
  const units = task.units ?? []
  const pendingUnits = units.filter(unit => !unit.completion)
  const requestedUnits = input.unitPaths ?? pendingUnits.map(unit => ({
    id: unit.id, paths: scopes.find(item => item.id === unit.id)?.paths ?? [],
  }))
  if (!pendingUnits.length && Array.isArray(requestedUnits) && requestedUnits.length) {
    throw new WorkflowError('当前任务没有待实施工作单元，请省略 implementation.unitPaths 或传空数组。')
  }
  if (!Array.isArray(requestedUnits) || requestedUnits.length > units.length) {
    throw new WorkflowError('工作单元的文件范围无效。')
  }
  const unitPaths = requestedUnits.map(unit => ({ id: unit?.id, paths: pathsOf(unit?.paths) }))
  if (unitPaths.some(unit => !pendingUnits.some(item => item.id === unit.id) || unit.paths.some(path => !paths.includes(path)))
    || new Set(unitPaths.map(unit => unit.id)).size !== unitPaths.length
    || pendingUnits.some(unit => !unitPaths.some(item => item.id === unit.id))
    || scopes.some(scope => scope.paths.some(path => !unitPaths.find(unit => unit.id === scope.id)?.paths.includes(path)))) {
    throw new WorkflowError('每个待实施工作单元需要独立的文件范围，并行范围须包含在该单元的批准范围内。')
  }
  if (!Array.isArray(input?.checks) || input.checks.length < 1 || input.checks.length > 40) {
    throw new WorkflowError('编码计划必须列出 1 到 40 项验证目标。')
  }
  const checks = input.checks.map(check => {
    const id = text(check?.id, '验证编号', 48)
    const target = text(check.target, '验证目标', 600)
    const cwd = check.cwd ?? '.'
    const unitId = check.unitId
    const command = check.command === undefined || check.command === '' ? undefined : text(check.command, `验证目标 ${id} 的命令`)
    const timeoutMs = check.timeoutMs ?? 120_000
    if (!/^[\w-]+$/.test(id) || ids.has(id) || (cwd !== '.' && !isProjectPath(cwd)) || excluded(cwd)
      || (unitId !== undefined && !units.some(unit => unit.id === unitId))
      || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300_000) {
      throw new WorkflowError(`验证目标 ${id} 的编号、工作目录、单元或超时无效。`)
    }
    if (unitId !== undefined && !command) rangeIssues.push(`验证目标 ${id} 属于单元 ${unitId}，请填写 implementation.checks 中该目标的 command。`)
    ids.add(id)
    return { id, target, cwd, ...(command ? { command, timeoutMs } : {}), ...(unitId ? { unitId } : {}) }
  })
  const unchecked = pendingUnits.filter(unit => !checks.some(check => check.unitId === unit.id && check.command))
  if (unchecked.length) rangeIssues.push(`每个待完成的工作单元至少需要一项可执行的验证命令，缺少命令的单元：${unchecked.map(unit => unit.id).join('、')}。`)
  const rangeErrors = rangeIssues.map(issue => new WorkflowError(issue))
  if (issues) issues.push(...rangeErrors)
  else if (rangeErrors.length) throw new WorkflowError(rangeIssues.join('\n'), { cause: new AggregateError(rangeErrors) })
  let writeCommands
  if (input.writeCommands !== undefined) {
    if (!Array.isArray(input.writeCommands) || input.writeCommands.length > 20) throw new WorkflowError('写入命令最多允许 20 项。')
    writeCommands = input.writeCommands.map(entry => {
      const id = text(entry?.id, '写入命令编号', 48)
      const cwd = entry.cwd ?? '.'
      const outputs = pathsOf(entry.paths)
      if (!/^[\w-]+$/u.test(id) || ids.has(id) || (cwd !== '.' && !isProjectPath(cwd))
        || !outputs.length || outputs.some(path => !paths.includes(path))) {
        throw new WorkflowError(`写入命令 ${id} 需要唯一编号、有效工作目录及明确的已批准文件范围。`)
      }
      ids.add(id)
      return { id, cwd, command: text(entry.command, '写入命令'), paths: outputs }
    })
  }
  return { paths, ...(scope && { scope }), ...(newPaths === undefined ? {} : { newPaths }), unitPaths, testRepairPaths, generatedPaths,
    ...(sourceRoots === undefined ? {} : { sourceRoots }), ...(writeCommands === undefined ? {} : { writeCommands }), checks }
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

export async function sourceSnapshot(workspace, generatedPaths, signal, { roots = [], requiredPaths = [] } = {}) {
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
      const registered = forced.some(included => covers(included, path))
      const ancestor = forced.some(included => covers(path, included))
      const excluded = [...exclusions, ...ruleSets.flatMap(rule => rule.exclude)].some(entry => covers(entry, path))
      if (excluded && requiredPaths.some(required => (covers(path, required) || covers(required, path))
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
  const scoped = new Set(task.implementation.unitPaths.flatMap(unit => unit.paths))
  const active = new Set(paths)
  const records = snapshot.records.filter(([path, identity]) => identity[0] !== '目录' && (!scoped.has(path) || active.has(path)))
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
