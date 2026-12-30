import { basename, join, relative, resolve } from 'node:path'
import { checkGlossaryChange, isProjectAdr, projectGlossary } from './domain-knowledge.js'
import { decisionGraph, documentReviews, interviewFile } from './requirements-interview.js'
import { digest, WorkflowError } from './store.js'
import { editableDirectory, stageOf } from './workflow.js'

// 只预览原生工具的改动。文件由宿主实际写入，插件不代写或改写工具参数。
function preview(exec, before) {
  const { old_string: old, new_string: replacement, content, replace_all: all } = exec.arguments
  if (exec.name === 'write') {
    if (before !== null) throw new WorkflowError('已有词表请先 read，再用 edit 精确修改。ADR 只能新建。')
    return content
  }
  if (before === null || !old || all || !before.includes(old) || before.indexOf(old) !== before.lastIndexOf(old)) {
    throw new WorkflowError('请先 read 词表，用 edit 替换唯一匹配的原文。')
  }
  return before.replace(old, () => replacement)
}

function glossaryTerms(text) {
  const terms = new Map()
  let context = '', term
  for (const line of text.split(/\r?\n/u)) {
    if (/^##\s/u.test(line)) {
      context = line.trim()
      term = undefined
    }
    const name = /^\*\*([^*]+)\*\*\s*[：:]/u.exec(line)?.[1].trim()
    if (name) {
      term = { name, lines: [] }
      terms.set(JSON.stringify([context, name]), term)
    }
    if (term && line.trim()) term.lines.push(line.trim())
  }
  return terms
}

function changedTerms(before, after) {
  const old = glossaryTerms(before)
  const current = glossaryTerms(after)
  const names = new Set()
  for (const [key, term] of [...old, ...current]) {
    if (old.get(key)?.lines.join('\n') !== current.get(key)?.lines.join('\n')) names.add(term.name)
  }
  return [...names]
}

function interviewSources(task, text, path, before, after) {
  const graph = decisionGraph(text, task.interviewVersion)
  if (graph.result.issues.length) throw new WorkflowError(graph.result.issues.join('。'))
  const glossary = path === projectGlossary
  const field = glossary ? '关联词表' : '关联决策'
  const keys = glossary ? changedTerms(before, after) : [path]
  if (!keys.length) throw new WorkflowError('请按「**规范名**：定义」编辑可追溯的词条。')
  const sources = new Set()
  for (const key of keys) {
    const matches = [...graph.nodes.values()].filter(item => item.links[field]?.split(/\s*[、,，]\s*/u).includes(key))
    if (!matches.length || matches.some(item => !item.stamp || item.obsolete)) {
      throw new WorkflowError('请先在已回答且有效的题下写「' + field + '：' + key + '」，核对前置决定。')
    }
    for (const item of matches) sources.add(item)
  }
  return [...sources]
}

function replacementOf(path, content, index) {
  const number = value => BigInt(basename(value).split('-')[0])
  if (index.adrs.some(item => number(item) === number(path))) throw new WorkflowError('该 ADR 编号已使用，请新建不同编号。')
  const markers = content.split(/\r?\n/u).filter(line => /^\s*替代决定[：:]/u.test(line))
  if (!markers.length) return
  const old = /^替代决定：(.+)$/u.exec(markers[0])?.[1]
  if (markers.length !== 1 || !index.adrs.includes(old) || index.supersededBy?.[old]) {
    throw new WorkflowError('请单独写一行「替代决定：旧 ADR 完整相对路径」，只能替代仍有效的决定。')
  }
  return old
}

export function createDomainEdits(ctx, { store, busy, event, ask, domainSnapshot, artifactTarget, regularFileInfo, readDecisionSource }) {
  const calls = new WeakMap()
  function prepare(exec, workspace, task, path) {
    if (task.pending || busy.has(workspace)) return '当前阶段正在处理或等待审批，请稍后再更新领域资料。'
    if (exec.agent.session.header?.origin === 'subagent' || exec.host !== undefined || typeof exec.token !== 'symbol'
      || exec.arguments.sandbox_permissions || exec.arguments.justification || !['write', 'edit'].includes(exec.name)) {
      return '共享领域资料仅由主对话用本地 write 或 edit 维护。'
    }
    if (path !== projectGlossary && (!isProjectAdr(path) || exec.name !== 'write')) return 'ADR 只能用 write 新建带编号的文件。'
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
      const glossary = path === projectGlossary
      const knowledge = await domainSnapshot(workspace, exec)
      const target = await artifactTarget(ctx, workspace, path, exec.signal)
      const info = await ctx.fs.stat(target, exec.signal)
      const before = info ? await ctx.fs.readText(target, exec.signal) : null
      const after = preview(exec, before)
      if (!after?.trim() || Buffer.byteLength(after) > 640_000) throw new WorkflowError('领域文档必须非空且不超过 640000 字节。')
      if (glossary) checkGlossaryChange(before ?? '', after)
      const supersedes = glossary ? undefined : replacementOf(path, after, knowledge.index)
      const transcript = stage === '1.3' ? await readDecisionSource(workspace, task, interviewFile, exec) : undefined
      const source = transcript === undefined ? await stageBasis(workspace, task, exec) : digest(transcript)
      const sources = transcript === undefined ? [] : interviewSources(task, transcript, path, before ?? '', after)
      if (!glossary) {
        const previous = supersedes && await artifactTarget(ctx, workspace, supersedes, exec.signal)
        const detail = [path, ...sources.map(item => item.id + ' ' + item.question + '\n' + item.answer),
          previous && '旧决定摘录\n' + (await ctx.fs.readText(previous, exec.signal)).slice(0, 3000), after].filter(Boolean).join('\n\n')
        const answer = await ask(exec, '确认现在创建项目 ADR？', [['确认写入', '由主对话写入这份 ADR。'], ['暂不写入', '保留现有决定。']], detail)
        if (answer.choice !== '确认写入') throw new WorkflowError('ADR 未写入，请按用户意见继续。')
      }
      const latest = store.load(workspace).tasks[id]
      if (latest?.revision !== revision || latest.owner !== task.owner || latest.status !== 'active' ||
        (!glossary && transcript === undefined && await stageBasis(workspace, task, exec) !== source) ||
        (transcript !== undefined && await readDecisionSource(workspace, task, interviewFile, exec) !== transcript) ||
        (await domainSnapshot(workspace, exec)).fingerprint !== knowledge.fingerprint) {
        throw new WorkflowError('任务、决定依据或领域资料已变化，请重新 next。')
      }
      regularFileInfo(workspace, path)
      call.target = target
      call.intent = info ? { version: info.version } : { kind: 'createIfAbsent' }
      const result = await next()
      if (result.isError) return result
      if (await ctx.fs.readText(target, exec.signal) !== after) throw new WorkflowError('实际文件与预览不同，请核对磁盘内容和审计。')
      const details = { stage, path, supersedes, sha256: digest(after), source,
        ...(glossary ? { summary: '自动更新词表' } : { approval: '确认写入' }) }
      if (sources.length) {
        for (const item of sources) event(task, '更新需求项目文档', task.owner, { ...details, decisionId: item.id, decisionStamp: item.stamp })
      } else event(task, '更新领域文档', task.owner, details)
      store.commit(state, task)
      return result
    } finally {
      calls.delete(exec.token)
      busy.delete(workspace)
    }
  }

  async function retain(workspace, state, task, input, exec) {
    const { path, decisionId } = input
    const reason = input.reason?.trim()
    const transcript = await readDecisionSource(workspace, task, interviewFile, exec)
    const graph = decisionGraph(transcript, task.interviewVersion)
    const knowledge = await domainSnapshot(workspace, exec)
    const item = graph.nodes.get(decisionId)
    if (!reason || reason.length > 12000 || !item?.stamp || graph.result.issues.length || !documentReviews(graph, task.history, knowledge.index)
      .some(review => review.path === path && review.decisionId === decisionId)) throw new WorkflowError('请引用已复核题号、待复核路径和保留理由。')
    if (!(path === projectGlossary || isProjectAdr(path)) || !regularFileInfo(workspace, path)) throw new WorkflowError('请核对领域文档路径。')
    const adr = isProjectAdr(path)
    if (adr) {
      const target = await artifactTarget(ctx, workspace, path, exec.signal)
      const answer = await ask(exec, '决定已变化，确认该 ADR 仍适用？', [['确认保留', '记录理由。'], ['暂不保留', '继续复核。']],
        [path, decisionId, item.answer, item.obsolete, reason, (await ctx.fs.readText(target, exec.signal)).slice(0, 3000)].filter(Boolean).join('\n\n'))
      if (answer.choice !== '确认保留') return { notice: 'ADR 仍待复核。' }
    }
    if (store.load(workspace).tasks[task.id]?.revision !== task.revision ||
      await readDecisionSource(workspace, task, interviewFile, exec) !== transcript ||
      (await domainSnapshot(workspace, exec)).fingerprint !== knowledge.fingerprint) throw new WorkflowError('复核依据已变化，请重新 next。')
    event(task, '复核需求项目文档', task.owner, { stage: '1.3', path, decisionId, decisionStamp: item.stamp, reason,
      source: digest(transcript), ...(adr ? { approval: '确认保留' } : { summary: '自动记录词表保留理由' }) })
    store.commit(state, task)
    return { id: task.id, revision: task.revision, path, retained: true }
  }
  return { prepare, has: token => calls.has(token), execute, retain }
}
