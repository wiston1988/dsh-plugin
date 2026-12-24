import { WorkflowError } from './store.js'

const buildStage = '2.7'
const codeStage = '2.6'
const planStage = '2.5'

function required(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 4000) throw new WorkflowError(`请填写有效的${label}。`)
  return value.trim()
}

export function repairCandidate(task, failure, evidence) {
  if (failure === undefined) return null
  if (!['code', 'test', 'configuration', 'environment', 'unknown'].includes(failure?.category)) throw new WorkflowError('请说明失败来自业务代码、测试、配置、环境还是暂未定位。')
  const diagnosis = required(failure.diagnosis, '失败诊断')
  if (!['code', 'test'].includes(failure.category) || !failure.fix) return { category: failure.category, diagnosis }
  const fix = required(failure.fix, '修复方案')
  const impact = required(failure.impact, '修复影响')
  const callId = required(failure.callId, '失败命令调用编号')
  if (!evidence.some(run => run.callId === callId && run.outcome === 'failed' && run.current !== false)) {
    throw new WorkflowError('定向回退需要关联当前源码版本实际失败的验证命令。')
  }
  const units = failure.units ?? []
  if (!Array.isArray(units) || new Set(units).size !== units.length
    || units.some(id => !(task.units ?? []).some(unit => unit.id === id))) {
    throw new WorkflowError('故障诊断引用了无效工作单元。')
  }
  const failedCheck = task.implementation.checks.find(check => evidence.some(run => run.callId === callId && run.id === check.id))
  return { category: failure.category, diagnosis, fix, impact, callId,
    units: units.length ? units : failedCheck?.unitId ? [failedCheck.unitId] : (task.units ?? []).map(unit => unit.id) }
}

export function renderRepairLog(attempts = [], candidate) {
  if (!attempts.length && !candidate) return ''
  return ['\n\n## 测试失败回退记录', '',
    ...attempts.flatMap((item, index) => [`### 第 ${index + 1} 次 · ${item.at}`, '', `诊断：${item.diagnosis}`,
      `修复方案：${item.fix}`, `影响：${item.impact}`, `失败调用：${item.callId}`, `工作单元：${item.units.join('、') || '整个变更'}`, '']),
    ...(candidate ? [`本次失败分类：${{ code: '业务代码', test: '测试', configuration: '验证配置', environment: '环境', unknown: '待定位' }[candidate.category]}`, `诊断：${candidate.diagnosis}`,
      ...(candidate.fix ? [`本次拟修复：${candidate.fix}`, `预估影响：${candidate.impact}`, `失败调用：${candidate.callId}`] : []), ''] : []),
  ].join('\n')
}

export function reopenForRepair(task, route, candidate, files, automatic = Boolean(task.automaticRepair)) {
  if (!candidate?.fix) return null
  task.repairs ??= []
  const preserved = Object.fromEntries([planStage, codeStage, buildStage].map(id => [id, task.artifacts[id] ?? []]))
  const unitPaths = task.implementation.unitPaths
  const scope = unitPaths.length ? unitPaths.filter(unit => candidate.units.includes(unit.id)).flatMap(unit => unit.paths)
    : task.implementation.paths
  const failedChecks = Object.values(task.verification ?? {}).filter(run => run.outcome === 'failed').map(run => run.id)
  task.requiredReruns = [...new Set([...(task.requiredReruns ?? []), ...failedChecks])]
  task.repairs.push({ ...candidate, at: new Date().toISOString(), automatic,
    previous: preserved, failedFiles: files, scope, checks: task.implementation.checks,
    generatedPaths: task.implementation.generatedPaths, sourceRoots: task.implementation.sourceRoots ?? [], unitPaths })
  task.repairInProgress = true
  const reopened = new Set(candidate.units)
  for (const unit of task.units ?? []) if (reopened.has(unit.id)) {
    delete unit.completion
    delete unit.verification
  }
  delete task.implementation
  delete task.planDigest
  delete task.verification
  delete task.acceptedVerification
  delete task.unitWave
  delete task.pending
  delete task.testRisk
  for (const id of [planStage, codeStage, buildStage]) delete task.artifacts[id]
  task.index = route.findIndex(stage => stage.id === planStage)
  return '根据失败证据回到编码计划。确认本次修复方案后，修复受影响的单元并重新构建与测试。'
}
