import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { renderAudit } from './audit.js'
import { digest, WorkflowError } from './store.js'
import { routes, stageOf } from './workflow.js'

const marker = '<!-- td-aidlc-state:2'
const directoryPattern = /^\d{6}-[\p{L}\p{N}-]+$/u
const taskIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const fileStat = path => lstatSync(path, { throwIfNoEntry: false })
const oneLine = value => String(value ?? '').replace(/[\r\n]+/g, ' ')

function directory(parent, name, create = false) {
  const path = join(parent, name)
  const stat = fileStat(path)
  if (stat && !stat.isDirectory()) throw new WorkflowError(`流程目录不是普通目录：${path}`)
  if (!stat && create) mkdirSync(path, { recursive: true })
  return path
}

function atomicWrite(path, content, createOnly = false) {
  const temporary = `${path}.${randomUUID()}.tmp`
  writeFileSync(temporary, content, { flag: 'wx', mode: 0o600 })
  try {
    if (createOnly) linkSync(temporary, path)
    else renameSync(temporary, path)
  } finally {
    if (fileStat(temporary)) unlinkSync(temporary)
  }
}

function readTask(folder, name) {
  const path = join(folder, 'aidlc-state.md')
  const stat = fileStat(path)
  if (!stat) return null
  if (!stat.isFile()) throw new WorkflowError(`任务状态不是普通文件：${path}`)
  const text = readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
  const start = text.indexOf(`\n${marker}\n`)
  if (start < 0) return null
  const payload = text.slice(start + marker.length + 2)
  try {
    if (!payload.endsWith('\n-->\n')) throw new Error('缺少任务状态结束标记')
    const task = JSON.parse(payload.slice(0, -5))
    if (typeof task.id !== 'string' || !taskIdPattern.test(task.id) || task.intentDirectory !== name
      || !Object.hasOwn(routes, task.route) || !Number.isSafeInteger(task.index) || task.index < 0
      || task.index > routes[task.route].length || !Number.isSafeInteger(task.revision) || task.revision < 1
      || !['active', 'paused', 'completed'].includes(task.status) || !Array.isArray(task.history)
      || !task.artifacts || !stageOf(task) && task.status !== 'completed') {
      throw new Error('任务状态字段无效')
    }
    if (task.queuePlan !== undefined) {
      const plan = task.queuePlan
      if (!Array.isArray(plan) || plan.length < 2 || plan[0]?.id !== task.id || task.queueId !== task.id
        || new Set(plan.map(row => row.id)).size !== plan.length || plan.some((row, i) =>
          !taskIdPattern.test(row.id) || !Object.hasOwn(routes, row.route) || typeof row.title !== 'string'
          || typeof row.request !== 'string' || !Array.isArray(row.dependsOn)
          || row.dependsOn.some(n => !Number.isSafeInteger(n) || n < 1 || n > i))) {
        throw new Error('队列清单或前置依赖无效')
      }
    }
    return task
  } catch (error) {
    throw new WorkflowError(`无法读取任务状态：${path}`, { cause: error })
  }
}

function renderState(task) {
  const stage = stageOf(task)
  const files = task.pending?.files?.map(({ path }) => `- ${oneLine(path)}`) ?? []
  const labels = { active: '进行中', paused: '暂停', completed: '完成' }
  // 注释结束符只可能出现在 JSON 字符串里，转义它可保持 Markdown 和 JSON 都有效。
  const payload = JSON.stringify(task).replaceAll('-->', '--\\u003e')
  return ['# 研发任务状态', '', `- 任务 ${oneLine(task.title)}`, `- 路线 ${task.route}`,
    `- 当前阶段 ${stage ? `${stage.id} ${stage.name}` : '已结束'}`,
    `- 状态 ${labels[task.status]}`, `- 修订 ${task.revision}`,
    ...(task.queueId ? ['- 所属队列 ' + task.queueId] : []),
    ...(task.blockedReason ? ['- 阻塞原因 ' + oneLine(task.blockedReason)] : []),
    ...(task.queuePlan ? ['', '## 已确认的任务队列', '', ...task.queuePlan.map((row, i) =>
      (i + 1) + '. ' + oneLine(row.title) + '（' + row.route + '，前置任务 ' + (row.dependsOn.join('、') || '无') + '）')] : []),
    '', '## 阶段进度', '', ...routes[task.route].map((step, index) =>
      `- [${index < task.index ? 'x' : ' '}] ${step.id} ${step.name}`),
    '', '## 待确认产物', '', ...(files.length ? files : ['无。']), '', marker, payload, '-->', ''].join('\n')
}

function syncAudit(audit, task, shard) {
  if (!task.history.some(event => event.auditShard === shard)) return
  const path = join(audit, `${shard}.md`)
  const stat = fileStat(path)
  if (stat && !stat.isFile()) throw new WorkflowError(`审计分片不是普通文件：${path}`)
  const existing = stat ? readFileSync(path, 'utf8') : ''
  const prefix = existing.replace(/\r\n/g, '\n')
  const expected = renderAudit(task, event => event.auditShard === shard)
  if (!expected.startsWith(prefix)) throw new WorkflowError(`任务审计与已提交状态不一致：${path}`)
  const suffix = expected.slice(prefix.length)
  if (suffix) atomicWrite(path, existing + (existing.includes('\r\n') ? suffix.replaceAll('\n', '\r\n') : suffix), !stat)
}

export function createIntentStore(profileDir, logger) {
  const baselines = new WeakMap()
  const profilePath = join(profileDir, 'td-aidlc', 'profile-id')
  let profile

  function profileId() {
    if (profile) return profile
    directory(profileDir, 'td-aidlc', true)
    try {
      if (!fileStat(profilePath)) atomicWrite(profilePath, randomUUID(), true)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    profile = readFileSync(profilePath, 'utf8')
    return profile
  }

  function root(workspace, create = false) {
    return directory(directory(workspace, 'aidlc', create), 'intents', create)
  }

  function auditShard(workspace) {
    for (let folder = workspace; ; folder = dirname(folder)) {
      if (fileStat(join(folder, '.git'))) {
        // Git 为独立克隆和关联工作树分别提供本地元数据目录。
        const gitDirectory = execFileSync('git', ['rev-parse', '--absolute-git-dir'], {
          cwd: folder, encoding: 'utf8', timeout: 5_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        }).trim()
        const path = join(gitDirectory, 'td-aidlc-audit-shard')
        if (!fileStat(path)) {
          const host = hostname().toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 48) || 'host'
          try {
            atomicWrite(path, `${host}-${randomUUID()}\n`, true)
          } catch (error) {
            if (error.code !== 'EEXIST') throw error
            logger.warn('审计分片身份已由另一进程创建\n%s', error.stack)
          }
        }
        if (!fileStat(path)?.isFile()) throw new WorkflowError(`审计分片身份不是普通文件：${path}`)
        const shard = readFileSync(path, 'utf8').trim()
        if (!/^[a-z0-9-]{1,48}-[a-f0-9-]{36}$/u.test(shard) || !taskIdPattern.test(shard.slice(-36))) {
          throw new WorkflowError(`审计分片身份无效：${path}`)
        }
        return shard
      }
      if (dirname(folder) === folder) return `local-${digest(`${profileId()}\n${workspace}`)}`
    }
  }

  function load(workspace) {
    const state = { workspace, tasks: {} }
    const path = root(workspace)
    const names = fileStat(path) ? readdirSync(path, { withFileTypes: true }) : []
    const versions = new Map()
    for (const entry of names) {
      if (!entry.isDirectory() || !directoryPattern.test(entry.name)) continue
      const task = readTask(join(path, entry.name), entry.name)
      if (!task) continue
      if (versions.has(task.id)) throw new WorkflowError(`发现重复的研发任务编号：${task.id}`)
      versions.set(task.id, task.revision)
      if (task.ownerProfile !== digest(`${profileId()}\n${workspace}`)) {
        if (task.status === 'active') task.status = 'paused'
        task.owner = null
        delete task.startMessageId
      }
      state.tasks[task.id] = task
    }
    for (const member of Object.values(state.tasks)) {
      if (!member.queueId) continue
      const plan = state.tasks[member.queueId]?.queuePlan
      const row = plan?.find(item => item.id === member.id)
      if (!row || row.dependsOn.some(n => state.tasks[plan[n - 1].id]?.status !== 'completed')) {
        throw new WorkflowError('任务队列记录不完整，请核对首项及前置任务目录。')
      }
    }
    baselines.set(state, versions)
    return state
  }

  function commit(state, task) {
    const path = root(state.workspace, true)
    const lock = join(path, '.td-aidlc-write.lock')
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 })
    } catch (error) {
      if (error.code === 'EEXIST') throw new WorkflowError('任务目录正在写入，请稍后重试。', { cause: error })
      throw error
    }
    try {
      const latest = load(state.workspace)
      const expected = baselines.get(state)?.get(task.id)
      const plan = task.queueId && state.tasks[task.queueId]?.queuePlan
      if (plan?.some(row => baselines.get(latest).get(row.id) !== baselines.get(state).get(row.id))) {
        throw new WorkflowError('任务队列已在其他对话中更新，请刷新状态。')
      }
      if (baselines.get(latest)?.get(task.id) !== expected
        || task.status === 'active' && Object.values(latest.tasks).some(item => item.id !== task.id && item.status === 'active')) {
        throw new WorkflowError('流程状态已在别处更新，请先刷新状态再试。')
      }
      if (expected === undefined) {
        const base = task.intentDirectory
        for (let suffix = 2; fileStat(join(path, task.intentDirectory)); suffix += 1) {
          task.intentDirectory = `${base}-${suffix}`
        }
        mkdirSync(join(path, task.intentDirectory))
      }
      const folder = directory(path, task.intentDirectory)
      const audit = directory(folder, 'audit', true)
      const shard = auditShard(state.workspace)
      // 先补齐上次已提交的记录，再提交新的状态。崩溃恢复时可以按序号重试。
      const previousTask = latest.tasks[task.id]
      if (previousTask) {
        if (task.history.length < previousTask.history.length
          || previousTask.history.some((event, index) => JSON.stringify(event) !== JSON.stringify(task.history[index]))) {
          throw new WorkflowError('已提交的审计历史只能追加。')
        }
        syncAudit(audit, previousTask, shard)
      }
      for (const event of task.history.slice(previousTask?.history.length ?? 0)) event.auditShard = shard
      task.ownerProfile = digest(`${profileId()}\n${state.workspace}`)
      atomicWrite(join(folder, 'aidlc-state.md'), renderState(task), expected === undefined)
      baselines.get(state)?.set(task.id, task.revision)
      try {
        syncAudit(audit, task, shard)
      } catch (error) {
        logger.warn('任务状态已保存，审计文件将在下次状态提交时重建\n%s', error instanceof Error ? error.stack : String(error))
      }
    } finally {
      unlinkSync(lock)
    }
  }

  return { load, commit }
}
