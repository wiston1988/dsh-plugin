import { evaluateDecisions } from './requirements-interview.js'
import { WorkflowError } from './store.js'

export function expressGraph(questions = []) {
  return evaluateDecisions(questions.map(item => ({ ...item, status: item.waiting ? '等待答复' : undefined, errors: [], links: {} })), true)
}

export function expressInterview(questions = []) {
  const { ready, blocked, recheck, confirmed, obsolete, waiting } = expressGraph(questions).result
  return { questions: questions.map(({ basis, ...item }) => item), ready, blocked, recheck, confirmed, obsolete, waiting }
}

// 仅合并本次变化。漏传旧题不能消除未决事项，改口后由前置指纹识别受影响的子树。
export function recordDecisions(previous = [], updates, required) {
  if (!Array.isArray(updates) || !updates.length) throw new WorkflowError('请在 decisions 填写新增问题或原答。')
  const { result } = expressGraph(previous)
  const rows = new Map(previous.map(item => [item.id, item]))
  const seen = new Set()
  for (const update of updates) {
    const id = update?.id
    if (typeof id !== 'string' || !/^Q[1-9]\d{0,5}$/u.test(id) || seen.has(id)) throw new WorkflowError('题号须为不重复的 Q1、Q2 等。')
    seen.add(id)
    const current = rows.get(id)
    if (!current) {
      const { dependsOn = [], condition, domainConflict } = update
      if (!Array.isArray(dependsOn) || dependsOn.some(key => typeof key !== 'string') ||
        new Set(dependsOn).size !== dependsOn.length) throw new WorkflowError(id + ' 依赖须为不重复的题号数组。')
      if (update.answer !== undefined || update.obsolete !== undefined || update.waiting !== undefined) throw new WorkflowError(id + ' 请先登记问题，按 ready 询问后再填原答。')
      rows.set(id, { id, question: required(update.question, id + ' 题干', 600),
        recommendation: required(update.recommendation, id + ' 建议及理由', 600), dependsOn,
        ...(condition !== undefined && { condition: required(condition, id + ' 生效条件', 600) }),
        ...(domainConflict !== undefined && { domainConflict: required(domainConflict, id + ' 领域冲突依据', 1000) }) })
      continue
    }
    const fields = Object.keys(update).filter(key => key !== 'id')
    if (fields.length !== 1 || !['answer', 'obsolete', 'waiting'].includes(fields[0])) {
      throw new WorkflowError(id + ' 已登记，请提交题号和原答 answer、失效依据 obsolete 或等待标记 waiting 之一。')
    }
    const { answer, obsolete, basis, waiting, ...question } = current
    if (question.dependsOn.length && !result.basis[id]) throw new WorkflowError(id + ' 请先解决前置问题。')
    if (fields[0] === 'waiting') {
      if (update.waiting !== true || !result.ready.includes(id)) throw new WorkflowError(id + ' 仅可将当轮可答题标记为等待答复。')
      rows.set(id, { ...question, waiting: true, basis: result.basis[id] })
      continue
    }
    const conditional = current.condition && current.dependsOn.length > 0
    const inactive = current.dependsOn.some(key => result.obsolete.includes(key))
    if (update.obsolete !== undefined && current.domainConflict && !conditional && !inactive) {
      throw new WorkflowError(id + ' 领域冲突须由用户裁决，请记录原答。')
    }
    rows.set(id, { ...question, ...(result.basis[id] && { basis: result.basis[id] }),
      ...(update.answer !== undefined ? { answer: required(update.answer, id + ' 原答', 4000) }
        : { obsolete: required(update.obsolete, id + ' 失效依据', 1000) }) })
  }
  const questions = [...rows.values()]
  const { issues, recheck } = expressGraph(questions).result
  if (issues.length) throw new WorkflowError(issues.join('。'))
  for (const id of recheck) {
    const { answer, obsolete, basis, waiting, ...question } = rows.get(id)
    if (seen.has(id) && (answer || waiting || obsolete)) throw new WorkflowError(id + ' 前置决定已变化或失效，请分轮核对。')
    rows.set(id, question)
  }
  return [...rows.values()]
}

export function requireDecisions(questions) {
  const { ready, blocked, recheck, waiting, issues } = expressGraph(questions).result
  const open = [...new Set([...ready, ...blocked, ...recheck, ...waiting])]
  if (issues.length || open.length) throw new WorkflowError('请先解决业务决定和领域冲突：' + [...issues, ...open].join('、'))
}

export function decisionSummary(questions) {
  if (!questions?.length) return []
  return ['## 业务决定', ...questions.map(item => [
    '### ' + item.id + ' ' + item.question,
    item.dependsOn.length && '依赖：' + item.dependsOn.join('、'),
    item.condition && '生效条件：' + item.condition,
    item.domainConflict && '领域冲突依据：' + item.domainConflict,
    '建议及理由：' + item.recommendation,
    item.answer ? '原答：' + item.answer : '失效依据：' + item.obsolete,
  ].filter(Boolean).join('\n\n'))]
}
