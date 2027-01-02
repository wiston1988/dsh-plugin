import { constructionMode, skipDesignSummary } from './construction-mode.js'
import { scopes, stageById } from './catalog.js'
import { digest, WorkflowError } from './store.js'
import { verifyAnswers, verifyInterview } from './artifact-checks.js'
import { decisionGraph, interviewFile } from './requirements-interview.js'

export function summaryFile(task, stage) {
  if (!stage || stage.intake || task.pending || task.status !== 'active' ||
      !scopes[task.route]?.summaryConfirmation || !stageById.get(stage.id)?.summaryConfirmation) return
  if (skipDesignSummary(stage.id, constructionMode(task, stage))) return
  return stage.files.find(name => name.endsWith('-questions.md'))
}

// 只复用本轮同一问题文件的真人决定，其他观察记录不使决定失效。
export function summaryStatus(task, stage, text) {
  const file = summaryFile(task, stage)
  if (!file) return
  const source = digest(JSON.stringify([task.id, task.single?.id, stage.id, task.request, file, text]))
  const last = task.history.findLast(item => ['回退阶段', '要求修改', '阶段完成', '独立阶段开始', '登记变更影响',
    '请求摘要确认', '生成前摘要确认'].includes(item.type))
  const receipt = last?.type === '生成前摘要确认' && last.stage === stage.id ? last : undefined
  return { file, source, confirmed: Boolean(text?.trim() && receipt?.source === source && receipt.approval === '确认生成'),
    ...(receipt && { points: receipt.points, feedback: receipt.comment ?? '', decision: receipt.approval,
      needsRevision: receipt.approval === '要求修改' && receipt.source === source }) }
}

export async function confirmSummary({ task, stage, args, read, ask, record }) {
  const file = summaryFile(task, stage)
  if (!file || args.stage !== stage.id || task.id !== args.taskId || task.revision !== args.revision) {
    throw new WorkflowError('请使用当前阶段最新的 confirm_summary 调用。')
  }
  const text = read()
  if (!text?.trim()) throw new WorkflowError('先记录本阶段回答和依据：' + file)
  verifyAnswers(file, text)
  if (file === interviewFile) verifyInterview(file, text, decisionGraph(text, task.request))
  const { points } = args
  if (!Array.isArray(points) || !points.length || points.some(p => typeof p !== 'string' || !p.trim() || /[\r\n]/u.test(p)) ||
      points.join('').length > 6000) throw new WorkflowError('请在 points 中逐条填写非空单行摘要，合计最多 6000 字符。')
  const { source, confirmed, needsRevision } = summaryStatus(task, stage, text)
  if (needsRevision) throw new WorkflowError('用户要求修改，请先取得具体反馈并更新问题文件。')
  if (confirmed) throw new WorkflowError('当前回答已经确认。如有变更，请先更新问题文件。')
  const details = { stage: stage.id, file, source, points }
  const detail = [points.map(p => '- ' + p.trim()).join('\n'), '依据：' + file,
    '即将生成：' + stage.files.filter(name => name !== file).join('、')].join('\n\n')
  record('请求摘要确认', details)
  const answer = await ask(stage.name + ' · 是否按以下摘要生成产物？', [
    ['确认生成', '按当前回答生成正式产物，后续审批仍独立执行。'],
    ['要求修改', '先修订回答，再重新确认摘要。'],
  ], detail)
  if (read() !== text) throw new WorkflowError('确认期间问题文件已变化，请重新核对摘要。')
  const approval = answer.choice ?? '未确认'
  let feedback = answer.comment?.trim() ?? ''
  if (approval === '要求修改' && !feedback) {
    record('摘要修改待补充', { stage: stage.id, source, approval })
    const reply = await ask('摘要中哪些内容需要调整？', [
      ['提交修改意见', '在补充说明中填写具体修改内容。'],
      ['稍后补充', '保留当前回答，暂不生成产物。'],
    ], detail)
    if (reply.choice !== '稍后补充') feedback = reply.comment?.trim() ?? ''
    if (read() !== text) throw new WorkflowError('反馈期间问题文件已变化，请重新核对摘要。')
  }
  record('生成前摘要确认', { ...details, approval, comment: feedback })
  return { confirmed: approval === '确认生成', feedback, decision: approval }
}
