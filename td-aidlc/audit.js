import { routes } from './workflow.js'

const labels = {
  approval: '审批决定', reason: '原因', comment: '意见', source: '来源或代码版本',
  plan: '编码计划摘要', files: '产物', evidence: '验证证据', checks: '质量检查',
  summary: '说明', codekb: '仓库知识库', reused: '复用', units: '工作单元',
  path: '路径', sha256: '文件摘要', command: '命令', exitCode: '退出码', callId: '调用编号',
}

function text(value) {
  return String(value).replace(/[\r\n]+/g, ' ').replace(/[\\`*_\[\]<>]/g, '\\$&')
}

function field(name, value, depth = 0) {
  const label = text(labels[name] ?? name)
  const indent = '  '.repeat(depth)
  if (value && typeof value === 'object' && Object.keys(value).length) {
    return [`${indent}- ${label}`, ...Object.entries(value).flatMap(([key, item]) =>
      field(Array.isArray(value) ? String(Number(key) + 1) : key, item, depth + 1))]
  }
  return [`${indent}- ${label} ${text(value && typeof value === 'object' ? JSON.stringify(value) : value)}`]
}

export function renderAudit(task, include = () => true) {
  const stages = routes[task.route]
  return ['# 研发任务审计', '', ...task.history.flatMap((event, index) => {
    if (!include(event)) return []
    // 渲染实际写入任务状态的字段，确保重启后补写出的分片一致。
    const { type, at, session, stage, auditShard, ...details } = JSON.parse(JSON.stringify(event))
    const stageName = stages.find(step => step.id === stage)?.name
    return [`## ${index + 1}. ${text(type)}`, '', `- 时间 ${text(at)}`,
      ...(stage ? [`- 阶段 ${text(stageName ? `${stage} ${stageName}` : stage)}`] : []),
      ...(session ? [`- 会话 ${text(session)}`] : []),
      ...Object.entries(details).flatMap(([key, value]) => field(key, value)), '', '---', '']
  })].join('\n')
}
