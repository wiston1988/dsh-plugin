import { relative, resolve, join } from 'node:path'
import { documentType, parseDomainMap } from './map.js'
import { changedTerms } from './glossary.js'
import { validateAdr } from './adr.js'
import { bindingStamp, changeSources, checkSharedWithdrawals, recordFor, resolveKnowledgeActions } from './reconciliation.js'
import { decisionGraph, interviewFile } from '../requirements-interview.js'
import { digest, WorkflowError } from '../store.js'
import { editableDirectory, stageOf } from '../workflow.js'

// 只预览原生工具的改动。文件由宿主实际写入，插件不代写或改写工具参数。
function preview(exec, before) {
  const { old_string: old, new_string: replacement, content, replace_all: all } = exec.arguments
  if (exec.name === 'write') {
    if (before !== null) throw new WorkflowError('已有地图或词表请先 read，再用 edit 精确修改。ADR 只能新建。')
    return content
  }
  if (before === null || !old || all || !before.includes(old) || before.indexOf(old) !== before.lastIndexOf(old)) {
    throw new WorkflowError('请先 read 地图或词表，用 edit 替换唯一匹配的原文。')
  }
  return before.replace(old, () => replacement)
}

export function validateDomainChange(snapshot, path, before, after, parseYaml) {
  const type = documentType(path)
  if (!type) throw new WorkflowError('领域文档路径无效：' + path)
  const { kind, key, domain } = type
  if (kind === 'map') {
    const map = parseDomainMap(after, parseYaml)
    for (const row of snapshot.index.domains) {
      if (!map.domains.some(item => item.id === row.id)) throw new WorkflowError('稳定领域标识不得直接删除或重命名：' + row.id)
    }
    return { changes: [] }
  }
  if (domain !== 'global' && !snapshot.index.domains.some(item => item.id === domain)) {
    throw new WorkflowError('请先在 GLOSSARY-MAP.md 登记领域：' + domain)
  }
  if (kind === 'term') return { changes: changedTerms(domain, before ?? '', after) }
  const supersedes = validateAdr(snapshot.index, path, after)
  return { supersedes, changes: [{ key, operation: 'create', hash: digest(after), previous: null }] }
}

export function createDomainEdits(ctx, { store, busy, event, ask, parseYaml, domainSnapshot, artifactTarget, regularFileInfo, readDecisionSource }) {
  const calls = new WeakMap()
  function prepare(exec, workspace, task, path) {
    if (task.pending || busy.has(workspace)) return '当前阶段正在处理或等待审批，请稍后再更新领域资料。'
    if (exec.agent.session.header?.origin === 'subagent' || exec.host !== undefined || typeof exec.token !== 'symbol'
      || exec.arguments.sandbox_permissions || exec.arguments.justification || !['write', 'edit'].includes(exec.name)) {
      return '共享领域资料仅由主对话用本地 write 或 edit 维护。'
    }
    const type = documentType(path)
    if (!type) return '请使用领域地图、domains/<id>/GLOSSARY.md 或编号 ADR 的精确路径。'
    if (type.kind === 'adr' && exec.name !== 'write') return 'ADR 只能用 write 新建带编号的文件。'
    regularFileInfo(workspace, path)
    calls.set(exec.token, { workspace, path, id: task.id, revision: task.revision })
  }

  // 保留宿主已有的文件观察约束，并为未配置观察策略的宿主补上版本保护。
  for (const type of ['write', 'edit']) {
    ctx.on('fs/' + type + '-intent', async (target, actor, next) => {
      const intent = await next()
      const call = calls.get(actor?.token)
      if (!call?.intent) return intent
      if (target.targetKey !== call.target.targetKey || (intent &&
        (intent.kind !== call.intent.kind || intent.version !== call.intent.version))) {
        throw new WorkflowError('领域文档位置或版本已变化，请重新读取。')
      }
      return call.intent
    }, { prepend: true })
  }

  // 不要求先生成阶段文档。已有的本阶段决定在等待 ADR 确认时发生变化，须重新核对。
  async function stageBasis(workspace, task, exec) {
    const stage = stageOf(task)
    const directory = editableDirectory(task, stage)
    const sources = []
    if (directory) {
      for (const name of stage.files) {
        if (!name.endsWith('.md') || !regularFileInfo(workspace, join(directory, name))) continue
        sources.push([name, digest(await readDecisionSource(workspace, task, name, exec))])
      }
    }
    return digest(JSON.stringify([task.request, sources]))
  }

  async function execute(exec, next) {
    const call = calls.get(exec.token)
    const { workspace, id, revision, path } = call
    if (busy.has(workspace)) throw new WorkflowError('工作区正在处理其他操作，请重新 next。')
    busy.add(workspace)
    try {
      const state = store.load(workspace)
      const task = state.tasks[id]
      if (!task || task.revision !== revision || task.pending || task.status !== 'active' ||
        task.owner !== String(exec.agent.session.id) || relative(workspace, resolve(workspace, exec.arguments.file_path)) !== path) {
        throw new WorkflowError('任务、修订或路径已变化，请重新 next。')
      }
      const stage = stageOf(task).id
      const { kind } = documentType(path)
      const adr = kind === 'adr'
      const knowledge = await domainSnapshot(workspace, exec)
      const target = await artifactTarget(ctx, workspace, path, exec.signal)
      const info = await ctx.fs.stat(target, exec.signal)
      const before = info ? await ctx.fs.readText(target, exec.signal) : null
      const after = preview(exec, before)
      if (!after?.trim() || Buffer.byteLength(after) > 640_000) throw new WorkflowError('领域文档必须非空且不超过 640000 字节。')
      const { changes, supersedes } = validateDomainChange(knowledge, path, before, after, parseYaml)
      checkSharedWithdrawals(state.tasks, task, changes)
      if (stage !== '1.3' && changes.some(change => change.operation === 'remove' &&
        task.domainBindings?.some(row => row.terms.includes(change.key)))) {
        throw new WorkflowError('词条仍被已批需求引用，请先回退到需求阶段复核。')
      }
      const transcript = stage === '1.3' && changes.length ? await readDecisionSource(workspace, task, interviewFile, exec) : undefined
      const source = transcript === undefined ? await stageBasis(workspace, task, exec) : digest(transcript)
      const linked = transcript === undefined ? changes.map(change => ({ ...change, sources: [] }))
        : changeSources(decisionGraph(transcript, task.request), task.history, changes)
      const sources = linked.flatMap(change => change.sources)
      let declined = false
      if (adr) {
        const previous = supersedes && await artifactTarget(ctx, workspace, supersedes, exec.signal)
        const detail = [path, ...sources.map(item => item.id + ' ' + item.question + '\n' + item.answer),
          previous && '旧决定摘录\n' + (await ctx.fs.readText(previous, exec.signal)).slice(0, 3000), after].filter(Boolean).join('\n\n')
        const answer = await ask(exec, '确认现在创建项目 ADR？', [['确认写入', '由主对话写入这份 ADR。'], ['暂不写入', '保留现有决定。']], detail)
        declined = answer.choice === '暂不写入'
        if (!declined && answer.choice !== '确认写入') throw new WorkflowError('ADR 未写入，尚未获得明确答复。')
      }
      const latest = store.load(workspace).tasks[id]
      if (latest?.revision !== revision || latest.owner !== task.owner || latest.status !== 'active' ||
        (adr && transcript === undefined && await stageBasis(workspace, task, exec) !== source) ||
        (transcript !== undefined && await readDecisionSource(workspace, task, interviewFile, exec) !== transcript) ||
        (await domainSnapshot(workspace, exec)).fingerprint !== knowledge.fingerprint) {
        throw new WorkflowError('任务、决定依据或领域资料已变化，请重新 next。')
      }
      if (declined) {
        for (const item of sources) {
          const { key } = changes[0]
          event(task, '暂不创建需求决策', task.owner, { stage, path, key, source, operation: 'decline',
            decisionId: item.id, decisionStamp: item.stamp, bindingStamp: bindingStamp(item, key), approval: '暂不写入' })
        }
        if (sources.length) store.commit(state, task)
        throw new WorkflowError('ADR 未写入，用户已拒绝本次提议。请重新 next，不要重复申请。')
      }
      regularFileInfo(workspace, path)
      call.target = target
      call.intent = info ? { version: info.version } : { kind: 'createIfAbsent' }
      const result = await next()
      if (result.isError) return result
      if (await ctx.fs.readText(target, exec.signal) !== after) throw new WorkflowError('实际文件与预览不同，请核对磁盘内容和审计。')
      const details = { stage, path, supersedes, sha256: digest(after), source,
        ...(adr ? { approval: '确认写入' } : { summary: kind === 'map' ? '更新领域地图' : '自动更新词表' }) }
      if (!linked.length) event(task, '更新领域文档', task.owner, details)
      for (const { sources, ...change } of linked) {
        if (!sources.length) event(task, '更新领域文档', task.owner, { ...details, ...change })
        for (const item of sources) event(task, '更新需求项目文档', task.owner, { ...details, ...change,
          decisionId: item.id, decisionStamp: item.stamp, bindingStamp: bindingStamp(item, change.key) })
      }
      store.commit(state, task)
      return result
    } finally {
      calls.delete(exec.token)
      busy.delete(workspace)
    }
  }

  async function retain(workspace, state, task, input, exec) {
    const { key, decisionId } = input
    const reason = input.reason?.trim()
    const transcript = await readDecisionSource(workspace, task, interviewFile, exec)
    const graph = decisionGraph(transcript, task.request)
    const knowledge = await domainSnapshot(workspace, exec)
    const item = graph.sources.get(decisionId)
    const doc = recordFor(knowledge, key)
    const path = doc?.path
    if (!reason || reason.length > 12000 || !item?.stamp || graph.result.issues.length || !path || knowledge.index.supersededBy[path] ||
      !resolveKnowledgeActions(graph, task.history, knowledge).knowledgeActions.some(action =>
        action.key === key && action.decisionId === decisionId && ['review_term', 'review_adr', 'withdraw_term', 'update_term'].includes(action.action))) {
      throw new WorkflowError('请引用已复核题号、待复核的限定标识 key 和保留理由。')
    }
    regularFileInfo(workspace, path)
    const adr = doc.kind === 'adr'
    if (adr) {
      const target = await artifactTarget(ctx, workspace, path, exec.signal)
      const answer = await ask(exec, '决定已变化，确认该 ADR 仍适用？', [['确认保留', '记录理由。'], ['暂不保留', '继续复核。']],
        [path, decisionId, item.answer, item.obsolete, reason, (await ctx.fs.readText(target, exec.signal)).slice(0, 3000)].filter(Boolean).join('\n\n'))
      if (answer.choice !== '确认保留') return { notice: 'ADR 仍待复核。' }
    }
    if (store.load(workspace).tasks[task.id]?.revision !== task.revision ||
      await readDecisionSource(workspace, task, interviewFile, exec) !== transcript ||
      (await domainSnapshot(workspace, exec)).fingerprint !== knowledge.fingerprint) throw new WorkflowError('复核依据已变化，请重新 next。')
    event(task, '复核需求项目文档', task.owner, { stage: '1.3', key, path, decisionId, decisionStamp: item.stamp, reason,
      operation: 'retain', hash: doc.hash, bindingStamp: bindingStamp(item, key),
      source: digest(transcript), ...(adr ? { approval: '确认保留' } : { summary: '自动记录词表保留理由' }) })
    store.commit(state, task)
    return { id: task.id, revision: task.revision, path, key, retained: true }
  }
  return { prepare, has: token => calls.has(token), execute, retain }
}
