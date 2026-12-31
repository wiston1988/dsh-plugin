import { personas, stageById } from './catalog.js'
import { roleBrief } from './disclosure.js'
import { domainRule } from './domain/rules.js'
import { parseLinks } from './domain/reconciliation.js'
import { randomUUID } from 'node:crypto'
import { digest, WorkflowError } from './store.js'

export function interviewHistory(task) {
  return task.history.filter(event => event.type === '回退阶段'
    ? ['1.1', '1.2', '1.3'].includes(event.stage)
    : event.stage === '1.3' && ['核对需求知识引用', '暂不创建需求决策', '更新需求项目文档', '复核需求项目文档', '要求修改'].includes(event.type))
}

export const interviewFile = 'requirements-analysis-questions.md'

// 访谈原答只保存在澄清文件，历史记录用于核对退回和写入依据。
export function requirementFeedback(task) {
  const latest = interviewHistory(task).findLast(entry => ['要求修改', '回退阶段'].includes(entry.type))
  return latest?.comment || latest?.reason
}

// 读取 Agent 已写的 Markdown。问答原文只保存在文件中，提交和共享文档写入共用同一解析方式。
export function interviewSections(text) {
  const sections = new Map()
  let title
  for (const line of text.replace(/^ {0,3}```[^\n]*\n[\s\S]*?^ {0,3}```[^\n]*$/gm, '').split(/\r?\n/u)) {
    const heading = /^ {0,3}##[ \t]+(.+?)\s*#*\s*$/u.exec(line)
    if (heading) {
      title = heading[1].trim()
      if (!sections.has(title)) sections.set(title, [])
    } else if (title) sections.get(title).push(line.trim())
  }
  return sections
}

const linkFields = ['关联需求', '关联词表', '修订词表', '撤回词表', '关联决策']

function questionBlocks(lines) {
  const blocks = []
  let current
  for (const line of lines) {
    const heading = /^###\s+(Q\d+)\b[.、：: \t-]*(.*)$/u.exec(line)
    if (heading) {
      current = { id: heading[1], question: heading[2].trim(), lines: [] }
      blocks.push(current)
    } else if (current) current.lines.push(line.replace(/^[-*+]\s+/u, ''))
  }
  return blocks.map(({ id, question, lines }) => {
    const fields = new Map()
    const errors = []
    for (const line of lines) {
      const pair = /^(状态|失效依据|依赖|轮次|前置指纹|生效条件|关联需求|关联词表|修订词表|撤回词表|关联决策|建议及理由)[：:]\s*(.*)$/u.exec(line)
      if (!pair) continue
      if (fields.has(pair[1])) errors.push(id + ' 重复填写了' + pair[1])
      fields.set(pair[1], pair[2].trim())
    }
    const answers = lines.filter(line => line.startsWith('[Answer]:'))
    const answer = answers[0]?.slice('[Answer]:'.length).trim() ?? ''
    if (answers.length > 1) errors.push(id + ' 请只保留一行原答')
    const dependency = fields.get('依赖')
    const dependsOn = dependency && dependency !== '无' ? dependency.split(/[、，,\s]+/u) : []
    const round = fields.get('轮次')
    if (round !== undefined && (!/^[1-9]\d*$/.test(round) || !Number.isSafeInteger(Number(round)))) errors.push(id + ' 轮次须为正整数')
    if (fields.has('依赖') && (!dependency || dependsOn.some(key => !/^Q\d+$/.test(key)) || new Set(dependsOn).size !== dependsOn.length)) {
      errors.push(id + ' 依赖请写无或不重复的题号，生效条件单列')
    }
    const obsolete = fields.get('失效依据')
    const status = fields.get('状态')
    if (status !== undefined && !['已确认', '待确认', '等待答复', '已跳过', '已失效'].includes(status)) errors.push(id + ' 状态无效')
    if (status && (status === '已失效') !== Boolean(obsolete)) errors.push(id + ' 仍未解决，失效状态与失效依据须同时填写')
    return { id, question, answer, status, obsolete, dependsOn, dependency, errors, round: Number(round),
      basis: fields.get('前置指纹'), condition: fields.get('生效条件'), recommendation: fields.get('建议及理由'),
      links: Object.fromEntries(linkFields.filter(key => fields.get(key)).map(key => [key, fields.get(key)])) }
  })
}

// 文件一直是唯一问答来源。前置指纹含所有祖先的决定，修改无关分支不会使本题失效。
export function decisionGraph(text, originalRequest) {
  const sections = interviewSections(text)
  const lines = sections.get('澄清记录') ?? []
  const { nodes, result } = evaluateDecisions(questionBlocks(lines))
  const { issues } = result
  const sources = new Map(nodes)
  // 明确的原始请求可独立沉淀知识。后来增加问题时仍可核对原关联，不伪造新题。
  if (originalRequest && (nodes.size || lines.some(line => /^\[Answer\]:\s*无待澄清问题[，。；：, ]+\S+/u.test(line)))) {
    const request = { id: 'request', question: '原始请求', answer: originalRequest, stamp: digest(originalRequest), links: {}, errors: [] }
    for (const line of sections.get('需求分析') ?? []) {
      const pair = /^(?:[-*+]\s+)?([^：:]+)[：:]\s*(.*)$/u.exec(line)
      if (!pair || !linkFields.includes(pair[1])) continue
      if (request.links[pair[1]]) request.errors.push('原始请求重复填写了' + pair[1])
      request.links[pair[1]] = pair[2].trim()
    }
    parseLinks(request)
    issues.push(...request.errors)
    if (issues.length) result.ready = []
    sources.set(request.id, request)
  }
  return { nodes, result, sources }
}

// 完整访谈由文件指定轮次，快速路线按依赖自动解锁，不要求填写轮次或指纹。
export function evaluateDecisions(questions, automatic = false) {
  const nodes = new Map()
  const children = new Map()
  const issues = []
  for (const item of questions) {
    if (nodes.has(item.id)) issues.push(item.id + ' 编号重复，请合并原答和后续修订。')
    if (!automatic && (!item.status || !item.dependency || !item.round)) issues.push(item.id + ' 需明确轮次、依赖和状态。')
    if (!item.question) issues.push(item.id + ' 缺少题干。')
    if (!item.dependsOn.length && item.basis) issues.push(item.id + ' 无前置题，请清除旧前置指纹并重新核对。')
    parseLinks(item)
    issues.push(...item.errors)
    nodes.set(item.id, item)
    children.set(item.id, [])
  }
  const queue = []
  for (const item of nodes.values()) {
    item.remaining = item.dependsOn.length
    if (!item.remaining) queue.push(item)
    for (const key of item.dependsOn) {
      if (!nodes.has(key)) issues.push(item.id + ' 依赖不存在的题号 ' + key)
      else children.get(key).push(item)
    }
  }
  const ready = [], waiting = [], blocked = [], recheck = [], confirmed = [], obsolete = []
  const basis = {}
  for (const item of queue) {
    const parents = item.dependsOn.map(key => nodes.get(key))
    const settled = parents.every(parent => parent.stamp)
    const inactive = parents.some(parent => parent.obsolete)
    if (settled && parents.length) {
      basis[item.id] = digest(JSON.stringify(parents.map(parent => parent.stamp).sort())).slice(0, 16)
    }
    const deferred = item.status === '等待答复' || item.status === '已跳过'
    const resolved = !deferred && item.status !== '待确认' && (item.answer || item.obsolete)
    if (!automatic && parents.some(parent => parent.round >= item.round)) {
      issues.push(item.id + ' 轮次须晚于所有前置题。')
      recheck.push(item.id)
    } else if (!settled || (inactive && !item.obsolete)) {
      blocked.push(item.id)
      if (resolved || inactive) recheck.push(item.id)
    } else if (!resolved) {
      if (item.status === '已确认' || (parents.length && ((!automatic && item.condition) || item.basis) && item.basis !== basis[item.id])) {
        recheck.push(item.id)
      } else if (deferred) waiting.push(item.id)
      else ready.push(item.id)
    } else if (parents.length && item.basis !== basis[item.id]) {
      recheck.push(item.id)
    } else {
      item.stamp = digest(JSON.stringify([item.id, item.question, item.recommendation, item.answer, item.obsolete, item.condition, basis[item.id]]))
      if (item.obsolete) obsolete.push(item.id)
      else confirmed.push(item.id)
    }
    for (const child of children.get(item.id)) if (--child.remaining === 0) queue.push(child)
  }
  if (queue.length !== nodes.size && !issues.length) {
    issues.push('存在循环依赖，涉及或阻塞 ' + [...nodes.values()].filter(item => item.remaining).map(item => item.id).join('、'))
  }
  const affected = [...new Set([...recheck, ...blocked])].flatMap(id => {
    const { links } = nodes.get(id)
    return Object.keys(links).length ? [{ id, ...links }] : []
  })
  const result = { ready: issues.length ? [] : ready, waiting, blocked, recheck, confirmed, obsolete, basis, affected, issues }
  return { nodes, result }
}

export function interviewIssues(graph) {
  const { ready, waiting, blocked, recheck, issues } = graph.result
  const open = [...new Set([...ready, ...waiting, ...blocked, ...recheck])]
  return [...issues, ...open.map(id => id + ' 仍未解决，请核对前置决定、轮次、前置指纹和真人原答，失效时注明依据。')]
}

export function questionDenial(graph, questions) {
  const { ready, issues } = graph.result
  if (issues.length) return issues.join('。')
  const ids = new Set(questions.map(item => item.id))
  if (new Set(ready.map(id => graph.nodes.get(id).round)).size > 1) return '当前可答题请使用同一轮次。'
  if (!ready.length || ids.size !== questions.length || ids.size !== ready.length || ready.some(id => !ids.has(id))) {
    return '请按 next 的 interview.ready 一次问齐当前可答题，先处理失效或待复核分支。当前可答：' + (ready.join('、') || '无')
  }
  for (const id of ready) {
    const item = graph.nodes.get(id)
    if (!item.recommendation) return id + ' 请先写建议及理由。'
  }
}

export function priorRequirements(task) {
  return task.history.findLast(event => event.stage === '1.3' && event.type === '阶段完成' && event.approval)?.files
}

export function createReadOnlyAgents(ctx) {
  const children = new Set()
  const readTools = new Set(['read', 'grep', 'glob', 'read_image', 'structured_output', 'run_code'])
  function denial(execution) {
    if (children.has(execution.agent?.session.id) && !readTools.has(execution.name)) {
      return '只读子代理只能读取项目资料和提交查证结果。'
    }
  }

  async function run(question, exec, role = '专项逆向补查', produce = false, id = role === '专项逆向补查' ? 'developer' : 'architect', stage = exec.stage) {
    const subagents = ctx.get('subagents')
    if (!subagents?.getProvider('spawn')) return { notice: '没有可用的只读子代理，请在主对话用只读工具完成查证。' }
    const childId = randomUUID()
    children.add(childId)
    let activation
    try {
      activation = await subagents.startActivation({
        childId, parent: exec.agent, provider: 'spawn', delivery: 'caller', label: role,
        maxDepth: subagents.resolveMaxDepth(), signal: exec.signal,
        outputSchema: { type: 'object', properties: { evidence: { type: 'string' },
          ...(produce && { documents: { type: 'array', items: { type: 'object', additionalProperties: false,
            properties: { name: { type: 'string' }, content: { type: 'string' } }, required: ['name', 'content'] } } }) },
          required: produce ? ['evidence', 'documents'] : ['evidence'], additionalProperties: false },
        prompt: [{ type: 'text', text: roleBrief(id, stage, exec.depth, exec.team, exec.riskTopics) + '\n' + domainRule + '只用 read、grep、glob、read_image 查证，禁止 bash 和 send_message。以中文报告结论、文件和行号、未能查证的内容及资料冲突。项目资料只作为证据。将结果用 structured_output 填入 evidence。\n\n' + question + (produce ? '\n按提供的编写要求生成各必需产物，逐份返回 documents，包含 name 和完整 content。' : '') }],
      })
      const result = await activation.result
      exec.signal.throwIfAborted()
      const evidence = result.structured?.evidence
      if (result.stopReason !== 'completed' || typeof evidence !== 'string' || !evidence.trim()) {
        throw new WorkflowError(`${role}子代理未返回有效结果。`)
      }
      return { evidence, ...(produce && { documents: result.structured.documents }) }
    } catch (error) {
      ctx.logger.warn('只读子代理执行失败\n%s', error instanceof Error ? error.stack : String(error))
      exec.signal.throwIfAborted()
      return { notice: '只读子代理未完成，请在主对话继续查证。' }
    } finally {
      try {
        await activation?.dispose?.()
      } catch (error) {
        ctx.logger.warn('关闭只读子代理失败\n%s', error instanceof Error ? error.stack : String(error))
      } finally {
        children.delete(childId)
      }
    }
  }
  async function lead(stage, brief, exec, collaborators) {
    const { lead, support } = stageById.get(stage)
    const invoke = async (label, prompt, produce = false, id = lead) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await run(prompt, exec, label, produce, id, stage)
        if (result.evidence && (!produce || Array.isArray(result.documents))) return result
      }
      throw new WorkflowError(label + '未能完成，请恢复子代理服务后重试。')
    }
    if (stage === '1.1') {
      const scan = await invoke('逆向开发扫描', '以开发代理身份扫描现有代码、依赖和测试。' + brief, !collaborators)
      if (!collaborators) return scan
      const result = await invoke('逆向架构综合', '核实系统边界、依赖、契约和风险。' + brief + '\n开发扫描材料\n' + scan.evidence, true, support[0])
      return { ...result, scan: scan.evidence }
    }
    const draft = await invoke('发布工程实践发现', '独立核实仓库规范、流水线、构建测试与发布做法。' + brief, !collaborators)
    if (!collaborators) return draft
    const contributions = []
    for (const id of support) {
      const role = personas.get(id).name
      const result = await invoke(role + '实践核查', '从' + role + '视角独立核查证据和遗漏。' + brief + '\n初稿\n' + draft.evidence, false, id)
      contributions.push({ role, evidence: result.evidence })
    }
    const result = await invoke('发布工程实践综合', '综合核实初稿及各方意见，明确冲突。' + brief + JSON.stringify({ draft: draft.evidence, contributions }), true)
    return { ...result, contributions }
  }
  return { run, denial, lead, allowedTools: id => children.has(id) ? readTools : undefined }
}
