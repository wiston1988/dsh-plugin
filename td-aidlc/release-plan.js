const cell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, '<br>')

function table(headers, rows, trailing = []) {
  const lines = rows.length ? rows : [Array(headers.length - trailing.length).fill('')]
  const line = entries => '| ' + entries.map(cell).join(' | ') + ' |'
  return [
    line(headers),
    line(headers.map(() => '---')),
    ...lines.map(entries => line([...entries, ...trailing])),
  ].join('\n')
}

const prerequisites = [
  ['发布登记 Watchman', '变更前一天同步到发布大群'],
  ['确认上下游与跨模块影响', '可能阻断的环节写入详细计划'],
  ['验证变更和补验项', '核对构建、测试和未验证风险'],
  ['确认可直接回滚并立即止损', '演练或复核操作，目标五分钟内完成回滚'],
  ['确认可监控和告警', '核对发布后第 1、5、30 分钟的观察项'],
  ['确认应急止损方案', '补充预案链接和异常判断'],
  ['通知运营与客户', '按应用级别及业务影响执行通知规定'],
  ['确认 SHEIN 专项通知', '核对是否适用'],
  ['与客户确认变更时间', '核对是否适用'],
]

export const releaseFields = {
  applications: ['应用', '变更内容', '类型（功能/缺陷）', '上下游影响', '备注'],
  sql: ['环境', '脚本说明', '脚本或仓库路径'],
  configmap: ['机房', '环境', '新增', '修改', '删除'],
  scm: ['机房', '环境', '新增', '修改', '删除'],
  tickets: ['内容', '功能'],
  steps: ['时间', '流程项', '步骤', '回滚条件', '备注'],
  monitoring: ['观察时间', '观察对象与指标', '告警或异常判定', '发现异常后的处理'],
  followups: ['描述', '计划完成时间', '备注'],
}

export function renderReleasePlan(task, release = {}) {
  const changes = release.applications?.length ? release.applications : [['', '', task.route === 'bugfix' ? '缺陷' : '功能', '', '']]
  const steps = release.steps?.length ? release.steps : [
    ['', '预发验证', '', '', ''],
    ['', '生产发布', '', '', ''],
    ['', '发布后观察', '观察至少 30 分钟', '', ''],
    ['', '次日巡检', '', '', ''],
  ]
  const monitoring = release.monitoring?.length ? release.monitoring : ['发布后第 1 分钟', '发布后第 5 分钟', '发布后第 30 分钟'].map(time =>
    [time, '错误率、响应时间、请求量及关键业务指标', '以发布前基线和业务阈值核对', ''],
  )
  const followups = release.followups?.length ? release.followups : [
    ['发布当天及次日巡检', '', '结合业务验证及监控信号记录结果'],
    ['收集异常和用户反馈，跟进优化项', '', '有证据后补充结论'],
  ]
  const changeHeaders = releaseFields.applications
  const risk = task.testRisk
  const riskText = risk
    ? `- 已接受的${risk.outcome === 'failed' ? '失败项' : '未验证项'}：${cell(risk.summary)}\n`
      + (risk.outcome === 'failed' ? (risk.checks ?? []).filter(check => check.outcome === 'failed')
        .map(check => `- 失败目标 ${cell(check.id)} · ${cell(check.target)} · ${cell(check.callId ?? '')}\n`).join('') : '')
      + `- 发布前补验：${cell(risk.followUp)}\n`
    : ''
  const check = task.artifacts['2.7']?.find(file => file.path.endsWith('/test-results.md'))
  return [
    '# 发布计划',
    `\n**任务** ${cell(task.title)}\n`,
    '发布目标为主动发现问题并快速止损。准备五分钟内可执行的回滚方案，发布后按第 1、5、30 分钟观察。',
    '发布前一天同步发布大群。P0、P1、P2 应用及影响客户的发布，开始和结束时在对应钉钉群通知运营。P0 应用也应通知客户。',
    '\n## 一、需求变更及影响\n',
    `需求文档或链接：${cell(release.requirement ?? task.artifacts['1.3']?.find(file => file.path.endsWith('/requirements.md'))?.path ?? '')}`,
    '列全前后端应用和变更范围，按计划发布。',
    table([...changeHeaders, '开发人员'], changes, ['']),
    '\n## 二、SQL、配置与工单变更\n',
    '### SQL 变更\n',
    table([...releaseFields.sql, '变更负责人', '检查负责人'], release.sql ?? [], ['', '']),
    '\n### 配置变更\n',
    '发布前与历史版本比对，确认只包含计划所列的新增、修改和删除。',
    '\n#### ConfigMap\n',
    table([...releaseFields.configmap, '变更负责人', '检查负责人'], release.configmap ?? [], ['', '']),
    '\n#### SCM\n',
    table([...releaseFields.scm, '变更负责人', '检查负责人'], release.scm ?? [], ['', '']),
    '\n### 工单变更\n',
    table([...releaseFields.tickets, '变更负责人', '检查负责人'], release.tickets ?? [], ['', '']),
    '\n## 三、发布前检查清单\n',
    riskText + (check ? `测试记录：${cell(check.path)}\n` : ''),
    table(['检查项', '注意事项', '结果', '负责人', '是否完成'], prerequisites, ['', '', '□']),
    '\n## 四、发布过程和可观测性\n',
    '安排预发、灰度、全量与回滚操作，发布后留出至少 30 分钟观察。灰度单机至少观察 15 分钟，关注灰度实例的流量、日志、响应时间与错误码。低流量时按发布计划触发验证流量。',
    table([...releaseFields.steps, '执行人', '完成'], steps, ['', '□']),
    '\n### 监控和回滚条件\n',
    table(releaseFields.monitoring, monitoring),
    '\n## 五、发布后巡检、反馈与优化\n',
    table([...releaseFields.followups, '跟进人', '是否完成'], followups, ['', '□']),
    '\n## 附录、紧急发布\n',
    '优先提前规划。紧急发布范围包括非 P0 窗口的 P0 变更、封网或锁定范围内的变更、周五至周末发布、P0 窗口的非 P0 级别发布和非 P0–P2 级别变更、未提前五天登记的重要窗口，以及不在周二或周三的海外站点发布。',
    '',
  ].join('\n\n')
}
