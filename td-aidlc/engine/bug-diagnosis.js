import { digest, WorkflowError } from './store.js'

const kinds = ['functional', 'intermittent', 'performance']
const verdicts = ['confirmed', 'excluded', 'inconclusive']

function validText(value) {
  return typeof value === 'string' && value.trim() && value.length <= 800 && !value.includes('<!--')
}

function required(value, label) {
  if (!validText(value)) throw new WorkflowError('请填写' + label + '，不超过 800 字且不含文档标记。')
  return value.trim()
}

export function diagnosisPlan(input, route, checks, problem) {
  if (input === undefined) return
  if (route !== 'bugfix' || !kinds.includes(input?.kind)) {
    problem('diagnosis.kind', '系统诊断仅适用于缺陷修复，请选择 functional、intermittent 或 performance。')
    return
  }
  const { kind, originalCheckId, workload, metric } = input
  if (!checks.some(check => check.id === originalCheckId && check.command)) {
    problem('diagnosis.originalCheckId', '原始场景 originalCheckId 须指向可执行检查。')
  }
  if (kind === 'performance' && (!validText(workload) || !validText(metric))) {
    problem('diagnosis.workload', '性能诊断须填写固定负载 workload 和含单位的指标 metric。')
  }
  return { kind, originalCheckId, ...(kind === 'performance' && { workload, metric }) }
}

// 同一检查可同时覆盖原场景和最小用例，只执行一次。
export function reproductionIds(plan) {
  const minimal = plan.reproductionCheckId ?? plan.checks.find(item => item.command && !item.kind)?.id
  return [...new Set([plan.diagnosis?.originalCheckId, minimal].filter(Boolean))]
}

export function diagnosisPhase(task, runs) {
  const record = task.diagnosis
  if (!record || record.plan !== task.planDigest || runs.some(run => record.before[run.id] !== run.callId)) return 'hypotheses'
  if (record.rootCause) return 'ready'
  return record.observations?.every(item => item.verdict === 'excluded') ? 'hypotheses' : 'observations'
}

export function measurementTemplate(plan) {
  if (plan.kind === 'intermittent') return { attempts: 0, failures: 0 }
  if (plan.kind === 'performance') return { workload: plan.workload, metric: plan.metric, value: null }
  return {}
}

export function diagnosisTemplate(task, phase) {
  if (phase === 'hypotheses') return { phase, original: '', minimal: '', expected: '', observed: '', symptomMatched: false,
    hypotheses: Array.from({ length: 3 }, () => ({ cause: '', prediction: '' })), ...measurementTemplate(task.implementation.diagnosis) }
  return { phase, observations: task.diagnosis.hypotheses.map(() => ({ probe: '', result: '', verdict: 'inconclusive' })), rootCause: '' }
}

function measurement(plan, input, after) {
  if (plan.kind === 'intermittent') {
    const { attempts, failures } = input
    if (!Number.isSafeInteger(attempts) || attempts < 2 || !Number.isSafeInteger(failures) ||
      failures > attempts || (after ? failures !== 0 : failures < 1)) {
      throw new WorkflowError('偶发缺陷需记录至少两次尝试的总次数和失败次数。修复前须捕获失败，复测仍失败时请核对检查断言。')
    }
    return { attempts, failures }
  }
  if (plan.kind === 'performance') {
    if (input.workload !== plan.workload || input.metric !== plan.metric || !Number.isFinite(input.value)) {
      throw new WorkflowError('性能测量须沿用获批的负载和指标，并提供实际测量数值。')
    }
    return { workload: plan.workload, metric: plan.metric, value: input.value }
  }
  return {}
}

export function recordDiagnosis(task, reproduction, input) {
  const phase = reproduction?.phase
  if (!['hypotheses', 'observations'].includes(phase) || input?.phase !== phase) {
    throw new WorkflowError('请按 next 先复现原始场景和最小用例，再依次记录诊断假设和验证结果。')
  }
  if (phase === 'hypotheses') {
    if (input.symptomMatched !== true) throw new WorkflowError('请先核对实际失败与用户报告的症状。无关失败不能用于诊断。')
    if (!Array.isArray(input.hypotheses) || input.hypotheses.length < 3 || input.hypotheses.length > 5) {
      throw new WorkflowError('请按可能性列出 3 至 5 个带有可证伪预测的假设。')
    }
    const hypotheses = input.hypotheses.map(item => ({
      cause: required(item?.cause, '假设'), prediction: required(item?.prediction, '可证伪预测'),
    }))
    if (new Set(hypotheses.map(item => item.cause)).size !== hypotheses.length) throw new WorkflowError('请合并重复假设。')
    const before = Object.fromEntries(reproductionIds(task.implementation).map(id => [id, task.verification[id].callId]))
    return { plan: task.planDigest, source: reproduction.source, before, probeTag: '[DEBUG-' + digest(task.id).slice(0, 8) + ']',
      original: required(input.original, '原始场景'), minimal: required(input.minimal, '最小复现'),
      expected: required(input.expected, '预期行为'), observed: required(input.observed, '实际症状和脱敏证据'),
      hypotheses, baseline: measurement(task.implementation.diagnosis, input, false) }
  }
  if (!Array.isArray(input.observations) || input.observations.length !== task.diagnosis.hypotheses.length) {
    throw new WorkflowError('请按假设顺序逐项记录探查方法、观察结果和判定。')
  }
  const observations = input.observations.map(item => {
    if (!verdicts.includes(item?.verdict)) throw new WorkflowError('验证判定须为 confirmed、excluded 或 inconclusive。')
    return { probe: required(item.probe, '单变量探查方法'), result: required(item.result, '观察结果与依据'), verdict: item.verdict }
  })
  const confirmed = observations.some(item => item.verdict === 'confirmed')
  if (!confirmed && input.rootCause?.trim()) throw new WorkflowError('尚无假设得到证实，不能确认根因。')
  return { ...task.diagnosis, observations, ...(confirmed && { rootCause: required(input.rootCause, '已证实的根因') }) }
}

function measureText(sample) {
  if (sample.attempts) return sample.failures + '/' + sample.attempts + ' 次失败，失败率 ' + (100 * sample.failures / sample.attempts).toFixed(2) + '%'
  if (sample.metric) return sample.workload + '，' + sample.metric + ' ' + sample.value
  return ''
}

export function diagnosisSummary(record) {
  const labels = { confirmed: '证实', excluded: '排除', inconclusive: '证据不足' }
  return ['## 缺陷诊断', '', '原始场景　' + record.original, '最小复现　' + record.minimal,
    '预期　' + record.expected, '实际　' + record.observed,
    ...Object.entries(record.before).map(([id, callId]) => '修复前检查　' + id + ' · ' + callId),
    measureText(record.baseline), ...record.hypotheses.map(({ cause, prediction }, index) => {
      const observation = record.observations[index]
      return (index + 1) + '. ' + cause + '。预测　' + prediction + '。探查　' + observation.probe +
        '。' + labels[observation.verdict] + '　' + observation.result
    }), '根因　' + record.rootCause].filter(Boolean).join('\n\n')
}

export function diagnosisReport(task, evidence, input) {
  if (!task.diagnosis) return ''
  const runs = reproductionIds(task.implementation).map(id => evidence.find(run => run.id === id))
  const summary = '\n\n' + diagnosisSummary(task.diagnosis) + '\n\n'
  if (runs.some(run => run?.outcome !== 'passed' || run.current === false)) {
    return summary + '原始场景或最小回归尚未通过，修复效果待确认。\n'
  }
  const cleanup = required(input?.cleanup, '探针和临时脚本清理结果')
  const regression = required(input.regression, '回归用例及先失败后通过的证据，或缺少合适测试边界的原因')
  const prevention = required(input.prevention, '预防建议')
  const sample = measurement(task.implementation.diagnosis, input, true)
  return summary + [...runs.map(run => '修复后检查　' + run.id + ' · ' + run.callId), measureText(sample),
    '回归　' + regression, '清理　' + cleanup, '预防　' + prevention].filter(Boolean).join('\n\n') + '\n'
}
