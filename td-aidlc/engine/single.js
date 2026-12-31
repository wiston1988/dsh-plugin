import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { stages, stageIds } from './catalog.js'
import { WorkflowError } from './store.js'
import { newTask } from './task-queue.js'
import { stageOf } from './workflow.js'

const commands = new Map(stages.map(stage => ['/td-aidlc-' + stage.directory.split('/').at(-1), stage]))
export function stageCommand(text) {
  const [name] = text.split(/\s/u, 1)
  const stage = commands.get(name)
  if (stage) return { stage: stage.id, request: text.slice(name.length).trim() }
}

const needsPlan = id => ['2.6', '2.7', '3.1'].includes(id)
const fail = message => { throw new WorkflowError(message) }

// 没有主任务时只创建文档工作，不能凭空取得实施授权或编造风险评分。
function documentTask(stage, request, owner) {
  const plan = { independent: true, lightExecution: false, name: '独立阶段', route: 'feature', depth: 'standard',
    stages: [stage.id], mandatory: [stage.id], gates: { [stage.id]: true }, assessment: {}, high: [], total: null }
  return newTask({ title: stage.name + '-' + Array.from(request).slice(0, 36).join('').replace(/[\r\n]/g, ' '),
    request, route: plan.route, plan }, owner)
}

export function validateSingle(task) {
  const single = task.single
  if (task.plan.independent && (task.plan.independent !== true || task.plan.route !== task.route ||
      task.index !== (task.status === 'completed' ? 1 : 0) || task.plan.lightExecution ||
      task.plan.mandatory.length !== 1 || task.plan.mandatory[0] !== task.plan.stages[0] || task.route !== 'feature' || task.plan.stages.length !== 1 ||
      !stageIds.includes(task.plan.stages[0]) || needsPlan(task.plan.stages[0]) ||
      task.plan.gates[task.plan.stages[0]] !== true || task.queueId ||
      (task.status !== 'completed' && (!single || single.stage !== task.plan.stages[0])))) fail('独立文档阶段的授权范围无效。')
  if (!single) return
  const main = single.main
  if (!stageIds.includes(single.stage) || !single.id || task.status !== 'active' ||
      !task.history.some(e => e.type === '独立阶段开始' && e.stage === single.stage && e.run === single.id) ||
      (task.plan.independent ? main != null : !main || main.id !== task.id ||
        main.intentDirectory !== task.intentDirectory || main.index !== task.index ||
        main.route !== task.route || main.status !== 'active' || main.owner !== task.owner || main.single || JSON.stringify(main.plan) !== JSON.stringify(task.plan)) ||
      (needsPlan(single.stage) && (!main?.planDigest || main.planDigest !== task.planDigest))) fail('独立执行与主任务记录不一致。')
}

export async function startSingle({ task, state, session, stage, request, messageId, store, event,
  verifyPlan, verifyFiles, sourceVersion, archive, listFiles, checkEvidence }) {
  const definition = stages.find(s => s.id === stage)
  if (!definition || !request.trim() || !messageId) fail('请使用阶段命令并提供独立执行目标。')
  if (Object.values(state.tasks).some(t => t.history.some(e => e.singleMessage === messageId && e.session === session))) {
    fail('该独立阶段命令已经处理，请查询状态。')
  }
  if (task && (task.owner !== session || task.single || task.pending || task.unitWave || task.takeover ||
      task.reassessment || task.planBlock || task.recoveryChange || task.repairInProgress ||
      task.triage && task.triage.state !== 'ready-for-agent')) fail('主任务由其他对话占用，或有待审批、分流、写入、修复或独立执行尚未结束。')
  let source
  if (needsPlan(stage)) {
    if (!task?.planDigest || !task.sourceBaseline || !task.plan.stages.includes('2.5') || task.plan.stages.indexOf('2.5') >= task.index ||
        !task.history.some(e => e.type === '阶段完成' && e.stage === '2.5' && !e.skipped)) {
      fail('需要当前主任务有效的已批编码计划和源码基线。')
    }
    await verifyPlan(task)
    await verifyFiles([task.sourceBaseline])
    if (stage !== '2.6' && !task.artifacts['2.6']?.length) fail('先完成代码生成并提交实施证据。')
    if (stage === '3.1' && !task.acceptedVerification) fail('先完成测试结果验收。')
    source = await sourceVersion(task.implementation)
    if (stage !== '2.6' && task.implementationSource && task.implementationSource !== source) {
      fail('源码与已提交的实施证据不一致，请先核对代码生成阶段。')
    }
    if (stage === '3.1' && (task.acceptedVerification.source !== source || task.acceptedVerification.plan !== task.planDigest)) {
      fail('受检源码或计划已变更，请先重新验收测试结果。')
    }
  }
  if (task) {
    checkEvidence(task.plan)
    await verifyFiles(Object.entries(task.artifacts).filter(([id]) => id < stage).flatMap(([, files]) => files))
  }
  const current = task ?? documentTask(definition, request, session)
  // 保留主任务的原始授权和输入。历史、修订和提交去重表全程只追加。
  const { history, reports, ...snapshot } = current
  current.single = { id: randomUUID(), stage, source, main: task ? structuredClone(snapshot) : null }
  current.request = request
  current.triage = { ...current.triage, state: 'ready-for-agent', mode: 'full', summary: request }
  const selected = stageOf(current)
  const folder = join('aidlc', 'intents', current.intentDirectory, selected.directory)
  const paths = task ? await listFiles(folder, selected) : []
  const files = paths.map(path => ({ path, sha256: current.artifacts[stage]?.find(f => f.path === path)?.sha256 }))
  const copies = files.length ? await archive({ ...current, artifacts: { [stage]: files } }, [stage]) : []
  if (copies.some(row => row.missing)) fail('原产物在归档时丢失，已停止独立执行。')
  current.single.archive = copies
  current.artifacts = Object.fromEntries(Object.entries(current.artifacts).filter(([id]) => id < stage))
  if (current.stageLeads) delete current.stageLeads[stage]
  if (current.reverseReports) delete current.reverseReports[stage]
  if (stage === '1.3') {
    delete current.domainBindings
    delete current.testDecisions
  }
  if (stage === '2.6') {
    for (const field of ['codingDone','codingFeedback','cycles','fixEvidence','diagnosis','implementationSource']) delete current[field]
    for (const unit of current.units ?? []) {
      delete unit.completion
      delete unit.verification
      delete unit.skipped
    }
  }
  if (stage === '2.6' || stage === '2.7') delete current.verification
  event(current, '独立阶段开始', session, { stage, singleMessage: messageId, run: current.single.id, summary: request, archive: copies })
  store.commit(state, current)
  return { kind: 'single_started', taskId: current.id, stage, run: current.single.id, archive: copies,
    nextCall: { action: 'next' } }
}

export function finishSingle(task, session, details, event, cancelled = false) {
  const { main, stage, id, archive, source } = task.single
  event(task, cancelled ? '独立阶段终止' : '独立阶段完成', session, { stage, run: id, ...details })
  const result = { run: id, stage, archive, files: details.files ?? [], cancelled, revision: task.revision }
  if (main) {
    const { revision, history, reports, owner } = task
    for (const field of Object.keys(task)) delete task[field]
    Object.assign(task, main, { owner, revision, history, reports, status: 'paused', resumeCheck: { stage, run: id, source } })
  } else {
    delete task.single
    delete task.pending
    task.index = 1
    task.status = 'completed'
  }
  task.lastSingle = result
}
