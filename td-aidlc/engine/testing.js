import { isLightweight, usesTdd } from './lightweight.js'
import { digest, WorkflowError } from './store.js'

const lines = value => Array.isArray(value) ? value : (value ?? '').split(/[；;\n]/u).map(item => item.trim()).filter(Boolean)
const filled = value => typeof value === 'string' && value.trim().length > 1 && value.length <= 600 &&
  !/^(?:无|暂无|略|待定|不适用|TODO|TBD|N\/A|[.…—-]+)$/iu.test(value.trim())

export const singlePass = check => ['regression', 'resource'].includes(check.kind)
export const validSignal = value => filled(value) && !/[\r\n]|^(?:断言失败|AssertionError|ERR_ASSERTION|AssertionFailed|Expected|FAIL)(?:$|\s*[：:])|\s或\s|['"’”]或['"‘“]/iu.test(value.trim())
export const testSeams = task => lines(task.testDecisions?.测试入口)

export function acceptanceFor(task, unit) {
  return unit?.acceptance ?? lines(task.testDecisions?.可观察结果)
}

export function requiresTdd(text) {
  return /(?:^|[\s，。；：:、]|采用|使用|启用|执行|遵循|按|按照|要求)(?:TDD\b|TDD(?=[\u4e00-\u9fff])|测试驱动开发)/imu.test(
    text.replace(/(?:不|无需|禁止|未|关闭|取消|跳过)\s*(?:采用|使用|启用|执行|按)?\s*(?:TDD|测试驱动开发)/giu, ''))
}

// 只引用已审批的原文。普通检查可以覆盖多项，红绿循环必须逐项执行。
export function testingPlan(input, task, checks, problem, validPath) {
  const tdd = usesTdd(task, input)
  if (input.tdd !== undefined && typeof input.tdd !== 'boolean') problem('tdd', 'tdd 必须是布尔值。')
  if ((task.tddRequired || requiresTdd(task.request ?? '')) && !tdd) problem('tdd', '已要求 TDD，请设置 implementation.tdd=true 并逐项安排红绿循环。')
  if (task.route === 'refactor' && tdd) problem('tdd', '纯重构先验证旧行为，不使用新增行为的红灯循环。')
  const options = { tdd }
  if (task.route === 'express' && !tdd) {
    if (!filled(input.nonBehaviorReason)) problem('nonBehaviorReason', '快速路线默认 TDD，仅非行为变更可设置 tdd=false 并填写具体理由 nonBehaviorReason。')
    else options.nonBehaviorReason = input.nonBehaviorReason.trim()
  } else if (input.nonBehaviorReason !== undefined) {
    problem('nonBehaviorReason', '只有快速路线的非行为变更可在 tdd=false 时填写 nonBehaviorReason。')
  }
  const seams = testSeams(task)
  const targets = task.units?.length ? task.units : [undefined]
  const commands = new Set()
  for (const [i, check] of checks.entries()) {
    const row = input.checks[i]
    const key = 'checks.' + (check.unitId ?? '') + '.' + check.id + '.'
    if (singlePass(row)) {
      if (!check.command || !row.acceptance?.length) problem(key + 'kind', check.id + ' 回归和资源验证须有可执行命令及验收条件。')
      check.kind = row.kind
    } else if (row.kind !== undefined && row.kind !== 'behavior') {
      if (!['typecheck', 'suite', 'build'].includes(row.kind) || !check.command || check.unitId || row.acceptance !== undefined) {
        problem(key + 'kind', check.id + ' 类型检查、构建和全量回归须使用独立的全局可执行命令，请移除 unitId 和 acceptance。')
      } else check.kind = row.kind
      continue
    }
    if (row.kind === 'behavior' && !row.acceptance?.length) problem(key + 'acceptance', check.id + ' 请指定行为验收条件。')
    if (row?.acceptance === undefined) continue
    const unit = task.units?.find(item => item.id === check.unitId)
    const approved = acceptanceFor(task, unit)
    if ((task.units?.length && !unit) || !Array.isArray(row.acceptance) || !row.acceptance.length ||
      row.acceptance.some(item => !approved.includes(item)) || new Set(row.acceptance).size !== row.acceptance.length) {
      problem(key + 'acceptance', check.id + ' 的 acceptance 请逐项引用本单元验收原文，未拆单时引用已确认的可观察结果。')
      continue
    }
    check.acceptance = row.acceptance
    if (task.route === 'refactor') {
      if (!check.command || !validPath(row.testPath)) problem(key + 'testPath', '重构验收项须提供可执行命令及行为基线测试文件 testPath。')
      else check.testPath = row.testPath
    }
    if (singlePass(check)) {
      if (row.testPath !== undefined && row.testPath !== '') {
        if (!validPath(row.testPath)) problem(key + 'testPath', check.id + ' 测试路径无效。')
        else check.testPath = row.testPath
      }
      if (filled(row.expected)) check.expected = row.expected.trim()
      if (filled(row.seam)) check.seam = row.seam.trim()
      continue
    }
    if (!tdd) continue
    const command = JSON.stringify([check.cwd, check.command])
    if (row.acceptance.length !== 1 || !check.command || commands.has(command)) {
      problem(key + 'command', check.id + ' 每个 TDD 行为须有唯一的定向测试命令和一项验收。')
    }
    commands.add(command)
    if (!seams.includes(row.seam)) problem(key + 'seam', check.id + ' 的 seam 必须是需求已确认的一个测试入口。可选原文为 ' + JSON.stringify(seams))
    if (!validPath(row.testPath) || row.testPath.startsWith('.aidlc/') || /(?:^|\/)build(?:[-_.]\w+)*\.(?:sh|cmd|bat|ps1)$/iu.test(row.testPath)) {
      problem(key + 'testPath', check.id + ' 请填写实际测试文件 testPath，不能使用构建脚本。')
    }
    if (!filled(row.expected)) problem(key + 'expected', check.id + ' 请填写独立预期依据 expected。')
    if (!validSignal(row.redSignal)) problem(key + 'redSignal', check.id + ' redSignal 必须是失败断言实际输出的单一标记，例如 HISTORY_MISSING，省略解释性前缀和多个候选。')
    if (!filled(row.mockSource)) problem(key + 'mockSource', check.id + ' 请用 mockSource 填写替身契约依据或说明使用真实依赖。')
    for (const field of ['seam', 'testPath', 'expected', 'redSignal', 'mockSource']) {
      if (row[field] !== undefined) check[field] = row[field]
    }
  }
  for (const check of checks) {
    if (['build', 'typecheck', 'suite'].includes(check.kind) && (input.reproductionCheckId === check.id || input.diagnosis?.originalCheckId === check.id)) {
      problem('reproductionCheckId', '类型检查和最终全量回归不能作为缺陷复现命令。')
    }
  }
  for (const unit of targets) {
    const items = acceptanceFor(task, unit)
    if (!items.length || new Set(items).size !== items.length) problem('acceptance', '请在需求或单元中明确不重复的验收项。')
    for (const item of items) {
      const matches = checks.filter(c => c.unitId === unit?.id && c.acceptance?.includes(item))
      if (!matches.length || (tdd && matches.length !== 1)) {
        problem('acceptance.' + (unit?.id ?? 'task'), (unit?.id ?? '任务') + ' 请逐项映射验收条件到检查 acceptance，TDD 每项仅一次：' + item)
      }
    }
  }
  for (const [kind, name] of [['typecheck', '类型检查'], ['suite', '全量回归']]) {
    const field = kind + 'Gap'
    if (!checks.some(check => check.kind === kind)) {
      if (isLightweight(task) && !tdd && !input[field]) continue
      if (!filled(input[field])) problem(field, '请安排 ' + name + '（kind=' + kind + '），不适用时用 ' + field + ' 说明具体原因。')
      else options[field] = input[field].trim()
    }
  }
  return options
}

export function testingSummary(plan) {
  if (plan?.tdd === undefined) return ''
  return [plan.tdd ? '新增或改变行为逐项先红后绿，回归与资源检查直接验证' : '按团队约定实施',
    plan.typecheckGap && '类型检查缺口：' + plan.typecheckGap, plan.suiteGap && '全量回归缺口：' + plan.suiteGap,
    ...plan.checks.filter(c => c.acceptance).map(c => [c.unitId, c.acceptance.join('、'), c.id,
      c.kind, c.seam, c.testPath, c.expected, c.redSignal, c.mockSource].filter(Boolean).join(' · '))].filter(Boolean).join('\n')
}

export function coverageReport(task, evidence) {
  const lines = []
  for (const check of task.implementation.checks) {
    if (!check.acceptance) continue
    const cycle = task.cycles?.find(entry => entry.id === check.id)
    const run = evidence.find(entry => entry.id === check.id)
    const status = !run || run.current === false ? '未验证' : ({ passed: '通过', failed: '失败', unverified: '未验证' })[run.outcome]
    for (const item of check.acceptance) {
      lines.push('- ' + [check.unitId, item, check.seam, check.target, check.id,
        cycle?.verified ? (cycle.revision ? '已核实原行为 ' : check.kind === 'resource' ? '资源验证 ' : '回归验证 ') + cycle.verified.callId
          : cycle && '红 ' + cycle.red.callId + ' → 绿 ' + cycle.green.callId, status, run?.callId].filter(Boolean).join(' · '))
    }
  }
  return lines.length ? '\n## 逐项验收证据\n\n' + lines.join('\n') + '\n' : ''
}

export function requireCycles(task, id, cycles = task.cycles) {
  if (!task.implementation?.tdd) return
  for (const check of task.implementation.checks.filter(c => c.acceptance && (!id || (c.unitId ?? 'task') === id))) {
    const cycle = cycles?.find(entry => entry.id === check.id)
    // 局部补批工程命令可以改变计划摘要，验收项自身必须与取证时完全一致。
    if (cycle?.fingerprint !== digest(JSON.stringify(check))) throw new WorkflowError(check.id + ' 缺少当前验收项的执行证据。')
    if (singlePass(check) || cycle?.revision?.kind === 'regression') {
      const proof = cycle?.verified
      if (!cycle?.done || !proof?.valid || proof.exitCode !== 0 || !proof.callId || proof.command !== check.command ||
        proof.id !== check.id || !proof.stable || !proof.plan ||
        proof.phase !== (singlePass(check) ? check.kind : 'regression') || JSON.stringify(cycle.acceptances) !== JSON.stringify(check.acceptance) ||
        (!singlePass(check) && (!cycle.revision.evidence || !cycle.revision.callId || proof.callId === cycle.revision.callId))) {
        throw new WorkflowError(check.id + ' 缺少回归或资源验证证据。')
      }
      continue
    }
    if (!cycle?.done || !cycle.red?.valid || !cycle.green?.valid || cycle.red.command !== check.command ||
      !cycle.red.stable || !cycle.green.stable || !cycle.red.callId || !cycle.green.callId || !cycle.red.plan ||
      cycle.red.id !== check.id || cycle.green.id !== check.id || cycle.red.phase !== 'red' || cycle.green.phase !== 'green' ||
      cycle.green.command !== check.command || cycle.acceptance !== check.acceptance[0] || cycle.seam !== check.seam ||
      cycle.red.cwd !== cycle.green.cwd || cycle.red.plan !== cycle.green.plan || cycle.red.source === cycle.green.source ||
      cycle.red.callId === cycle.green.callId || !cycle.red.exitCode || cycle.green.exitCode !== 0) {
      throw new WorkflowError(check.id + ' 缺少对应的 TDD 先红后绿证据，请完成该项再继续。')
    }
  }
}
