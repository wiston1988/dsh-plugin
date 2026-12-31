import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { digest, WorkflowError } from './store.js'
import { singlePass, validSignal } from './testing.js'
import { sourceSnapshot } from './verification.js'

const fileAt = (snapshot, path) => snapshot.records.find(([name]) => name === path)?.[1]
const outside = (snapshot, paths) => digest(JSON.stringify([snapshot.configuration, snapshot.records.filter(([name]) => !paths.includes(name))]))
const unchanged = (left, right) => JSON.stringify(left) === JSON.stringify(right)
const assertion = /AssertionError|ERR_ASSERTION|AssertionFailed|assertion failed|Expected[: ]|expect\(|^E +assert |--- FAIL:|断言失败[：:]/imu
export const noTests = /no tests? (?:found|ran|to run)|^(?:#|ℹ)?\s*tests\s+0\s*$|^\s*0 passing\b|tests run:\s*0\b|^collected 0 items\b/imu
const environment = /MODULE_NOT_FOUND|Cannot find module|command not found|Cannot find package|ModuleNotFoundError|command failed with ENOENT/iu

function matchesAssertion(text, marker) {
  const lines = text.split(/\r?\n/u)
  return lines.some((line, i) => assertion.test(line) && (line.includes(marker) ||
    /(?:AssertionError|AssertionFailed|断言失败)\s*[:：]?\s*$/iu.test(line) && lines[i + 1]?.trimStart().startsWith(marker)))
}

function failureFor(run, phase, text, marker, stable) {
  if (!stable || !run.callId) return '证据失效'
  if (run.cause === 'sandbox') return '沙箱阻塞'
  if (run.exitCode == null || run.cause === 'environment' || environment.test(text)) return '环境或命令错误'
  if (noTests.test(text)) return '未执行测试'
  if (phase !== 'red') return run.exitCode === 0 ? undefined : '验证未通过'
  if (run.exitCode === 0) return '首次通过'
  if (run.exitCode < 0 || /SyntaxError/iu.test(text) || !assertion.test(text)) return '非断言失败'
  if (!matchesAssertion(text, marker)) return '断言标记不匹配'
}

// 失败原文保存在会话输出中，只把相关行传给重试代理。
function diagnostic(text, run) {
  const lines = text.split(/\r?\n/u)
  const index = lines.findIndex(line => assertion.test(line) || environment.test(line) || noTests.test(line))
  return (index < 0 ? text.slice(-800) : lines.slice(index, index + 3).join('\n').slice(0, 800)) || run.detail || ''
}

// 宿主独立采集证据。验证方式的局部修订随当前检查保存，不能修改已批命令、范围或验收原文。
export async function runCycles({ task, slot, workspace, exec, foreground, worker, record, logger = console }) {
  const plan = task.implementation
  const { tree, scope } = slot
  const root = tree?.cwd ?? workspace
  const checks = plan.checks.filter(c => c.acceptance && (c.unitId ?? 'task') === scope.id)
  const types = plan.checks.filter(c => c.kind === 'typecheck')
  const tests = [...new Set(plan.checks.map(c => c.testPath).filter(Boolean))]
  const repairPaths = plan.testRepairPaths.filter(path => !tests.includes(path) &&
    (scope.paths ?? plan.paths).some(root => path === root || path.startsWith(root + '/')))
  const snapshot = () => sourceSnapshot(root, plan.generatedPaths, exec.signal, {
    roots: plan.sourceRoots, requiredPaths: [...plan.paths, ...tests],
  })
  const cycles = slot.cycles ??= []
  const failed = (summary, failure) => ({ id: scope.id, scope, tree, cycles, outcome: 'failed', summary, failure })
  async function verify(check, phase, before, entry) {
    const cwd = resolve(root, check.cwd)
    try {
      if (await realpath(cwd) !== cwd) throw new WorkflowError('验证目录不能经过符号链接。')
    } catch (error) {
      logger.warn('核对验证目录失败\n%s', error.stack)
      return { id: check.id, phase, cwd, command: check.command, stable: false, valid: false,
        failure: '验证目录不可用', detail: error.message, source: before.version }
    }
    const run = await foreground.execute({ command: check.command, workdir: cwd, timeoutMs: check.timeoutMs,
      description: 'TDD ' + phase + ' ' + check.id }, exec)
    const stable = before.version === (await snapshot()).version
    const proof = { id: check.id, phase, source: before.version, plan: task.planDigest, cwd, command: check.command,
      callId: run.callId, exitCode: run.exitCode, ...(run.cause && { cause: run.cause }), stable }
    const text = foreground.outputText(exec.agent, run.callId)
    const marker = entry.revision?.redSignal ?? check.redSignal
    const failure = failureFor(run, phase, text, marker, stable)
    proof.valid = !failure
    if (failure) {
      Object.assign(proof, { failure, detail: diagnostic(text, run), ...(phase === 'red' && { expected: marker }),
        test: check.testPath && fileAt(before, check.testPath) })
    }
    return proof
  }

  let result
  for (const [index, check] of checks.entries()) {
    const fingerprint = digest(JSON.stringify(check))
    const entry = cycles[index] ??= { id: check.id, acceptance: check.acceptance[0], acceptances: check.acceptance, seam: check.seam, fingerprint }
    if (entry.fingerprint !== fingerprint) return failed('验收顺序或检查内容已变化，请回退核对计划。')
    if (entry.done) continue
    let before = await snapshot()
    if (entry.resume && entry.resume !== before.version) return failed('TDD 恢复时源码已变化，请核对现场并回退重做。')
    while (!entry.done) {
      const phase = singlePass(check) ? check.kind : entry.revision?.kind === 'regression' ? 'regression' : entry.red ? 'green' : 'red'
      const onlyVerify = entry.recheck === true
      if (!onlyVerify) {
        const repairing = entry.lastFailure?.failure === '环境或命令错误' && repairPaths.length > 0
        const cycle = { phase: repairing ? 'environment' : phase, ...(repairing && { repairPaths }),
          check: entry.revision?.redSignal ? { ...check, redSignal: entry.revision.redSignal } : check,
          tests, red: entry.red, previous: entry.lastFailure, diagnosis: entry.diagnosis }
        result = await worker(cycle)
        const after = await snapshot()
        if (repairing && outside(before, repairPaths) !== outside(after, repairPaths)) {
          return failed('环境修复修改了批准的测试配置以外的文件，请恢复后重试。')
        }
        if (!repairing && (phase === 'red' || phase === 'regression') && outside(before, [check.testPath]) !== outside(after, [check.testPath])) {
          return failed('红灯或回归阶段修改了指定测试文件以外的源码，请恢复后重试。')
        }
        if (phase === 'green' && (!unchanged(entry.test, fileAt(after, check.testPath)) ||
          tests.some(path => !unchanged(fileAt(before, path), fileAt(after, path))))) {
          return failed('绿灯阶段改动了测试文件，请恢复原断言再重试。')
        }
        if (phase === 'resource' && tests.some(path => path !== check.testPath && !unchanged(fileAt(before, path), fileAt(after, path)))) {
          return failed('资源验证不得修改其他已登记的测试。')
        }
        entry.resume = after.version
        if (result.outcome !== 'completed') return { ...result, cycles, ...(entry.lastFailure && { failure: entry.lastFailure }),
          outcome: result.outcome === 'unavailable' ? 'failed' : result.outcome }
        if (check.testPath && fileAt(after, check.testPath)?.[0] !== '文件') return failed('未找到计划指定的测试文件 ' + check.testPath)
        if (phase === 'green' && entry.red.source === after.version) return failed(check.id + ' 尚无最小实现变更。')
        if (!repairing) entry.summary = result.summary
        if (result.domainSuggestions) entry.domainSuggestions = result.domainSuggestions
        before = after
      }
      delete entry.recheck
      let proof = await verify(check, phase, before, entry)
      if (proof.valid && phase === 'red') {
        entry.red = proof
        entry.test = fileAt(before, check.testPath)
        delete entry.lastFailure
        record(proof, cycles)
        continue
      }
      if (proof.valid && phase === 'green') {
        entry.green = proof
        entry.types = []
        record(proof, cycles)
        for (const type of types) {
          proof = await verify(type, 'typecheck', before, entry)
          if (!proof.valid) {
            delete entry.green
            break
          }
          entry.types.push(proof)
          record(proof, cycles)
        }
      }
      if (proof.valid) {
        if (phase !== 'green') entry.verified = proof
        entry.done = true
        delete entry.lastFailure
        record(phase === 'green' ? null : proof, cycles)
        continue
      }
      const last = entry.lastFailure
      const repeated = last?.source === proof.source && last.id === proof.id && last.failure === proof.failure && last.phase === proof.phase
      entry.lastFailure = proof
      const key = [proof.id, proof.phase, proof.failure].join(':')
      const repairs = entry.repairs ??= {}
      const canRepair = task.automaticRepair !== false && proof.stable && proof.callId && proof.failure !== '沙箱阻塞'
      const retry = canRepair && !repeated && (repairs[key] ?? 0) < 2 && proof.failure !== '首次通过' &&
        entry.revision?.kind !== 'regression'
      if (retry) repairs[key] = (repairs[key] ?? 0) + 1
      record(proof, cycles)
      if (retry) continue

      if (canRepair) {
        const diagnosis = await worker({ phase: 'diagnose', check, tests, previous: proof })
        if ((await snapshot()).version !== before.version) return failed('诊断期间源码变化，须重新核对验证现场。')
        const proposed = diagnosis.outcome === 'completed' && diagnosis.revision
        const evidence = proposed?.evidence?.trim()
        if (phase === 'red' && proof.failure === '首次通过' && proposed?.kind === 'coverage' && evidence &&
          !repeated && (repairs[key] ?? 0) < 2) {
          repairs[key] = (repairs[key] ?? 0) + 1
          entry.diagnosis = evidence.slice(0, 1200)
          record(null, cycles)
          continue
        }
        const regression = phase === 'red' && proof.failure === '首次通过' && proposed?.kind === 'regression'
        const marker = phase === 'red' && proof.failure === '断言标记不匹配' && proposed?.kind === 'signal'
          && validSignal(proposed.redSignal) && matchesAssertion(proof.detail, proposed.redSignal)
        if ((regression || marker) && evidence && (task.codingRevisions ?? 0) < 3) {
          task.codingRevisions = (task.codingRevisions ?? 0) + 1
          entry.revision = { kind: proposed.kind, evidence: evidence.slice(0, 1200), callId: proof.callId,
            ...(marker && { redSignal: proposed.redSignal }) }
          entry.recheck = true
          record(null, cycles, { id: check.id, ...entry.revision })
          continue
        }
        entry.diagnosis = diagnosis.summary
      }
      return failed([check.id, proof.failure, proof.callId ? '调用 ' + proof.callId : proof.detail, entry.diagnosis,
        '请核对失败证据，必要时回退到 2.5 修订验证计划。禁止接管或跳过。'].filter(Boolean).join('。'), proof)
    }
  }
  if (!checks.length) return failed('TDD 缺少本单元的验收条件。')
  return { ...result, id: scope.id, scope, tree, cycles, outcome: 'completed',
    summary: cycles.map(c => c.acceptances.join('、') + '：' + c.summary).join('\n').slice(0, 6000),
    domainSuggestions: cycles.map(c => c.domainSuggestions).filter(Boolean).join('\n').slice(0, 3000) }
}
