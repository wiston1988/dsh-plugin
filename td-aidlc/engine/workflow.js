import { canChooseMode, constructionMode } from './construction-mode.js'
import { obligationsFor } from './stage-inputs.js'
import { expressInterview } from './express-decisions.js'
import { isLightweight, directCoding, lightweightStages, lightweightPlaybook, needsFixEvidence } from './lightweight.js'
import { needsTriage, reverseFile, reverseStages, triageTemplate, triageRule } from './triage.js'
import { diagnosisPhase, diagnosisTemplate, measurementTemplate, reproductionIds } from './bug-diagnosis.js'
import { stageInstructions } from './stage-playbooks.js'
import { writingFor } from './artifact-rules.js'
import { acceptanceFor, requiresTdd, testSeams } from './testing.js'
import { readyUnits, skippedDependency } from './unit-execution.js'
import { stageMemoryPath } from './learnings.js'
import { releaseFields } from './release-plan.js'
import { interviewHistory, priorRequirements, requirementFeedback } from './requirements-interview.js'

import { summaryFile } from './summary-confirmation.js'
import { stages, scopes } from './catalog.js'

const stagesById = new Map(stages.map(stage => [stage.id, stage]))
export const reverseStage = stagesById.get('1.1')
// 阶段、适用范围和展示名称同源。提供给模型的成本随阶段增删同步变化。
const profiles = Object.fromEntries(Object.entries(scopes).map(([route, { label, description, hints, excludes, lightweight, stages: ids }]) =>
  [route, { label, description, hints, excludes, stages: lightweight
    ? [lightweightStages[0], ...ids.map(id => lightweightStages.find(s => s.id === id) ?? stagesById.get(id))]
    : ids.map(id => stagesById.get(id)) }]))
export const routes = Object.fromEntries(Object.entries(profiles).map(([route, profile]) => [route, profile.stages]))
export const routeLabels = Object.fromEntries(Object.entries(profiles).map(([route, profile]) => [route, profile.label]))

export function routeChoices() {
  return Object.entries(profiles).map(([route, { stages, ...profile }]) => ({
    route, ...profile, stageCount: stages.filter(s => s.name !== '需求分流').length, optionalCount: stages.filter(stage => stage.optional).length,
    gates: stages.filter(stage => stage.gate).map(stage => stage.gate), units: stages.some(stage => stage.id === '1.6'),
  }))
}

// 升级前的阶段编号和完整路线重叠，历史名称必须沿用当时的路线。
export function historyStageName(task, index, stage) {
  const route = task.routeUpgrade && index <= task.routeUpgrade.historyIndex ? 'express' : task.route
  return routes[route].find(step => step.id === stage)?.name ?? stagesById.get(stage)?.name
}

export function canUpgradeRoute(task) {
  return !task.single && task.route === 'express' && isLightweight(task) && !task.planBlock && !task.recoveryChange && !task.reassessment && task.status === 'active' && task.triage?.state === 'ready-for-agent'
    && !task.pending && !task.unitWave && !task.takeover
}

export function stagesFor(task) {
  return task.plan.stages.map(id => {
    const full = stagesById.get(id)
    const light = isLightweight(task) && lightweightStages.find(s => s.id === id && id !== '1.1')
    const gate = !light || task.plan.gates[id] || id === '2.7' && task.pending ? full.gate : undefined
    const pinned = task.plan.named || task.plan.userAdded?.includes(id) || task.plan.fold?.some(row => row.into === id) ||
      task.plan.assessment.applicability?.some(row => row.stage === id && row.applies)
    const optional = full.optional && !pinned && task.route !== 'refactor' && !task.backfill?.includes(id) &&
      !task.plan.mandatory.includes(id) && !(id === '2.2' && task.plan.stages.includes('2.3'))
    return { ...(light || full), gate, depth: task.plan.depth, hasRequirements: task.plan.stages.includes('1.3'), optional }
  })
}

function singleStage(task) {
  const stage = stagesById.get(task.single.stage)
  return { ...stage, depth: task.plan.depth, optional: false, hasRequirements: Boolean(task.artifacts['1.3']) }
}

export function singleAllowed(task, action) {
  if (!task.single) return true
  return !['intake','start','skip','signal_change','recover_change','recompose','save_scope','upgrade_route','rewind',
    'block_task','amend_plan','recover_verification','triage','pause'].includes(action)
}

export function stageOf(task) {
  if (task.single) {
    const selected = stagesFor(task).find(s => s.id === task.single.stage) ?? singleStage(task)
    return { ...selected, optional: false }
  }
  const stage = stagesFor(task)[task.index]
  if (needsTriage(task)) return { ...lightweightStages[0], lightweight: isLightweight(task), name: '需求分流', rule: triageRule, files: [], optional: false, intake: true }
  if (stage?.id === '1.1' && task.triage?.mode === 'focused') {
    return { ...stage, name: '专项逆向分析', files: [reverseFile] }
  }
  if (stage && task.reverseReports?.[stage.id]) return { ...stage, files: [...stage.files, reverseFile] }
  return stage
}

export const isVerificationStage = stageId => stageId === '2.6' || stageId === '2.7'

export function editableDirectory(task, stage) {
  if (stage?.lightweight || stage?.intake || task.status !== 'active' || !task.intentDirectory || !stage || stage.id === '3.1' || task.pending) return undefined
  return `aidlc/intents/${task.intentDirectory}/${stage.directory}`
}

export function canDispatchUnits(task) {
  if (directCoding(task) || task.unitWave || !task.implementation) return false
  return task.units?.length ? readyUnits(task).length > 0 : !task.codingDone
}

export function allowsWriteCommandPath(task, stageId, path) {
  if (stageId === '2.7' && !task.implementation.testRepairPaths.includes(path)) return false
  const owners = task.implementation.unitPaths.filter(unit => unit.paths.includes(path))
  return !owners.length || owners.some(unit => !task.units?.find(item => item.id === unit.id)?.completion)
}

// 只在首次修复前取基线。定向回退已有失败证据，接管和批次重试沿用首次派发的依据。
export function reproductionFor(task, source) {
  if (task.fixEvidence || task.route !== 'bugfix' || stageOf(task)?.id !== '2.6' || !task.implementation ||
    task.repairInProgress || task.unitWave || task.codingDone || task.codingFeedback) return
  const runs = []
  for (const checkId of reproductionIds(task.implementation)) {
    const run = task.verification?.[checkId]
    const pending = { checkId, outcome: 'pending' }
    if (!run || run.plan !== task.planDigest) return pending
    if (!run.callId || !['passed', 'failed'].includes(run.outcome)) {
      return { checkId, outcome: 'unverified', callId: run.callId ?? null,
        cause: run.cause ?? 'unknown', detail: run.detail ?? '请核对验证命令和执行目录。' }
    }
    if (source !== undefined && run.source !== source) return pending
    const evidence = { checkId, outcome: run.outcome, callId: run.callId, source: run.source }
    if (!task.implementation.diagnosis) return evidence
    if (run.outcome === 'passed') return { ...evidence, phase: 'not_reproduced' }
    runs.push(run)
  }
  if (!runs.length) return
  const last = runs.at(-1)
  return { checkId: last.id, outcome: last.outcome, callId: last.callId, source: last.source,
    phase: diagnosisPhase(task, runs), checks: runs.map(({ id, callId }) => ({ id, callId })) }
}

export function reproductionBlock(reproduction) {
  if (!reproduction) return
  if (reproduction.phase === 'not_reproduced') return '检查 ' + reproduction.checkId +
    ' 未复现目标症状。请收窄断言、修订检查或补充脱敏现场记录后重试。'
  if (reproduction.phase && reproduction.phase !== 'ready') return '请先按 next 完成诊断，核对具体症状、预测和根因证据。'
  if (['pending', 'unverified'].includes(reproduction.outcome)) {
    return '请先完成修复前复现检查 ' + reproduction.checkId + '，用 next 核对当前源码的验证或恢复步骤。'
  }
}

function stageCallsFor(task, stage, reproduction, dependencyBlock, mode) {
  const ref = { taskId: task.id, revision: task.revision }
  if (task.recoveryChange) return { recover_change: { action: 'recover_change', ...ref, ...task.recoveryChange,
    reuse: task.plan.assessment.reuse ?? [], excludedPaths: task.excludedPaths ?? [] } }
  if (task.pending) return { review: { action: 'review' } }
  const revision = task.revision
  if (stage.intake) return { triage: { action: 'triage', taskId: task.id, revision, triage: triageTemplate(task.route) } }
  const calls = {
    ...(canChooseMode(task, stage) && { choose_construction_mode: { action: 'choose_construction_mode', ...ref, stage: stage.id } }),
    ...(summaryFile(task, stage) && { confirm_summary: { action: 'confirm_summary', ...ref, stage: stage.id, points: [] } }),
    signal_change: { action: 'signal_change', taskId: task.id, revision, change: '', reason: '' },
    ...(task.reassessment && { recompose: { action: 'recompose', ...ref, reason: task.reassessment.reason,
      assessment: { ...task.plan.assessment, add: [], skip: [] } } }),
    ...(!task.plan.fold && !task.plan.reuse && { save_scope: { action: 'save_scope', taskId: task.id, revision, scopeName: '' } }),
  }
  if (canUpgradeRoute(task)) calls.upgrade_route = { action: 'upgrade_route', taskId: task.id, revision, reason: '', assessment: { ...task.plan.assessment, depth: 'standard', scope: 'feature', skip: [], add: [] } }
  if (isVerificationStage(stage.id) && task.implementation?.checks.some(check => check.command)) {
    calls.run_verification = { action: 'run_verification', revision }
  }
  if (stage.id === '2.6' && task.route === 'refactor' && !task.refactorBaseline) return calls
  if (stage.id === '2.6' && task.takeover) return { ...calls,
    complete_unit: { action: 'complete_unit', revision, unitId: task.takeover.id, summary: '' } }
  if (stage.id === '2.6' && task.unitWave) {
    return {
      ...calls,
      integrate_units: { action: 'integrate_units', revision },
      discard_unit_wave: { action: 'discard_unit_wave', revision, reason: '' },
    }
  }
  if (isVerificationStage(stage.id) && task.implementation) {
    calls.amend_plan = { action: 'amend_plan', revision, reason: '', amendment: {} }
    const writers = (task.implementation.writeCommands ?? []).filter(command =>
      command.paths.every(path => allowsWriteCommandPath(task, stage.id, path)))
    if (writers.length) {
      calls.run_write_command = { action: 'run_write_command', revision, writeCommandId: writers.length === 1 ? writers[0].id : '' }
    }
  }
  if (reproductionBlock(reproduction)) {
    calls.run_verification.checkId = reproduction.checkId
    if (['hypotheses', 'observations'].includes(reproduction.phase)) {
      calls.record_diagnosis = { action: 'record_diagnosis', revision, diagnosis: diagnosisTemplate(task, reproduction.phase) }
    }
    return calls
  }
  if (stage.id === '2.6' && needsFixEvidence(task)) {
    calls.begin_fix = { action: 'begin_fix', taskId: task.id, revision, reason: '' }
    return calls
  }
  if (dependencyBlock) return calls
  if (stage.id === '2.6' && canDispatchUnits(task)) {
    return { ...calls, dispatch_unit: { action: 'dispatch_unit', revision }, dispatch_units: { action: 'dispatch_units', revision } }
  }
  if (stage.id === '1.1' || reverseStages.has(stage.id)) {
    calls.check_codekb = { action: 'check_codekb', taskId: task.id, revision, scan: { reposPath: '', paths: [] } }
    if (!stage.lightweight) calls.analyze_reverse = { action: 'analyze_reverse', taskId: task.id, revision,
      scan: (stage.id === '1.1' && task.scanScope) || { reposPath: '', paths: [] },
      collaborators: scopes[task.route].collaborators && stage.id === '1.1' && task.triage?.mode !== 'focused',
      ...(stage.id !== '1.1' && { fact: '' }) }
  }
  if (stage.id === '1.2' && !task.stageLeads?.['1.2']) calls.discover_practices = { action: 'discover_practices', revision, collaborators: scopes[task.route].collaborators }
  if (stage.id === '1.5') calls.explore_interfaces = { action: 'explore_interfaces', taskId: task.id, revision, fact: '' }
  const stageRevision = { stage: stage.id, revision: task.revision }
  if (stage.id === '1.3') {
    const interview = { taskId: task.id, revision: task.revision }
    calls.retain_requirement_doc = { ...interview, action: 'retain_requirement_doc', key: '', decisionId: '', reason: '' }
  } else if (task.artifacts['1.3'] && task.index > stagesFor(task).findIndex(step => step.id === '1.3')) {
    calls.rewind_requirements = { taskId: task.id, action: 'rewind', stage: '1.3', reason: '' }
  }
  if (stage.optional) calls.skip = { action: 'report', outcome: 'skip', stage: stage.id, reason: '' }
  if (mode === 'unset') return calls
  const submit = { action: 'submit', taskId: task.id, ...stageRevision, summary: '' }
  const obligations = obligationsFor(task.plan, stage.id)
  if (obligations.length) submit.fulfillments = obligations
  if (stage.id === '2.7' && task.diagnosis) {
    submit.test = { diagnosis: { cleanup: '', regression: '', prevention: '', ...measurementTemplate(task.implementation.diagnosis) } }
  }
  if (stage.id === '3.1' || (stage.id === '2.7' && (stage.lightweight && !task.plan.stages.includes('3.1') || obligations.some(row => row.from === '3.1')))) {
    submit.release = Object.fromEntries(Object.keys(releaseFields).map(field => [field, []]))
  }
  if (stage.id === '2.5') {
    if (task.route === 'express') calls.record_decisions = { action: 'record_decisions', taskId: task.id, revision, decisions: [] }
    if (task.units?.length) calls.rewind_units = { taskId: task.id, action: 'rewind', stage: '1.6', reason: '' }
    const unitIds = (task.units ?? []).filter(unit => !unit.completion).map(unit => unit.id)
    submit.implementation = {
      scope: '', ...((!stage.hasRequirements || task.route === 'refactor') && { paths: [] }), ...(task.route === 'express' && { tdd: true }),
      checks: unitIds.length ? unitIds.map(unitId => ({ id: '', target: '', unitId, command: '',
        acceptance: task.units.find(unit => unit.id === unitId).acceptance }))
        : [{ id: '', target: '', ...(stage.hasRequirements && { acceptance: acceptanceFor(task) }) }],
      ...(task.repairInProgress && task.repairs?.at(-1)?.sourceRoots?.length
        ? { sourceRoots: task.repairs.at(-1).sourceRoots } : {}),

    }
  }
  if (submit.implementation && task.route !== 'refactor' && (task.route === 'express' || requiresTdd(task.request ?? '') || task.tddRequired)) {
    const plan = submit.implementation
    const seams = testSeams(task)
    const rows = plan.checks.flatMap(row => row.acceptance?.length
      ? row.acceptance.map(item => ({ ...row, target: item, acceptance: [item] })) : [row])
    plan.tdd = true
    plan.checks = rows.map((row, i) => ({ ...row, id: 'case' + (i + 1), kind: 'behavior',
      command: '', testPath: '', seam: seams.length === 1 ? seams[0] : '', expected: '', redSignal: '', mockSource: '' }))
    plan.checks.push({ id: 'types', target: '类型检查', kind: 'typecheck', command: '' },
      { id: 'suite', target: '全量回归', kind: 'suite', command: '' })
  }
  if (task.route === 'refactor' && submit.implementation) {
    for (const check of submit.implementation.checks) Object.assign(check, { testPath: '', command: '' })
  }
  calls.report = { ...submit, action: 'report', outcome: 'submit', reportId: [task.id, stage.id, revision, 'submit'].join(':') }
  calls.submit = submit
  return calls
}

export function verificationRecovery(task, run) {
  const category = run.cause === 'configuration' ? 'configuration'
    : ['environment', 'sandbox'].includes(run.cause) ? 'environment' : 'unknown'
  return {
    checkId: run.id, cause: run.cause ?? 'unknown',
    read: { action: 'read_verification_output', callId: run.callId },
    ...(!task.single && {
      recover: { action: 'recover_verification', revision: task.revision, checkId: run.id, callId: run.callId, reason: '',
        test: { failure: { category, diagnosis: '', callId: run.callId } } },
      amend: { action: 'amend_plan', revision: task.revision },
    }),
  }
}

export function taskView(task, source) {
  const reproduction = reproductionFor(task, source)
  const stage = stageOf(task)
  const mode = constructionMode(task, stage)
  const dependencyBlock = stage?.id === '2.6' && skippedDependency(task)
  const artifactDirectory = editableDirectory(task, stage)
  const failures = isVerificationStage(stage?.id) && !task.pending
    ? Object.values(task.verification ?? {}).filter(run => run.callId && run.outcome !== 'passed'
      && (!reproduction || (run.id === reproduction.checkId && reproduction.outcome === 'unverified'))).slice(-4) : []
  const failedItem = task.unitWave?.items?.find(item => item.failure && ['failed', 'interrupted'].includes(item.outcome))
  return {
    ...(failedItem && { codingFailure: { ...failedItem.failure, unit: failedItem.id, takeoverAllowed: false,
      ...(failedItem.failure.callId && { read: { action: 'read_verification_output', callId: failedItem.failure.callId } }),
      revise: { action: 'rewind', taskId: task.id, stage: '2.5', reason: failedItem.summary } } }),
    ...(isLightweight(task) && {
      ...(task.fixEvidence && { fixEvidence: task.fixEvidence }), ...(task.risk && { risk: task.risk }),
      ...(task.codingFeedback && { codingFeedback: task.codingFeedback }), ...(task.preparation && { preparation: task.preparation }) }),
    id: task.id, title: task.title, request: task.request, route: task.route, plan: task.plan,
    ...(mode && { constructionMode: mode }),
    ...(task.single && { single: { run: task.single.id, stage: task.single.stage, mainStage: task.single.main?.plan.stages[task.index],
      originalRequest: task.single.main?.request, archive: task.single.archive } }),
    ...(task.lastSingle && { lastSingle: task.lastSingle }),
    ...(task.recoveryChange && { recoveryChange: task.recoveryChange }),
    ...(task.scopeChange && { scopeChange: task.scopeChange }), ...(task.excludedPaths && { excludedPaths: task.excludedPaths }),
    ...(task.reassessment && { reassessment: task.reassessment }), ...(task.planBlock && { planBlock: task.planBlock }),
    baselineRequired: task.route === 'refactor' && stage?.id === '2.6' && !task.refactorBaseline,
    status: task.status, revision: task.revision,
    ...(task.queueId && { queueId: task.queueId }), ...(task.blockedReason && { blockedReason: task.blockedReason }),
    intentDirectory: task.intentDirectory,
    stage: task.status === 'completed' ? null : {
      ...stage, optional: Boolean(stage.optional), gate: stage.gate ?? null,
      note: !stage.optional && stage.id === '2.7' && task.route === 'feature'
        ? '适用时也可提交 integration-test-instructions.md。' : '',
    },
    ...(task.route === 'express' && stage?.id === '2.5' && { interview: expressInterview(task.expressDecisions) }),
    ...(task.triage && (stage?.lightweight || ['1.1', '1.2', '1.3'].includes(stage?.id)) && { triage: task.triage }),
    ...(task.reverseReports?.[stage?.id] && { reverseReport: task.reverseReports[stage.id] }),
    leadDelivered: Boolean(task.stageLeads?.[stage?.id]),
    playbook: task.status === 'completed' ? null : stage.lightweight && !stage.intake
      ? lightweightPlaybook(task, stage, stageInstructions(stage, task.route)) : stageInstructions(stage, task.route),
    ...(task.status === 'active' && stage ? {
      stageCalls: Object.fromEntries(Object.entries(stageCallsFor(task, stage, reproduction, dependencyBlock, mode))
        .filter(([action, call]) => singleAllowed(task, call.action ?? action))),
      ...(reproduction && { reproduction }),
      ...(task.diagnosis && (!reproduction || reproduction.checks) && { diagnosis: task.diagnosis }),
      readTools: ['grep', 'glob', 'read', 'readonly_bash'],
    } : {}),
    ...(artifactDirectory ? { artifactDirectory } : {}),
    ...(failures.length ? { nextActions: failures.map(run => verificationRecovery(task, run)) } : {}),
    units: task.units ?? [],
    ...(dependencyBlock && { dependencyBlock }),
    readyUnits: stage?.id === '2.6' ? readyUnits(task).map(unit => unit.id) : [],
    unitScopes: task.unitScopes ?? [],
    takeover: task.takeover ?? null,
    unitWave: task.unitWave ? { units: task.unitWave.units, mode: task.unitWave.mode, landed: Boolean(task.unitWave.landed),
      results: task.unitWave.items?.map(({ id, summary, outcome, tree, domainSuggestions }) => ({ id, summary, outcome, ...(domainSuggestions && { domainSuggestions }), cwd: tree?.cwd ?? null })) } : null,
    learningCandidate: task.learningCandidate ?? null,
    learningProposals: task.learningProposals ?? [],
    memoryPath: stage && !stage.lightweight && !stage.intake && task.intentDirectory ? stageMemoryPath(task, stage) : null,
    ...(stage?.id === '2.5' && { testSeams: testSeams(task) }),
    implementation: task.implementation ?? null,
    automaticRepair: task.automaticRepair !== false,
    repair: task.repairInProgress ? task.repairs?.at(-1) : null,
    writing: task.status === 'completed' ? [] : writingFor(stage, task.route),
    pending: task.pending ? { files: task.pending.files.map(file => file.path), summary: task.pending.summary, outcome: task.pending.outcome ?? null } : null,
    testRisk: task.testRisk ?? null,
    artifacts: task.artifacts,
    requirementsInterview: interviewHistory(task),
    ...(stage?.id === '1.3' && { priorRequirements: priorRequirements(task) ?? [], requirementsFeedback: requirementFeedback(task) ?? null }),
    ...(task.routeUpgrade && ['1.1', '1.2', '1.3'].includes(stage?.id) && { expressContext: {
      reason: task.routeUpgrade.reason, ...(task.routeUpgrade.preparation && { preparation: task.routeUpgrade.preparation }),
      files: task.routeUpgrade.files, questions: expressInterview(task.expressDecisions).questions,
    } }),
    decisions: task.history.map((event, index) => {
      if (!event.stage) return event
      if (event.type === '请求摘要确认' || event.type === '生成前摘要确认') {
        return { type: event.type, stage: event.stage, ...(event.approval && { approval: event.approval }), source: event.source }
      }
      return { ...event, stageName: historyStageName(task, index, event.stage) }
    }),
  }
}
