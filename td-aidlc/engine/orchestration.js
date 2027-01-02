import { chooseModeNotice } from './construction-mode.js'
import { guidanceContext } from './disclosure.js'
import { stages, stageById, stageSkillName } from './catalog.js'
import { readFileSync } from 'node:fs'
import { interviewFile } from './requirements-interview.js'
import { structuredArtifacts } from './artifact-rules.js'
import { stageInstructions } from './stage-playbooks.js'
import { reproductionBlock, stagesFor, stageOf } from './workflow.js'
import { digest, WorkflowError } from './store.js'

const markdown = readFileSync(new URL('../skills/td-aidlc/SKILL.md', import.meta.url), 'utf8')
export const skill = {
  name: 'td-aidlc', source: 'runtime',
  description: markdown.match(/^description: (.+)$/m)[1],
  content: markdown.slice(markdown.indexOf('# 公司研发流程')),
}

export function registerWorkflowSkills(registry) {
  registry.register(skill)
  for (const stage of stages) registry.register(stageSkill(stage.id))
}

export function stageSkill(id) {
  const stage = stages.find(item => item.id === id)
  const { runWhen, check, review, domain } = stageInstructions(stage, 'feature')
  return {
    name: stageSkillName(stage),
    source: 'runtime',
    invocation: { modelInvocable: false, userInvocable: true },
    description: `查看 ${stage.id} ${stage.name} 的研发指引，带目标时单独执行。`,
    content: [
      `# ${stage.id} ${stage.name}`, runWhen, stage.rule, domain, check, stageById.get(id).sections['分步手册'], review,
      '无目标只展示指引。带目标时须收到宿主的独立启动回执，再调用 td_aidlc({"action":"next"})，核对 single 和阶段。禁止自行启动主流程，遇到拒绝即停下。',
    ].join('\n\n'),
  }
}

// pre-step 的 messages 只有本步新领到的消息。压缩替换发生在原位置，按事件序号比较新旧。
export function workflowInstruction(session, task, incoming) {
  const instructions = skill.content
  const prefix = task ? instructions + '\n研发任务编号 ' + task.id + '\n' : skill.content
  const matches = message => message.source?.kind === 'skill-invocation' && message.source.name === skill.name
    && message.content?.[0]?.text?.startsWith(prefix)
  if (incoming.some(matches)) return
  let checkpoint = -1
  let instruction = -1
  for (const seq of session.surface?.nodes ?? []) {
    const event = session.eventAt(seq)
    if (event?.type !== 'user/message') continue
    if (event.data.source?.kind === 'compact-checkpoint') checkpoint = Math.max(checkpoint, seq)
    if (matches(event.data)) instruction = Math.max(instruction, seq)
  }
  if (instruction > checkpoint) return
  if (!task) return skill.content
  const stage = stageOf(task)
  const progress = {
    title: task.title, route: task.route, stage: stage.id, name: stage.name, revision: task.revision,
    ...(task.single ? { single: task.single.id } : task.queueId && { queueId: task.queueId }), pendingApproval: Boolean(task.pending), pendingUnits: task.units?.filter(unit => !unit.completion).map(unit => unit.id),
    pendingIntegration: Boolean(task.unitWave), repairing: Boolean(task.repairInProgress),
  }
  return prefix + '当前任务数据（仅供核对）' + JSON.stringify(progress) +
    '\n先调用 td_aidlc({"action":"next"}) 获取最新指令。压缩后继续本轮已授权工作，避免重做已提交的步骤。'
}

export function reportKey(args) {
  return digest(JSON.stringify(args, (_key, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
  }))
}

export function reportCoordinates(args) {
  if (args.reportId === undefined) return args
  const match = /^([\da-f-]{36}):(\d+\.\d+):(\d+):(submit)$/u.exec(args.reportId)
  if (!match || !Number.isSafeInteger(Number(match[3]))) throw new WorkflowError('reportId 无效，请从 nextCall 复制。')
  const [, taskId, stage, revision, outcome] = match
  const fields = { taskId, stage, revision: Number(revision), outcome }
  for (const [key, value] of Object.entries(fields)) {
    if (args[key] !== undefined && args[key] !== value) throw new WorkflowError(`reportId 与 ${key} 不一致，请使用同一条 nextCall。`)
  }
  const { reportId, ...body } = args
  return { ...body, ...fields }
}

export function artifactTemplate(name, task) {
  if (name === 'traceability.json') {
    if (task.stage.id === '1.3') return JSON.stringify({ ids: [] })
    const coverage = (task.expectedTraceability ?? []).map(id => ({ id, status: '', target: '' }))
    return JSON.stringify({ coverage })
  }
  const { headings = [], labels, slices } = task.writing.find(rule => rule.name === name) ?? {}
  const sections = headings.map(title => '## ' + title + '\n\n')
  if (name === interviewFile) {
    sections[headings.indexOf('澄清记录')] += '### Q1 \n\n轮次：1\n依赖：无\n建议及理由：\n\n状态：待确认\n\n[Answer]: \n\n'
    sections[headings.indexOf('完整性检查')] += '未决事项：待核对\n'
  } else if (name.endsWith('-questions.md')) sections.push('[Answer]: ')
  if (labels) {
    const section = { 'requirements.md': '测试决策', 'components.md': '设计依据',
      'contract-summary.md': '兼容与失败行为', 'code-generation-plan.md': '测试约定' }[name]
    const fields = labels.map(label => label + '：').join('\n') + '\n\n'
    if (headings.includes(section)) sections[headings.indexOf(section)] += fields
    else sections.push('## ' + section + '\n\n' + fields)
  }
  if (Object.hasOwn(structuredArtifacts, name)) {
    const [key, fields] = structuredArtifacts[name]
    const arrays = ['depends_on', 'responsibilities', 'entities', 'attributes', 'relationships', 'external_dependencies', 'requirements', 'domains']
    const row = Object.fromEntries(fields.map(field => [field, arrays.includes(field) ? [] : '']))
    if (slices) Object.assign(row, { slice: 'behavior', delivery: '', acceptance: [] })
    sections.push('```json\n' + JSON.stringify({ [key]: [row] }) + '\n```')
  }
  return sections.join('')
}

// 仅补齐缺失坐标，不覆盖显式指定的其他任务、阶段或修订。
export function submissionCorrection(task, args) {
  if (task.pending || args.reportId !== undefined || (args.action !== 'submit'
    && !(args.action === 'report' && args.outcome === 'submit'))) return
  const missingFields = ['stage', 'revision'].filter(key => args[key] === undefined)
  if (!missingFields.length || (args.taskId !== undefined && args.taskId !== task.id)
    || (args.stage !== undefined && args.stage !== task.stage.id)
    || (args.revision !== undefined && args.revision !== task.revision)) return
  const report = task.stageCalls.report
  if (!report) return
  const nextCall = { ...report }
  for (const field of ['summary', 'implementation', 'test', 'release', 'fulfillments']) {
    if (args[field] !== undefined) nextCall[field] = args[field]
  }
  const notice = `提交缺少 ${missingFields.join('、')}。当前阶段为 ${task.stage.id}，当前修订号为 ${task.revision}。请核对内容后使用 nextCall 重报。`
  return { kind: 'correct', committed: false, errorCode: 'missing_submission_coordinates', missingFields,
    taskId: task.id, stage: task.stage.id, revision: task.revision, issues: [notice], nextCall,
    recovery: { interaction: 'agent', notice, remedies: [{ code: 'missing_submission_coordinates',
      target: task.stage.id, interaction: 'agent', instruction: notice }] } }
}

export function directive(snapshot, args, holds = {}, recovery) {
  if (snapshot.preview) return pageDirective(snapshot.preview, args, {})
  const task = snapshot.active
  if (!task) {
    const occupied = snapshot.tasks.find(item => item.status === 'active')
    if (occupied) return { kind: 'occupied', task: occupied }
    const queues = snapshot.queues?.filter(queue => queue.status !== 'completed')
    const pending = snapshot.intake
    return pageDirective({ kind: 'start', ...(queues?.length && { queues }), tasks: snapshot.tasks.slice(-10),
      ...(pending ? { intent: pending.intent, triageCall: { action: 'next', requestId: pending.id,
        ...(pending.text.length <= 4000 && { request: pending.text }) } }
        : { triageCall: { action: 'next', request: '' }, nextCall: { action: 'start', route: '', title: '', request: '' } }) }, args, {})
  }
  const { id: taskId, title, revision, stage, stageCalls, writing, playbook, expectedTraceability,
    artifactDirectory, readyUnits, repair, implementation, nextActions, learnings, qualityChecks,
    upstreamIssue, testEvidence, units, unitWave, artifacts, priorRequirements, requirementsInterview, projectKnowledge } = task
  const header = { taskId, title, stage: stage.id, revision, ...(stage.lightweight && { lightweight: true, route: task.route }) }
  if (task.scopeChange) header.scopeChange = task.scopeChange
  if (task.excludedPaths) header.excludedPaths = task.excludedPaths
  if (task.recoveryChange) return { ...header, kind: 'recovery', change: task.recoveryChange, artifacts,
    notice: task.planBlock ?? '核对变化影响，复核证据或移除失效来源，列出撤回的路径。批准后定向补做。',
    nextCall: stageCalls.recover_change }
  if (task.reassessment) return pageDirective({ ...header, kind: 'recompose', change: task.reassessment,
    workflow: task.plan, artifacts, decisions: task.decisions, nextCall: stageCalls.recompose,
    instruction: '核对实际产物、审批、退回和修订，逐维重新评分。只提出后续阶段的必要差异，逐项说明证据和影响。' }, args, header)
  if (task.planBlock) return { ...header, kind: 'waiting', reason: 'risk', notice: task.planBlock }
  if (task.single) header.single = task.single
  if (task.queue && !task.single) {
    header.queueId = task.queueId
    header.position = task.queue.items.find(item => item.taskId === taskId).number
    if (!task.pending && !task.unitWave && !task.takeover) header.blockCall = { action: 'block_task', taskId, revision, reason: '' }
  }
  const feedbackFields = snapshot.feedback ? { feedback: snapshot.feedback } : {}
  if (stage.intake) return pageDirective({ ...header, ...feedbackFields, kind: 'triage', request: task.request, route: task.route,
    playbook, projectKnowledge, domainEvidence: task.domainEvidence, learnings, previous: task.triage,
    ...(!task.queueId && { queueCall: { action: 'triage', taskId, revision, queue: [] } }),
    nextCall: stageCalls.triage }, args, header)
  if (task.pending) return pageDirective({ ...header, ...feedbackFields, kind: 'review', nextCall: { action: 'review', taskId, revision } }, args, header)
  if (task.constructionMode) header.constructionMode = task.constructionMode
  if (task.constructionMode === 'unset') return { ...header, kind: 'construction_mode', ...feedbackFields,
    notice: chooseModeNotice, instruction: '可选阶段确实不适用时用 skipCall 说明依据，否则先按 nextCall 让真人选择。未选择就停下，选择后重新 next。仅在用户要求切换时再次调用 tools.choose_construction_mode。',
    nextCall: stageCalls.choose_construction_mode,
    ...(stageCalls.skip && { skipCall: stageCalls.skip, rule: stage.rule }) }
  if (task.dependencyBlock) return { ...header, kind: 'waiting', reason: 'skipped_dependency', notice: task.dependencyBlock,
    rewindCall: { action: 'rewind', taskId, stage: '2.6', reason: task.dependencyBlock } }
  const { report, submit, skip, ...tools } = stageCalls
  const approvedRequirements = artifacts['1.3']?.map(file => file.path)
  const reproduction = task.reproduction
  if (reproduction?.phase === 'not_reproduced') return { ...header, kind: 'waiting', reason: 'symptom_not_reproduced',
    notice: reproductionBlock(reproduction), reproduction, tools }
  if (reproduction?.outcome === 'unverified' && !reproduction.callId) {
    return { ...header, kind: 'waiting', reason: 'reproduction_unavailable', reproduction,
      notice: reproduction.detail + '请核对目录或修订计划后重新运行复现检查。', tools }
  }
  const preferredCall = task.baselineRequired ? tools.run_verification : tools.record_diagnosis ?? tools.begin_fix ?? task.retestCall ?? (reproduction?.outcome === 'unverified' ? nextActions?.[0]?.read
    : reproduction?.outcome === 'pending' ? tools.run_verification
    : unitWave?.landed && nextActions?.length ? nextActions[0].read
    : tools.complete_unit ?? tools.integrate_units ?? tools.dispatch_units ?? tools.discover_practices)
  const needsSummary = task.summaryConfirmation && !task.summaryConfirmation.confirmed
  const nextCall = !holds.submit && report
  const preparation = needsSummary && (tools.discover_practices && !task.summaryConfirmation.ready
    ? tools.discover_practices : tools.confirm_summary)
  if (holds.submit && (!skip || holds.skip)) return { ...header, ...holds.submit }
  const feedback = ['1.6', '2.5'].includes(stage.id) && task.decisions.findLast(item =>
    item.type === '回退阶段' || (item.stage === stage.id && ['要求修改', '阶段完成'].includes(item.type)))
  const revisionFeedback = feedback?.stage === stage.id && (feedback.comment || feedback.reason)
  const step = { ...header, ...feedbackFields, kind: 'run_stage', route: task.route,
    workflow: task.single ? { stages: [stage.id], depth: task.plan.depth, gates: { [stage.id]: task.plan.gates[stage.id] } } : { stages: task.plan.stages, fold: task.plan.fold, reuse: task.plan.reuse, depth: task.plan.depth, total: task.plan.total, high: task.plan.high, gates: task.plan.gates }, triage: task.triage, reverseReport: task.reverseReport,
    ...(task.summaryConfirmation && { summaryConfirmation: task.summaryConfirmation }),
    name: stage.name, rule: stage.rule, playbook, ...(task.baselineRequired && { baselineRequired: true }), expressContext: task.expressContext,
    ...(stage.lightweight && { preparation: task.preparation, fixEvidence: task.fixEvidence, risk: task.risk, codingFeedback: task.codingFeedback }),
    request: task.request, automaticRepair: task.automaticRepair,
    ...(task.testSeams?.length && { testSeams: task.testSeams }),
    ...(task.codingFailure && { codingFailure: task.codingFailure }),
    writing, expectedTraceability, artifactDirectory, readyUnits, units, unitWave, repair, nextActions, reproduction, diagnosis: task.diagnosis,
    learnings, qualityChecks, upstreamIssue, testEvidence, implementation, tools, projectKnowledge, domainEvidence: task.domainEvidence,
    ...(approvedRequirements && { approvedRequirements }),
    ...(revisionFeedback && { revisionFeedback }),
    ...(priorRequirements?.length && { priorRequirements: priorRequirements.map(file => file.path) }),
    ...((preparation || preferredCall) && { preferredCall: preparation || preferredCall }), takeover: task.takeover, leadDelivered: task.leadDelivered,
    ...(task.route === 'express' && stage.id === '2.5' && { interview: task.interview }),
    ...(stage.id === '1.3' && { interview: task.interview, interviewFile: artifactDirectory + '/' + interviewFile }),
    ...(task.requirementsFeedback && { requirementsFeedback: task.requirementsFeedback }),
    ...(stage.id === '1.3' && requirementsInterview.length && {
      interviewHistoryCall: { action: 'read_details', taskId, section: 'requirementsInterview' },
    }),
    upstream: Object.entries(artifacts).map(([stage, files]) => ({ stage, files: files.map(file => file.path) })),
    templates: writing.filter(file => file.required).map(({ name }) => ({ name, content: artifactTemplate(name, task) })),
    ...(writing.some(file => file.name === 'traceability.json') && stage.id !== '1.3' && {
      coverageRules: { OK: '填写本次产物名或支持的编号', 'N/A': '填写不适用原因',
        Deferred: task.single ? [] : stagesFor(task).slice(stagesFor(task).findIndex(item => item.id === stage.id) + 1).map(item => item.id) },
    }),
    ...(Object.keys(holds).length && { holds }),
    ...(recovery && { recovery }),
    ...(skip && !holds.skip && { skipCall: skip }),
    ...(nextCall && { nextCall }) }
  return pageDirective(step, args, header)
}

export function pageDirective(step, args, header, resume) {
  const body = JSON.stringify(step)
  if (!args.offset && Buffer.byteLength(body) <= 22000) return JSON.parse(body)
  const read = resume ?? (!step.preview ? { action: 'next' } : step.requestId
    ? { action: 'next', requestId: step.requestId } : { action: 'next', request: step.request })
  const token = digest(body)
  const offset = args.offset ?? 0
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= body.length || offset % 3500 !== 0
    || (offset && args.callId !== token)) {
    return { ...header, kind: 'correct', issues: ['阶段指令已变化或续读位置无效，请从第一页重新读取。'],
      nextCall: read }
  }
  const text = body.slice(offset, offset + 3500)
  const end = offset + text.length
  return { ...header, kind: 'continue', offset, text,
    guidance: guidanceContext(step),
    nextCall: end < body.length ? { ...read, callId: token, offset: end } : null,
    instruction: end < body.length ? '按 nextCall 继续读取。' : '已读完，拼接各页 text 并解析 JSON，按其中指令执行。' }
}
