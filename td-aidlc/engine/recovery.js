import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { digest } from './store.js'
import { stageOf } from './workflow.js'

// 运行记录只参与防循环，不承载任何审批权限，也不改变任务修订。
export function refusalStore(ctx) {
  const directory = join(ctx.profileContext.dir, 'td-aidlc', 'recovery')
  const cache = new Map()
  function path(key) { return join(directory, digest(key) + '.json') }
  function save(key, record) {
    if (record) cache.set(key, record)
    else cache.delete(key)
    try {
      if (!record) return rmSync(path(key), { force: true })
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      const tmp = path(key) + '.' + randomUUID()
      writeFileSync(tmp, JSON.stringify(record), { mode: 0o600, flag: 'wx' })
      renameSync(tmp, path(key))
    } catch (error) {
      ctx.logger.warn('保存拒绝记录失败，继续使用内存记录\n%s', error.stack)
    }
  }
  return {
    get(key) {
      if (!cache.has(key) && existsSync(path(key))) {
        try {
          const record = JSON.parse(readFileSync(path(key), 'utf8'))
          if ([1, 2].includes(record?.count) && Array.isArray(record.targets) && Array.isArray(record.repeated)
            && record.targets.every(item => typeof item?.identity === 'string' && typeof item.signature === 'string')) {
            cache.set(key, record)
          }
        } catch (error) {
          ctx.logger.warn('恢复拒绝记录失败\n%s', error.stack)
        }
      }
      return cache.get(key)
    },
    set: save,
    delete(key) { save(key, undefined) },
  }
}

function classify(message, key, report) {
  const file = report.files?.find(name => message.startsWith(name))
  if (key?.startsWith('implementation.')) return ['plan_field', key, '按提示修正对应计划字段，保留其他验证目标和文件边界。']
  if (key?.startsWith('quality.')) return ['quality_check', key, '读取检查输出，修复阻断项后重新验证。']
  if (key?.startsWith('review.')) return ['review_finding', key, '按评审建议核对事实、修改对应产物并重新送审。']
  if (message.startsWith('缺少本阶段产物')) return ['missing_artifact', message.slice('缺少本阶段产物：'.length), '按当前阶段模板补齐缺少的文件，不覆盖已有内容。']
  if (/仍未解决|处理未决事项/u.test(message)) return ['interview_open', file, '核对访谈原答；只有缺少业务结论时才询问用户，不能代填答案。']
  if (file) return ['artifact_invalid', file, '读取对应文件和阶段模板，按提示修正内容。']
  if (/analyze_reverse|discover_practices|派发.*单元|派发开发子代理/u.test(message)) {
    return ['stage_prerequisite', 'stage', '先查询当前阶段，执行缺少的负责人或开发单元调用，再提交。']
  }
  if (report.outcome === 'skip') return ['skip_reason', 'reason', '补充当前阶段不适用的事实依据，再提交跳过理由。']
  if (/summary/u.test(message)) return ['missing_summary', 'summary', '根据实际完成内容填写阶段说明。']
  if (/人工回退|请先用 rewind/u.test(message)) return ['scope_decision', 'scope', '请用户决定是否回退编码计划并重新审批。']
  if (/release|发布计划/u.test(message)) return ['release_field', 'release', '核对发布清单和验证记录，补齐提示中的发布字段。']
  return ['submission_invalid', key ?? digest(message).slice(0, 16), '按反馈核对当前阶段要求，修正后重新提交。']
}

// 只建议移除重复声明，绝不合成新的命令、放宽路径范围或替代审批。
function correctedPlan(report, remedies) {
  const input = report.input?.implementation
  if (!input || !Array.isArray(input.checks) || !remedies.every(item => item.code === 'plan_field')) return
  const plan = { ...input }
  const remove = new Set()
  for (const { target } of remedies) {
    if (target === 'implementation.unitPaths' && Array.isArray(input.unitPaths) && !report.task.units?.some(unit => !unit.completion)) {
      delete plan.unitPaths
      continue
    }
    const match = /^implementation\.writeCommands\.(\d+)\.paths\.scope$/u.exec(target)
    if (!match) return
    const entry = input.writeCommands?.[Number(match[1])]
    if (typeof entry?.command !== 'string' || !entry.command.trim()) return
    const commands = input.checks.filter(check => (check?.cwd ?? '.') === (entry.cwd ?? '.'))
      .map(check => typeof check?.command === 'string' && check.command.trim()).filter(Boolean)
    if (!commands.includes(entry.command.trim()) && commands.join(' && ') !== entry.command.trim()) return
    remove.add(Number(match[1]))
  }
  if (remove.size) {
    plan.writeCommands = input.writeCommands.filter((_, index) => !remove.has(index))
    if (!plan.writeCommands.length) delete plan.writeCommands
  }
  return plan
}

export function recordCorrection(previous, report, result) {
  const { task, outcome, fingerprints = {} } = report
  const stage = stageOf(task)
  const gate = report.blocking ? 'review' : result.issueKeys?.some(key => key?.startsWith('quality.')) ? 'quality' : 'preflight'
  // 预检失败没有实际重跑评审，不能消除之前的评审拒绝。通过某层后才清除这一层的问题。
  const later = gate === 'preflight' ? ['review', 'quality'] : gate === 'review' ? ['quality'] : []
  const pending = previous?.targets.filter(item => later.includes(item.gate)) ?? []
  const priorTargets = new Map(previous?.targets.map(item => [item.identity, item]))
  const targets = new Map()
  const repeated = []
  const repeatedCodes = new Set()
  const remedies = result.issues.map((message, index) => {
    const [code, target, instruction] = classify(message, result.issueKeys?.[index], report)
    // 第一层按操作与目标区分。改摘要、查状态、修改其他文件均不影响当前目标。
    const identity = digest(JSON.stringify([task.id, stage.id, outcome, code, target]))
    const prior = priorTargets.get(identity)
    // 第二层只取本次校验实际读取的相关资源，不以整份请求或随机评审措辞计数。
    const resources = Object.entries(fingerprints).filter(([name]) => target === name || target?.endsWith('/' + name)
      || target === 'review.' + name)
    if (code === 'plan_field') {
      const input = report.input?.implementation ?? {}
      const check = /^implementation\.checks\.([^.]*?)\.([^.]+)\.([^.]+)$/u.exec(target)
      if (check) {
        const [, unit, id, field] = check
        const row = field === 'id' ? input.checks?.[Number(id)] :
          input.checks?.find(item => item?.id === id && (item.unitId ?? '') === unit)
        const value = field === 'kind' ? [row?.kind, row?.unitId, row?.acceptance, row?.command]
          : field === 'command' ? [row?.command, row?.cwd, row?.acceptance] : row?.[field]
        resources.push([field, digest(JSON.stringify(value ?? null))])
      } else if (target.startsWith('implementation.acceptance.')) {
        resources.push(['验收映射', digest(JSON.stringify(input.checks?.map(c => [c?.unitId, c?.acceptance]) ?? []))])
      } else if (/^implementation\.(typecheck|suite)Gap$/u.test(target)) {
        const field = target.slice('implementation.'.length)
        resources.push([field, digest(JSON.stringify([input[field], input.checks?.filter(c => c?.kind === field.slice(0, -3))]))])
      } else if (target.split('.').length === 2) {
        resources.push([target, digest(JSON.stringify(input[target.split('.')[1]] ?? null))])
      }
    }
    const writeScope = /^implementation\.writeCommands\.(\d+)\.paths\.scope$/u.exec(target)
    if (writeScope) {
      const input = report.input.implementation
      const paths = input.writeCommands[Number(writeScope[1])].paths
      if (Array.isArray(paths)) resources.push(['paths', digest(JSON.stringify([...paths].sort()))])
    }
    if (code === 'review_finding' && !resources.length) resources.push(['source', report.source])
    if (code === 'release_field') resources.push(['release', digest(JSON.stringify(report.input.release ?? null))])
    const signature = digest(JSON.stringify([identity, task.planDigest, task.repairInProgress, resources,
      code === 'quality_check' ? report.source : undefined]))
    const count = prior?.signature === signature ? prior.count + 1 : 1
    if (count >= 2) {
      repeated.push(message)
      repeatedCodes.add(code)
    }
    targets.set(identity, { gate, identity, signature, count })
    return { code, target: target?.slice(0, 300), instruction, interaction: code === 'scope_decision' ? 'user' : 'agent' }
  })
  const count = repeated.length ? 2 : 1
  const codes = [...repeatedCodes]
  const reason = {
    plan_field: '编码计划中的文件范围或验证参数仍未通过检查。',
    interview_open: '需求中仍有未确认的业务问题。',
    review_finding: '独立评审指出的问题仍未解决。',
    quality_check: '项目质量检查仍未通过。',
    stage_prerequisite: '本阶段的前置工作尚未完成。',
    skip_reason: '仍缺少跳过这个阶段的依据。',
    missing_summary: '阶段说明仍不完整。',
    missing_artifact: '本阶段所需的文档仍未齐全。',
    artifact_invalid: '本阶段的文档仍未通过校验。',
  }[codes[0]] ?? '本阶段仍有未解决的问题。'
  const record = { count, targets: [...pending, ...targets.values()], codes, reason,
    repeated: repeated.slice(0, 8).map(item => item.slice(0, 300)) }
  const plan = correctedPlan(report, remedies)
  const human = remedies.some(item => item.interaction === 'user')
  const recovery = { interaction: human ? 'user' : 'agent', remedies: remedies.slice(0, 12),
    notice: human ? '实施范围需要重新确认，请决定是否调整原计划。'
      : plan ? '验证目标已保留，已整理可重新校验的计划参数。' : remedies[0].instruction }
  if (human) recovery.options = ['调整计划并重新审批', '保留原范围']
  if (count === 1) record.recovery = { ...recovery }
  return { record, recovery, plan }
}
