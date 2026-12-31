import { definitions, stageAssignment } from './catalog.js'
import { decisionSummary } from './express-decisions.js'
import { WorkflowError } from './store.js'
import { diagnosisSummary } from './bug-diagnosis.js'

const lightStages = definitions.filter(stage => stage.lightweight)
const lightIds = new Set(lightStages.map(stage => stage.id))

export const lightweightStages = [
  { id: '1.1', name: '需求分流', rule: '核对已有实现、预期行为和影响范围。' },
  ...lightStages.map(({ id, lightweight }) =>
    ({ id, name: lightweight.name, rule: lightweight.rule })),
].map(stage => ({ ...stage, directory: '', files: [], lightweight: true }))

export function supportsLightExecution(stages) {
  return stages.every(id => lightIds.has(id))
}

export function isLightweight(task) {
  return task.plan.lightExecution && (!task.single || lightIds.has(task.single.stage))
}

export function usesTdd(task, input) {
  return input.tdd === true || (task.route === 'express' && input.tdd === undefined)
}

export function directCoding(task) {
  return isLightweight(task) && !task.implementation?.tdd
}

export function needsFixEvidence(task) {
  return directCoding(task) && task.route === 'bugfix' && !task.fixEvidence && !task.repairInProgress
}

export function lightweightPlaybook(task, stage, standard) {
  const bug = task.route === 'bugfix'
  const checks = {
    '2.5': '沿用分流结论和既有词表、ADR，按需查 CodeKB。'
      + (bug ? '只补问业务歧义。登记能复现原症状的最窄检查。疑难、偶发、性能缺陷增加 diagnosis。明确要求 TDD 时设置 tdd=true。'
        : '先查源码和测试，用反例核对术语及边界。仅有未决业务选择或领域冲突时用 tools.record_decisions 登记依赖树，按 interview.ready 分轮问齐并给建议，记录真人原答，每轮重查条件和词表。无歧义零提问。全部解决后自动生成需求说明。默认 TDD，仅不改变行为时可设置 tdd=false 并填写 nonBehaviorReason。')
      + '简述方案后 report，summary 写清目标和边界，implementation.scope 写方案，paths 列改动路径，checks 逐项列验收和命令。涉及资金、权限、安全或表结构时填写 risk，说明影响、验证和恢复安排。'
      + '新增或变更行为用 kind=behavior，保留原行为用 regression，样式和标志用 resource 检查实际呈现或资源。后两类须有验收命令，允许首次通过。构建用独立的 kind=build，不挂单元和验收。TDD 行为每项填一个 acceptance、公开入口 seam、testPath、独立预期 expected、redSignal、mockSource 和单例命令，另列类型检查和全量回归或不适用依据。非 TDD 无法执行时省略 command。',
    '2.6': (directCoding(task) ? '主对话用文件工具直接修改登记的项目路径，无需派发或接管。'
      : '按 preferredCall 执行行为红绿循环、回归和资源验证，再集成。')
      + (bug ? '先运行复现检查。需要 begin_fix 时核实症状，reason 填根因和证据，未复现且没有其他可靠证据时停止。' : '')
      + '核对实际改动及风险后 report，summary 写明实现、自检和遗留风险。修复后重新验证。',
    '2.7': '用 run_verification 执行登记的检查，按当前版本的真实结果填写 summary。失败先诊断、修复并重跑，无法验证填写 test.followUp。交付时同时填写 release.applications、configReview、适用的 SQL、环境变量、SCM、发布、监控及回滚安排。插件自动生成测试报告和发布计划。禁止实际发布。',
  }
  if (task.plan.stages.includes('3.1')) checks['2.7'] = '用 run_verification 执行登记的检查，按当前版本提交真实结果。失败先诊断、修复并重跑，无法验证填写 test.followUp。发布计划在 3.1 单独提交。'
  return { lead: standard.lead, support: standard.support, reviewer: stageAssignment(stage, task).reviewer, depth: standard.depth, mode: directCoding(task) ? 'inline' : standard.mode, check: (bug ? '' :
    '需要系统盘点、跨系统契约或大范围重构时，先用 tools.upgrade_route 填 reason 申请一次确认，获批后重新 next。') + checks[stage.id],
    testing: standard.testing, domain: standard.domain, ...(bug && { diagnosis: standard.diagnosis }) }
}

// 计划复用通用校验。未拆单时，检查目标本身就可以作为验收条件。
export function prepareLightweight(task, input) {
  const checks = (input.checks ?? []).map(check => ['typecheck', 'suite', 'build'].includes(check.kind) ? check : {
    ...check, acceptance: check.acceptance ?? [check.target],
  })
  const acceptance = [...new Set(checks.flatMap(check => check.acceptance ?? []))]
  const seams = [...new Set(checks.map(check => check.seam).filter(Boolean))]
  if (!input.scope?.trim() || !acceptance.length || acceptance.some(item => !item?.trim())) throw new WorkflowError('请填写实施范围和至少一项行为验收目标。')
  if (!usesTdd(task, input) && !input.paths?.length) throw new WorkflowError('请在 paths 登记本次修改的文件或目录。')
  if (input.writeCommands?.length) throw new WorkflowError('轻量任务请使用文件工具修改项目，验证命令填入 checks。')
  task.testDecisions = { 可观察结果: acceptance, 测试入口: seams }
  return { ...input, checks }
}

export function requirementsDocument(task, summary, plan) {
  return { name: 'requirements.md', content: [
    '# 需求说明', '## 原始请求', task.request, '## 现状和边界', task.triage.existing,
    task.triage.precedent, summary, ...decisionSummary(task.expressDecisions), '## 实施范围', plan.scope, '## 验收条件',
    task.testDecisions.可观察结果.map(item => '- ' + item).join('\n'),
    '## 验证方式', plan.tdd ? '新增或改变的行为先红后绿，保留行为和资源逐项验证。' : '非行为变更，免用 TDD。理由：' + plan.nonBehaviorReason,
  ].join('\n\n') + '\n' }
}

export function changeDocument(task, summary, manifest) {
  const bug = task.route === 'bugfix'
  const operations = { created: '新增', modified: '修改', deleted: '删除' }
  const files = JSON.parse(manifest.content).files.map(item => '- ' + operations[item.operation] + ' ' + item.path)
  return { name: bug ? 'bugfix-report.md' : 'change-summary.md', content: [
    bug ? '# 缺陷修复报告' : '# 变更记录', '## 原始请求', task.request, '## 查证结论', task.triage.existing,
    task.triage.summary, task.preparation, '## 实施方案', task.implementation.scope,
    ...(task.fixEvidence ? ['## 复现与根因', task.fixEvidence.reason, ...task.fixEvidence.runs.map(run =>
      '- ' + run.id + ' · ' + run.callId + ' · ' + (run.outcome === 'failed' ? '复现检查失败' : '检查通过，未复现'))] : []),
    ...(task.diagnosis ? [diagnosisSummary(task.diagnosis)] : []),
    '## 实施与自检', summary, '## 实际变更', files.join('\n') || '没有检测到受跟踪文件变化。',
    '## 验证', '[独立测试报告](test-results.md)',
  ].join('\n\n') + '\n' }
}
