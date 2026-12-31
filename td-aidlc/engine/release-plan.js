import { isLightweight } from './lightweight.js'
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

const configColumns = ['服务或应用', '机房', '环境', '操作（新增/删除/修改）', '配置键', '变更说明（敏感值仅写引用）']

export const releaseFields = {
  applications: ['应用', '变更内容', '类型（功能/缺陷）', '上下游影响', '备注'],
  sql: ['环境', '脚本说明', '脚本或仓库路径'],
  configReview: ['服务或应用', '核对依据（配置入口或部署清单路径）', '环境变量变更键（逗号分隔或无）', 'SCM 变更键（逗号分隔或无）'],
  environment: configColumns,
  scm: configColumns,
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
  const riskLabel = isLightweight(task) && risk?.outcome === 'unverified' ? '待补验的' : '已接受的'
  const riskText = risk
    ? `- ${riskLabel}${risk.outcome === 'failed' ? '失败项' : '未验证项'}：${cell(risk.summary)}\n`
      + (risk.outcome === 'failed' ? (risk.checks ?? []).filter(check => check.outcome === 'failed')
        .map(check => `- 失败目标 ${cell(check.id)} · ${cell(check.target)} · ${cell(check.callId ?? '')}\n`).join('') : '')
      + `- 发布前补验：${cell(risk.followUp)}\n`
    : ''
  const requirement = isLightweight(task)
    ? (task.route === 'bugfix' ? 'bugfix-report.md' : 'requirements.md')
    : task.artifacts['1.3']?.find(file => file.path.endsWith('/requirements.md'))?.path
  const check = isLightweight(task) ? { path: 'test-results.md' } : task.artifacts['2.7']?.find(file => file.path.endsWith('/test-results.md'))
  return [
    '# 发布计划',
    `\n**任务** ${cell(task.title)}\n`,
    '发布目标为主动发现问题并快速止损。准备五分钟内可执行的回滚方案，发布后按第 1、5、30 分钟观察。',
    '发布前一天同步发布大群。P0、P1、P2 应用及影响客户的发布，开始和结束时在对应钉钉群通知运营。P0 应用也应通知客户。',
    '\n## 一、需求变更及影响\n',
    `需求文档或链接：${cell(release.requirement ?? requirement ?? '')}`,
    '列全前后端应用和变更范围，按计划发布。',
    table([...changeHeaders, '开发人员'], changes, ['']),
    '\n## 二、SQL 与配置变更\n',
    '### SQL 变更\n',
    table([...releaseFields.sql, '变更负责人', '检查负责人'], release.sql ?? [], ['', '']),
    '\n### 配置变更\n',
    '按服务或应用核对配置入口与部署清单。每行只写一个键，修改时说明变更前后差异，敏感值仅写引用。',
    table(releaseFields.configReview, release.configReview ?? []),
    ...['environment', 'scm'].flatMap(key => [
      key === 'environment' ? '\n#### 环境变量\n' : '\n#### SCM\n',
      release[key]?.length
        ? table([...configColumns, '变更负责人', '检查负责人'], [...release[key]].sort(([a], [b]) => a.localeCompare(b)), ['', ''])
        : '无变更',
    ]),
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

// 用配置入口盘点得到的键核对发布明细，同一键可在不同环境执行不同操作。
export function configurationIssues(release = {}) {
  const issues = []
  const apps = new Set((release.applications ?? []).map(([app]) => app?.trim()))
  if (!apps.size || apps.has('') || apps.has(undefined)) issues.push('请在 release.applications 列出每个独立发布的应用。')
  const reviews = new Map()
  for (const row of release.configReview ?? []) {
    const [app, source, environment, scm] = row.map(value => value.trim())
    if (!apps.has(app) || !source || !environment || !scm || reviews.has(app)) {
      issues.push('release.configReview 请为每个已列应用填写一次核对依据和两类变更键，无变更填无。')
      continue
    }
    reviews.set(app, { environment, scm })
  }
  for (const app of apps) {
    if (app && !reviews.has(app)) issues.push(`release.configReview 缺少 ${app} 的配置核对记录。`)
  }
  for (const key of ['environment', 'scm']) {
    const expected = new Map()
    for (const [app, review] of reviews) {
      const keys = review[key] === '无' ? [] : review[key].split(/[,，、]/u).map(name => name.trim())
      expected.set(app, new Set(keys))
    }
    const seen = new Set()
    const covered = new Map()
    for (const row of release[key] ?? []) {
      const [app, dc, env, action, name, detail] = row.map(value => value.trim())
      if (!app || !dc || !env || !['新增', '删除', '修改'].includes(action) || !name || !detail
        || /[\s,，、；;=]/u.test(name) || (key === 'environment' && !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name))) {
        issues.push(`release.${key} 须逐行填写服务或应用、机房、环境、操作（新增/删除/修改）、单个配置键和变更说明。`)
        continue
      }
      if (!expected.get(app)?.has(name)) issues.push(`release.${key} 的 ${app} / ${name} 与配置核对记录不符，请检查应用和来源。`)
      const id = JSON.stringify([app, dc, env, name])
      if (seen.has(id)) issues.push(`release.${key} 重复配置：${app} / ${dc} / ${env} / ${name}。`)
      seen.add(id)
      if (!covered.has(app)) covered.set(app, new Set())
      covered.get(app).add(name)
    }
    for (const [app, names] of expected) {
      for (const name of names) {
        if (!covered.get(app)?.has(name)) issues.push(`release.${key} 缺少 ${app} 的配置明细：${name}。`)
      }
    }
  }
  return issues
}
