// 从当前主任务的真人选择恢复模式，避免把授权写进可复用的预设。
export function recordedMode(task) {
  if (task.route === 'feature' && !task.single) return task.history.findLast(item => item.type === '选择构建确认模式')?.approval
}

export function constructionMode(task, stage) {
  if (task.route !== 'feature' || task.single || stage?.intake || !stage?.id.startsWith('2.')) return
  const choice = recordedMode(task)
  if (choice === '自主执行') return 'autonomous'
  if (choice === '逐阶段确认') return 'gated'
  if (isConstructionDesign(stage.id)) return 'unset'
}

function isConstructionDesign(id) {
  return ['2.1', '2.2', '2.3', '2.4'].includes(id)
}

export function skipDesignSummary(id, mode) {
  return isConstructionDesign(id) && (mode === 'autonomous' || mode === 'unset')
}

export const chooseModeNotice = '请先调用 choose_construction_mode，由用户选择构建确认模式。'

export function canChooseMode(task, stage) {
  return task.status === 'active' && !task.pending && !task.reassessment && !task.recoveryChange &&
    !task.planBlock && Boolean(constructionMode(task, stage))
}
