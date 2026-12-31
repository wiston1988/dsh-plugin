import { applicability, bindEvidence, checkEvidence, core, ids, dependencies, inputSchema, inputsFor, validateInputs } from './stage-inputs.js'
export { core, ids, dependencies } from './stage-inputs.js'
import { isProjectPath } from './verification.js'
import { join } from 'node:path'
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { isLightweight } from './lightweight.js'
import { WorkflowError } from './store.js'

// 五维权重和阶段成本参考 AWS AI-DLC 的 ars-priors.json。整数运算避免边界舍入误差。
const weights = { iae: 20, csu: 30, ve: 25, r: 15, ua: 10 }
const depths = ['minimal', 'standard', 'comprehensive']
const defaults = { express: core, bugfix: core, feature: ids, refactor: ['1.1','1.3','2.1',...core] }
const priors = {
  '1.1': [40, 'csu'], '1.2': [20, 've'], '1.3': [30, 'iae', 'ua'], '1.4': [30, 'iae'],
  '1.5': [40, 'csu', 'r'], '2.1': [40, 'csu'], '2.2': [40, 've', 'r'],
  '2.3': [40, 've', 'r'], '2.4': [40, 'csu', 'r'], '3.1': [50, 'r'],
}
const invalid = message => { throw new WorkflowError(message) }
const filled = value => typeof value === 'string' && value.trim() && value.length <= 1600
export function assessmentTemplate() {
  return { scores: Object.fromEntries(Object.keys(weights).map(key => [key, null])),
    evidence: Object.fromEntries(Object.keys(weights).map(key => [key, ''])),
    project: 'brownfield', authorization: '', rationale: '', add: [], skip: [], applicability: [], fold: [], reuse: [], critical: false }
}

export function assessmentSchema(spec, string) {
  const fields = type => spec(Object.fromEntries(Object.keys(weights).map(key => [key, type])), Object.keys(weights))
  const list = { type: 'array', items: { type: 'string', enum: ids } }
  return spec({ ...inputSchema(spec, string), scores: fields({ type: 'number', minimum: 0, maximum: 1 }), evidence: fields(string),
    project: { type: 'string', enum: ['greenfield', 'brownfield'] }, authorization: string, rationale: string,
    critical: { type: 'boolean' }, depth: { type: 'string', enum: depths }, add: list, skip: list,
    required: list, excluded: list, excludedPaths: { type: 'array', items: string }, scope: string, custom: { type: 'boolean' }, confirmRequirements: { type: 'boolean' },
  }, ['scores','evidence','project','rationale'])
}

export function assess(input) {
  if (!input || !filled(input.rationale) || !['greenfield','brownfield'].includes(input.project)) invalid('请提交五维风险评估、项目类型和编排理由。')
  let total = 0
  const high = []
  for (const [key, weight] of Object.entries(weights)) {
    const score = input.scores?.[key]
    if (!Number.isFinite(score) || score < 0 || score > 1 || Number(score.toFixed(2)) !== score ||
        !filled(input.evidence?.[key])) invalid(key + ' 需要 0 到 1 之间的评分（最多两位小数）和可核对的证据。')
    if (score >= 0.7) high.push(key)
    total += Math.round(score * 100) * weight
  }
  total = Math.round(total / 100)
  const requirements = high.some(k => ['iae','ua','r'].includes(k))
  const mandatory = [...core]
  if (requirements) mandatory.push('1.3')
  if (high.includes('csu') && input.project === 'brownfield') mandatory.push('1.1')
  const gates = {
    '1.3': requirements || total > 60 || total > 40 && !!input.confirmRequirements,
    '2.5': total > 40 || high.includes('csu') || high.includes('r'),
    '2.7': total > 60 || high.includes('ve') || high.includes('r'),
  }
  return { total, high, mandatory, gates }
}

function list(value = []) {
  if (!Array.isArray(value) || value.some(id => !ids.includes(id)) || new Set(value).size !== value.length) invalid('阶段编号必须有效且不重复。')
  return value
}
function closure(stages, provided = new Set()) {
  const selected = new Set(stages)
  for (const id of selected) for (const dep of dependencies[id] ?? []) if (!provided.has(dep)) selected.add(dep)
  return ids.filter(id => selected.has(id))
}
export function validateGrid(stages, mandatory = core, plan = {}) {
  list(stages)
  if (!stages || ids.filter(id => stages.includes(id)).join() !== stages.join() ||
      [...core,...mandatory].some(id => !stages.includes(id))) invalid('阶段顺序错误或缺少必选阶段。')
  validateInputs({ ...plan, stages }, mandatory)
}
const delta = (a, b) => ids.filter(id => a.includes(id) !== b.includes(id))
export function compose(route, input, { presets = [], named, current, workspace } = {}) {
  if (!Object.hasOwn(defaults, route)) invalid('请选择有效预设。')
  const risk = assess(input)
  if (input.excludedPaths !== undefined && (!Array.isArray(input.excludedPaths) ||
      input.excludedPaths.some(path => !isProjectPath(path)))) invalid('排除范围须为工作区相对路径。')
  if (input.critical) invalid('请先使用 clarifyCall 澄清关键业务决定。')
  if (named && input.scope && named !== input.scope) invalid('不能更换指定预设。')
  const requested = current ? current.named : named ?? input.scope
  const stock = { name: route, route, stages: defaults[route], depth: route === 'feature' ? 'standard' : 'minimal' }
  const choices = [stock, ...presets.filter(p => p.route === route)]
  const base = current ?? (requested ? choices.find(p => p.name === requested) : stock)
  if (!base) invalid('预设 ' + requested + ' 不存在、文件无效或与指定路线不匹配，请核对预设。')
  const depth = input.depth ?? base.depth
  if (!depths.includes(depth)) invalid('执行深度无效。')
  const brown = input.project === 'brownfield'
  const applicable = stages => stages.filter(id => brown || id !== '1.1')
  const decisions = applicability(input)
  const fold = structuredClone(input.fold ?? [])
  if (!Array.isArray(fold)) invalid('阶段折叠须为数组。')
  const reuse = bindEvidence(workspace, input)
  const provided = new Set([...fold,...reuse].map(row => row?.from))
  const excluded = list(input.excluded), required = list(input.required)
  const must = closure([...risk.mandatory, ...required], provided)
  const add = new Set(list(input.add)), skip = new Set([...list(input.skip), ...excluded, ...provided])
  // 适用性由模型结合任务事实判断。重评只应用明确提出的差异，不重跑初筛或预设匹配。
  if (!current) for (const [id, row] of decisions) {
    if (row.applies && !skip.has(id)) add.add(id)
    if (!row.applies && !must.includes(id)) skip.add(id)
  }
  if (!brown && (route === 'refactor' || must.includes('1.1') || add.has('1.1') || provided.has('1.1'))) invalid('新项目不能执行存量逆向或纯重构。')
  if ([...skip].some(id => add.has(id) || must.includes(id) || provided.has(id) && risk.gates[id])) invalid('不能同时增删阶段或跳过强制阶段及审批。')
  const screen = current ? [] : applicable(Object.entries(priors).filter(([, [cost,...keys]]) =>
    keys.some(key => Math.round(input.scores[key] * 100) > cost)).map(([id]) => id))
  const initial = applicable(base.stages)
  const proposed = closure([...[...initial, ...(!requested && !current ? screen : [])]
    .filter(id => !skip.has(id)), ...must, ...add], provided)
  if ([...skip].some(id => proposed.includes(id))) invalid('后续阶段仍依赖待跳过的阶段，请提供有效产出。')
  validateGrid(proposed, must, { fold, reuse })
  const candidates = current ? [] : choices.filter(p => (!requested || p.name === requested) && p.depth === depth)
    .map(p => ({ ...p, stages: applicable(p.stages) }))
    .filter(p => must.every(id => p.stages.includes(id)) && !p.stages.some(id => skip.has(id)) &&
      [...decisions.keys(), ...fold.map(row => row.into)].every(id => proposed.includes(id) === p.stages.includes(id)))
    .map(p => ({ ...p, difference: delta(proposed, p.stages) }))
    .sort((a,b) => a.difference.length - b.difference.length)
  const match = !current && !input.custom && !provided.size && candidates.find(p => p.difference.length <= (requested ? 0 : 1))
  const stages = match ? match.stages : proposed
  validateGrid(stages, must, { fold, reuse })
  const name = match ? match.name : base.name
  const custom = current ? current.custom || !!delta(current.stages, stages).length : !match || name !== route
  const manual = custom || route === 'feature' || risk.total > 40 || risk.high.length > 0
  const assessment = structuredClone(input)
  delete assessment.authorization
  const trimmed = requested && !current ? initial.filter(id => !stages.includes(id)) : []
  return { route, name, depth, stages, skipped: ids.filter(id => !stages.includes(id)), custom, manual,
    ...risk, mandatory: must, assessment, screen, folded: match?.difference ?? [],
    ...(current?.userAdded && { userAdded: current.userAdded }),
    ...(requested && { named: requested }), ...(trimmed.length && { trimmed }),
    ...(fold.length && { fold }), ...(reuse.length && { reuse }) }
}

export function planText(plan) {
  return [plan.assessment.rationale, '预设 ' + plan.name + (plan.custom ? '（定制）' : '') + ' · ' + plan.depth + ' · ARS ' + plan.total,
    ...Object.entries(weights).map(([key]) => key.toUpperCase() + ' ' + plan.assessment.scores[key] + ' ' + plan.assessment.evidence[key]),
    plan.assessment.excludedPaths?.length && '禁止修改 ' + plan.assessment.excludedPaths.join('、'),
    plan.trimmed?.length && '建议裁剪指定预设中的 ' + plan.trimmed.join('、') + '，须经确认',
    ...(plan.assessment.applicability ?? []).map(row => row.stage + (row.applies ? ' 适用 ' : ' 不适用 ') + row.reason),
    ...(plan.fold ?? []).map(row => row.from + ' → ' + row.into + ' 承接 ' + row.obligations.join('、') + '，' + row.reason),
    ...(plan.reuse ?? []).map(row => row.from + ' 复用 ' + row.path + '（' + row.scope + '）' + row.obligations.join('、') + '，' + row.reason),
    '执行 ' + plan.stages.join('、'), '跳过 ' + (plan.skipped.join('、') || '无'),
    '人工确认 ' + (plan.stages.filter(id => plan.gates[id]).join('、') || '无'),
    plan.folded.length ? '采用预设后调整 ' + plan.folded.join('、') : ''].filter(Boolean).join('\n')
}

const validName = name => typeof name === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(name) && !Object.hasOwn(defaults, name)
function scopeDir(workspace, create) {
  let path = workspace
  for (const part of ['aidlc','scopes']) {
    path = join(path, part)
    if (create && !lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) return
    if (!stat.isDirectory()) invalid('预设目录不能是文件或符号链接。')
  }
  return path
}
export function loadPresets(workspace, issues = [], logger = console) {
  const dir = scopeDir(workspace, false)
  if (!dir) return []
  const presets = []
  for (const file of readdirSync(dir).sort()) {
    const name = file.slice(0, -3)
    if (!file.endsWith('.md') || !validName(name)) continue
    try {
      const path = join(dir, file), stat = lstatSync(path)
      if (!stat.isFile() || stat.size > 16384) invalid('预设必须是大小不超过 16 KB 的普通文件，不能使用符号链接。')
      const data = readFileSync(path, 'utf8').match(/^\x60{3}json\s*\n([\s\S]*?)\r?\n\x60{3}\s*$/m)
      if (!data) invalid('缺少 JSON 代码块。')
      const { route, depth, stages } = JSON.parse(data[1])
      if (!Object.hasOwn(defaults, route) || !depths.includes(depth)) invalid('预设路线或深度无效。')
      validateGrid(stages)
      presets.push({ name, route, depth, stages })
    } catch (error) {
      logger.warn('读取项目预设失败 ' + file + '\n%s', error.stack ?? String(error))
      issues.push({ name, reason: error instanceof WorkflowError ? error.message : '无法读取或解析预设文件。' })
    }
  }
  return presets
}
export function savePreset(workspace, name, { route, depth, stages, fold = [], reuse = [] }) {
  if (fold.length || reuse.length) invalid('该计划依赖本任务的承接或证据，不能直接保存为独立预设。')
  if (!validName(name)) invalid('预设名称须以英文小写字母开头，仅含小写字母、数字、短横线，不能与内置预设重名。')
  validateGrid(stages)
  const path = join(scopeDir(workspace, true), name + '.md')
  writeFileSync(path, '# ' + name + '\n\n```json\n' + JSON.stringify({ route, depth, stages }) + '\n```\n', { flag: 'wx' })
  return 'aidlc/scopes/' + name + '.md'
}

// 只有新发现的强制输入或已错过的人工审批才转交恢复，普通评分波动不回退。
export function priorRiskGaps(task, assessment) {
  const risk = assess(assessment)
  const previous = task.plan
  const active = previous.stages[task.index]
  if (assessment.project !== previous.assessment.project || assessment.critical) invalid('请保留项目类型，先澄清关键问题。')
  return ids.filter(id => id < active && (
    risk.mandatory.includes(id) && (!previous.stages.includes(id) ||
      task.history?.findLast(event => event.type === '阶段完成' && event.stage === id)?.skipped) ||
    previous.stages.includes(id) && risk.gates[id] && !previous.gates[id]))
}

// 重评从生效矩阵出发。已越过的空位、跳过记录和当前阶段一并冻结。
export function revisePlan(task, assessment, workspace) {
  const previous = task.plan
  const active = previous.stages[task.index]
  checkEvidence(workspace, previous)
  if (assessment?.project !== previous.assessment.project || assessment.depth && assessment.depth !== previous.depth ||
      assessment.scope && assessment.scope !== previous.name) invalid('重新编排须保留原项目类型、预设和执行深度。')
  const frozen = id => id <= active || task.retained?.includes(id)
  if ([...list(assessment.skip), ...list(assessment.add)].some(frozen)) invalid('不能调整当前、已经完成或已越过的阶段。')
  const input = { ...assessment, depth: previous.depth,
    applicability: previous.assessment.applicability ?? [], excludedPaths: previous.assessment.excludedPaths ?? [],
    fold: assessment.fold ?? previous.fold ?? [], reuse: assessment.reuse ?? previous.assessment.reuse ?? [],
    excluded: [...new Set([...(previous.assessment.excluded ?? []), ...list(assessment.excluded)])],
    required: [...new Set([...(previous.assessment.required ?? []), ...list(assessment.required)])] }
  const plan = compose(task.route, input, { current: previous, workspace })
  const add = plan.stages.filter(id => !previous.stages.includes(id))
  const skip = previous.stages.filter(id => !plan.stages.includes(id))
  const skipped = id => task.history?.findLast(event => event.type === '阶段完成' && event.stage === id)?.skipped
  if ([...add,...skip].some(frozen) || plan.mandatory.some(id => frozen(id) && skipped(id)) ||
      previous.stages.some(id => id < active && plan.gates[id] && !previous.gates[id])) {
    invalid('新增约束影响已越过的阶段，请先用 signal_change 定向恢复。')
  }
  if (task.backfill?.some(id => skip.includes(id))) invalid('不能移除尚需补做的阶段。')
  const assignments = p => [...(p.fold ?? []), ...(p.reuse ?? [])]
  const locked = p => assignments(p).filter(row => frozen(row.from) || row.into && frozen(row.into))
  if (JSON.stringify(locked(plan)) !== JSON.stringify(locked(previous))) invalid('不能改写已生效的承接或复用证据。')
  // 保留已经获得或尚待取得的审批，以及变更恢复要求的人工核验。
  for (const id of Object.keys(previous.gates)) {
    if (frozen(id) && previous.gates[id] || task.scopeChange && id === '2.5') plan.gates[id] = true
  }
  const gates = plan.stages.filter(id => plan.gates[id] !== previous.gates[id])
  const changed = !!(add.length || skip.length || gates.length || delta(plan.mandatory, previous.mandatory).length ||
    JSON.stringify(assignments(plan)) !== JSON.stringify(assignments(previous)))
  // 追加发布阶段不改变已经开始的编码计划格式或实施方式。
  if (active >= '2.5') plan.lightExecution = isLightweight(task)
  return { plan, add, skip, gates, changed, reopen: [] }
}

// 变更恢复不运行风险评分初筛。只补做失效的输入及其受影响的下游工作。
export function recoverPlan(task, change, workspace, reuse) {
  const previous = task.plan
  const active = previous.stages[task.index]
  const targets = { dependency: '1.7', behavior: '1.3', assumption: '1.3', risk: '1.3',
    acceptance: '2.5', scope: '2.5', narrow: '2.5', expand: '2.5', evidence: '2.5' }
  if (!Object.hasOwn(targets, change)) invalid('请说明需要恢复的变更类型。')
  const review = task.recoveryAssessment
  const required = new Set(review ? priorRiskGaps(task, review) : [targets[change]])
  for (const type of task.additionalChanges ?? []) required.add(targets[type])
  for (const id of task.blockedRisk?.mandatory ?? []) required.add(id)
  const evidence = reuse ?? previous.assessment.reuse ?? []
  if (!Array.isArray(evidence)) invalid('请提供复核后的证据。')
  for (const row of previous.reuse ?? []) {
    if (!evidence.some(item => item?.from === row.from)) required.add(row.from)
  }
  if (evidence.some(row => !previous.reuse?.some(old => old.from === row?.from))) invalid('恢复时只能复核原有证据。')
  const retain = row => !required.has(row.from)
  const input = { ...previous.assessment, ...review, add: [...required], skip: [], depth: previous.depth,
    fold: (previous.fold ?? []).filter(retain), reuse: evidence.filter(retain) }
  const plan = compose(task.route, input, { current: previous, workspace })
  const add = plan.stages.filter(id => !previous.stages.includes(id))
  const affected = new Set([...required,...add])
  for (const row of previous.reuse ?? []) {
    if (change === 'evidence' || !plan.reuse?.some(item => item.sha256 === row.sha256 && item.scope === row.scope)) affected.add(row.from)
  }
  for (const id of plan.stages) {
    if (inputsFor(id).some(input => affected.has(input)) || id === '2.5') affected.add(id)
  }
  const reopen = plan.stages.filter(id => affected.has(id) && (id <= active || task.retained?.includes(id)))
  plan.gates['2.5'] = true
  if (change === 'risk' && !review || task.additionalChanges?.includes('risk')) plan.gates['1.3'] = plan.gates['2.7'] = true
  for (const id of task.blockedRisk?.gates ?? []) plan.gates[id] = true
  for (const id of Object.keys(previous.gates)) if (previous.gates[id]) plan.gates[id] = true
  const gates = plan.stages.filter(id => plan.gates[id] !== previous.gates[id])
  return { plan, add, skip: [], gates, changed: true, reopen, required: [...required] }
}

export function applyRevision(task, revision) {
  const { plan, reopen } = revision
  const active = task.plan.stages[task.index]
  const retained = [...task.plan.stages.slice(0,task.index), ...(task.retained ?? [])].filter(id => !reopen.includes(id))
  task.plan = plan
  task.backfill = [...new Set([...(task.backfill ?? []), ...reopen, ...(revision.required ?? [])])]
  task.index = plan.stages.indexOf(reopen[0] ?? active)
  task.retained = retained.filter(id => id > plan.stages[task.index])
  for (const id of reopen) {
    delete task.artifacts[id]
    if (task.stageLeads) delete task.stageLeads[id]
    if (task.reverseReports) delete task.reverseReports[id]
  }
  if (reopen.length) delete task.pending
  if (reopen.includes('1.3')) {
    delete task.expressDecisions
    delete task.requirementsFeedback
    delete task.domainBindings
    delete task.testDecisions
  }
  if (reopen.includes('1.6')) delete task.units
  if (reopen.includes('2.5')) {
    if (!plan.stages.includes('1.3')) delete task.testDecisions
    for (const key of ['sourceBaseline','unitScopes','implementation','planDigest','verification','acceptedVerification',
      'repairInProgress','repair','requiredReruns','preparation','risk','codingFeedback','codingDone','fixEvidence','implementationSource','cycles','diagnosis','refactorBaseline','refactorStarted','testRisk']) delete task[key]
    for (const unit of task.units ?? []) {
      delete unit.completion
      delete unit.verification
      delete unit.skipped
    }
  }
}
