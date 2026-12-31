import { obligationsFor } from './stage-inputs.js'
import { expressInterview } from './express-decisions.js'
import { isLightweight, directCoding, lightweightStages, lightweightPlaybook, needsFixEvidence } from './lightweight.js'
import { needsTriage, reverseFile, reverseStages, triageTemplate, triageRule } from './triage.js'
import { diagnosisPhase, diagnosisTemplate, measurementTemplate, reproductionIds } from './bug-diagnosis.js'
import { stageInstructions } from './stage-playbooks.js'
import { writingFor } from './artifact-rules.js'
import { acceptanceFor } from './testing.js'
import { readyUnits, skippedDependency } from './unit-execution.js'
import { stageMemoryPath } from './learnings.js'
import { releaseFields } from './release-plan.js'
import { interviewHistory, priorRequirements, requirementFeedback } from './requirements-interview.js'

const stages = [
  { id: '1.1', directory: 'inception/reverse-engineering', name: '逆向理解存量系统', rule: '仅存量项目适用。扫描相关代码、依赖和现有测试，以证据描述现状。',
    files: ['business-overview.md', 'architecture.md', 'code-structure.md', 'api-documentation.md', 'component-inventory.md', 'technology-stack.md', 'dependencies.md', 'code-quality-assessment.md', 'reverse-engineering-timestamp.md'], optional: true },
  { id: '1.2', directory: 'inception/practices-discovery', name: '团队实践发现', rule: '先找仓库规范及实际的构建、测试和发布做法，只问尚未确定的实践。',
    files: ['team-practices.md', 'discovered-rules.md', 'evidence.md', 'practices-discovery-questions.md'] },
  { id: '1.3', directory: 'inception/requirements-analysis', name: '需求分析', rule: '利用现有信息澄清目标、范围、约束和非功能需求。在功能需求下记录适用的角色、使用场景、异常行为和可验证的验收条件，统一使用 FR 编号。答案有矛盾或关键缺口就追问。',
    files: ['requirements.md', 'requirements-analysis-questions.md', 'traceability.json'], gate: '需求确认' },
  { id: '1.4', directory: 'inception/refined-mockups', name: '细化原型', rule: '有界面时记录界面状态、异常交互、组件与无障碍需求。有接口交互图需求时可记录接口交互。',
    files: ['mockups.md', 'interaction-spec.md', 'design-system-mapping.md', 'accessibility-checklist.md', 'refined-mockups-questions.md'], optional: true },
  { id: '1.5', directory: 'inception/domain-design', name: '领域设计', rule: '说明新组件、数据归属与依赖，记录设计决策并关联上游需求。',
    files: ['components.md', 'decisions.md', 'domain-design-questions.md', 'traceability.json'], optional: true },
  { id: '1.6', directory: 'inception/units-generation', name: '生成工作单元', rule: '拆出可实现、可验证的工作单元，写出无环依赖图和需求到工作单元的映射。即使只有一个工作单元也要记录。',
    files: ['unit-of-work.md', 'unit-of-work-dependency.md', 'unit-of-work-story-map.md', 'units-generation-questions.md', 'traceability.json'] },
  { id: '1.7', directory: 'inception/contract-design', name: '契约设计', rule: '有跨工作单元边界或外部 API 时明确契约、兼容要求和错误行为。',
    files: ['contract-summary.md', 'contract-design-questions.md'], optional: true },
  { id: '2.1', directory: 'construction/functional-design', name: '功能设计', rule: '按工作单元写出适用的实体、业务规则、状态流转和验收映射，引用对应的功能需求编号。',
    files: ['entities.md', 'rules.md', 'functional-spec.md', 'functional-design-questions.md', 'traceability.json'], optional: true },
  { id: '2.2', directory: 'construction/nfr-requirements', name: '非功能需求', rule: '按工作单元确定适用的性能、安全、扩展性、可靠性、可观测性目标，以及技术约束。',
    files: ['performance-requirements.md', 'security-requirements.md', 'scalability-requirements.md', 'reliability-requirements.md', 'observability-requirements.md', 'tech-stack-decisions.md', 'nfr-requirements-questions.md', 'traceability.json'], optional: true },
  { id: '2.3', directory: 'construction/nfr-design', name: '非功能设计', rule: '按工作单元把非功能目标落实到可验证的技术设计。',
    files: ['performance-design.md', 'security-design.md', 'scalability-design.md', 'reliability-design.md', 'observability-design.md', 'logical-components.md', 'nfr-design-questions.md', 'traceability.json'], optional: true },
  { id: '2.4', directory: 'construction/infrastructure-design', name: '基础设施设计', rule: '按工作单元说明需要改变的资源、环境、监控和流水线依赖，记录验证方式。',
    files: ['infrastructure-specification.md', 'monitoring-design.md', 'cicd-pipeline.md', 'infrastructure-design-questions.md', 'traceability.json'], optional: true },
  { id: '2.5', directory: 'construction/code-generation-plan', name: '编码计划', rule: '写明实施范围、实施步骤、验收映射和拟执行的测试。功能开发按工作单元依赖排序，确认实施范围和验证目标后再写应用代码。',
    files: ['code-generation-plan.md', 'code-generation-questions.md', 'unit-test-instructions.md'], gate: '编码计划确认' },
  { id: '2.6', directory: 'construction/code-generation', name: '代码生成', rule: '读取已确认的编码计划，按依赖实现。补充适用的用例和回归测试，记录改动。需要实质性改变需求或编码计划时先请求回退。',
    files: ['code-summary.md', 'traceability.json'] },
  { id: '2.7', directory: 'construction/build-and-test', name: '构建与测试', rule: '调用 run_verification 实际构建和运行已批准的测试。按当前路线的测试策略核对验收覆盖。记录真实命令、运行环境、结果及证据。无法联调就记录未验证、影响和补验要求。',
    files: ['build-instructions.md', 'build-and-test-summary.md', 'test-results.md', 'cross-unit-traceability.md'], gate: '测试结果验收' },
  { id: '3.1', directory: 'operation/release-planning', name: '发布计划', rule: '根据已验收的需求、实现和测试证据填写发布计划。保留未验证风险及发布前补验安排，生成文档后结束。实际发布由人执行。',
    files: ['发布计划.md'] },
]

const stagesById = new Map(stages.map(stage => [stage.id, stage]))
export const reverseStage = stagesById.get('1.1')
// 阶段、适用范围和展示名称同源。提供给模型的成本随阶段增删同步变化。
const profiles = {
  refactor: { stages: stages.filter(s => ['1.1','1.3','2.1','2.5','2.6','2.7'].includes(s.id)),
    label: '代码重构', description: '保持可观察行为和对外契约，改善内部结构。',
    hints: ['提取职责', '简化代码', '消除重复'], excludes: '修复行为偏差或引入新行为' },
  bugfix: { stages: lightweightStages, label: '缺陷修复', description: '恢复已有行为，查证偏差并验证回归。',
    hints: ['异常现场', '历史回归', '复现证据'], excludes: '预期行为本身改变' },
  feature: { stages, label: '功能开发', description: '需要需求分析、设计、分解和交付的完整功能。',
    hints: ['新系统', '复杂改造', '跨模块契约'], excludes: '仅咨询或只读分析' },
  express: { stages: lightweightStages, label: '快速路线', description: '范围清晰、可局部验证的功能或行为改动。',
    hints: ['界面', '小功能', '行为调整'], excludes: '系统盘点或跨系统契约' },
}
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
  return task.route === 'express' && isLightweight(task) && !task.planBlock && !task.recoveryChange && !task.reassessment && task.status === 'active' && task.triage?.state === 'ready-for-agent'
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

export function stageOf(task) {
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

function stageCallsFor(task, stage, reproduction, dependencyBlock) {
  const ref = { taskId: task.id, revision: task.revision }
  if (task.recoveryChange) return { recover_change: { action: 'recover_change', ...ref, ...task.recoveryChange,
    reuse: task.plan.assessment.reuse ?? [], excludedPaths: task.excludedPaths ?? [] } }
  if (task.pending) return { review: { action: 'review' } }
  const revision = task.revision
  if (stage.intake) return { triage: { action: 'triage', taskId: task.id, revision, triage: triageTemplate(task.route) } }
  const calls = {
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
      discard_unit_wave: { action: 'discard_unit_wave', revision },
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
      collaborators: task.route === 'feature' && stage.id === '1.1' && task.triage?.mode !== 'focused',
      ...(stage.id !== '1.1' && { fact: '' }) }
  }
  if (stage.id === '1.2' && !task.stageLeads?.['1.2']) calls.discover_practices = { action: 'discover_practices', revision, collaborators: task.route === 'feature' }
  if (stage.id === '1.5') calls.explore_interfaces = { action: 'explore_interfaces', taskId: task.id, revision, fact: '' }
  const stageRevision = { stage: stage.id, revision: task.revision }
  if (stage.id === '1.3') {
    const interview = { taskId: task.id, revision: task.revision }
    calls.retain_requirement_doc = { ...interview, action: 'retain_requirement_doc', key: '', decisionId: '', reason: '' }
    calls.research_requirements = { ...interview, action: 'research_requirements', fact: '' }
  } else if (task.artifacts['1.3'] && task.index > stagesFor(task).findIndex(step => step.id === '1.3')) {
    calls.rewind_requirements = { taskId: task.id, action: 'rewind', stage: '1.3', reason: '' }
  }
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
  if (task.route === 'refactor' && submit.implementation) {
    for (const check of submit.implementation.checks) Object.assign(check, { testPath: '', command: '' })
  }
  calls.report = { ...submit, action: 'report', outcome: 'submit', reportId: [task.id, stage.id, revision, 'submit'].join(':') }
  calls.submit = submit
  if (stage.optional) calls.skip = { action: 'report', outcome: 'skip', stage: stage.id, reason: '' }
  return calls
}

export function verificationRecovery(task, run) {
  const category = run.cause === 'configuration' ? 'configuration'
    : ['environment', 'sandbox'].includes(run.cause) ? 'environment' : 'unknown'
  return {
    checkId: run.id, cause: run.cause ?? 'unknown',
    read: { action: 'read_verification_output', callId: run.callId, stream: 'stderr' },
    recover: { action: 'recover_verification', revision: task.revision, checkId: run.id, callId: run.callId, reason: '',
      test: { failure: { category, diagnosis: '', callId: run.callId } } },
    amend: { action: 'amend_plan', revision: task.revision },
  }
}

export function taskView(task, source) {
  const reproduction = reproductionFor(task, source)
  const stage = stageOf(task)
  const dependencyBlock = stage?.id === '2.6' && skippedDependency(task)
  const artifactDirectory = editableDirectory(task, stage)
  const failures = isVerificationStage(stage?.id) && !task.pending
    ? Object.values(task.verification ?? {}).filter(run => run.callId && run.outcome !== 'passed'
      && (!reproduction || (run.id === reproduction.checkId && reproduction.outcome === 'unverified'))).slice(-4) : []
  return {
    ...(isLightweight(task) && {
      ...(task.fixEvidence && { fixEvidence: task.fixEvidence }), ...(task.risk && { risk: task.risk }),
      ...(task.codingFeedback && { codingFeedback: task.codingFeedback }), ...(task.preparation && { preparation: task.preparation }) }),
    id: task.id, title: task.title, request: task.request, route: task.route, plan: task.plan,
    ...(task.recoveryChange && { recoveryChange: task.recoveryChange }),
    ...(task.scopeChange && { scopeChange: task.scopeChange }), ...(task.excludedPaths && { excludedPaths: task.excludedPaths }),
    ...(task.reassessment && { reassessment: task.reassessment }), ...(task.planBlock && { planBlock: task.planBlock }),
    baselineRequired: task.route === 'refactor' && stage?.id === '2.6' && !task.refactorBaseline,
    status: task.status, revision: task.revision,
    ...(task.queueId && { queueId: task.queueId }), ...(task.blockedReason && { blockedReason: task.blockedReason }),
    intentDirectory: task.intentDirectory ?? null,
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
      stageCalls: stageCallsFor(task, stage, reproduction, dependencyBlock),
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
      return { ...event, stageName: historyStageName(task, index, event.stage) }
    }),
  }
}
