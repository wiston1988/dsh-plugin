import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { digest, WorkflowError } from './store.js'
import { sourceSnapshot } from './verification.js'

const fileAt = (snapshot, path) => snapshot.records.find(([name]) => name === path)?.[1]
const outside = (snapshot, path) => digest(JSON.stringify([snapshot.configuration, snapshot.records.filter(([name]) => name !== path)]))
const unchanged = (left, right) => JSON.stringify(left) === JSON.stringify(right)

// 只有宿主实际执行的命令能产生证据。独立树里的结果不写入主工作区的 verification。
export async function runCycles({ task, slot, workspace, exec, foreground, worker, record }) {
  const plan = task.implementation
  const { tree, scope } = slot
  const root = tree?.cwd ?? workspace
  const checks = plan.checks.filter(c => c.acceptance && (c.unitId ?? 'task') === scope.id)
  const types = plan.checks.filter(c => c.kind === 'typecheck')
  const tests = [...new Set(plan.checks.map(c => c.testPath).filter(Boolean))]
  const snapshot = () => sourceSnapshot(root, plan.generatedPaths, exec.signal, {
    roots: plan.sourceRoots, requiredPaths: [...plan.paths, ...tests],
  })
  const cycles = slot.cycles ??= []
  const failed = summary => ({ id: scope.id, scope, tree, cycles, outcome: 'failed', summary })
  async function verify(check, phase, before) {
    const cwd = resolve(root, check.cwd)
    if (await realpath(cwd) !== cwd) throw new WorkflowError('TDD 验证目录不能经过符号链接。')
    const run = await foreground.execute({ command: check.command, workdir: cwd, timeoutMs: check.timeoutMs,
      description: 'TDD ' + phase + ' ' + check.id }, exec)
    const stable = before.version === (await snapshot()).version
    const proof = { id: check.id, phase, source: before.version, plan: task.planDigest, cwd, command: check.command,
      callId: run.callId, exitCode: run.exitCode, ...(run.cause && { cause: run.cause }), stable }
    const text = foreground.outputText(exec.agent, run.callId)
    const matches = phase === 'red'
      ? run.exitCode > 0 && !['environment', 'sandbox'].includes(run.cause) && text.includes(check.redSignal)
        && /AssertionError|ERR_ASSERTION|AssertionFailed|assertion failed|Expected[: ]|expect\(|^E +assert |--- FAIL:|断言失败[：:]/imu.test(text)
        && !/SyntaxError|MODULE_NOT_FOUND|Cannot find module|no tests? (?:found|ran)|command not found/iu.test(text)
      : run.exitCode === 0 && !/no tests? (?:found|ran)|^# tests 0$|^0 passing\b/imu.test(text)
    proof.valid = Boolean(stable && run.callId && matches)
    record(proof, cycles)
    return proof
  }
  let result
  for (const [index, check] of checks.entries()) {
    const entry = cycles[index] ??= { id: check.id, acceptance: check.acceptance[0], seam: check.seam }
    if (entry.id !== check.id) return failed('TDD 验收顺序已变化，请回退核对计划。')
    if (entry.done) continue
    let before = await snapshot()
    if (entry.resume && entry.resume !== before.version) return failed('TDD 恢复时源码已变化，请核对现场并回退重做。')
    if (!entry.red) {
      result = await worker({ phase: 'red', check, tests })
      const after = await snapshot()
      if (outside(before, check.testPath) !== outside(after, check.testPath)) {
        return failed('红灯阶段修改了指定测试文件以外的源码，请恢复后重试。')
      }
      if (result.outcome !== 'completed') return { ...result, cycles, outcome: result.outcome === 'unavailable' ? 'failed' : result.outcome }
      if (fileAt(after, check.testPath)?.[0] !== '文件') return failed('未找到计划指定的测试文件 ' + check.testPath)
      const proof = await verify(check, 'red', after)
      if (!proof.valid) return failed(check.id + ' 未观察到预期断言失败，请核对失败标记、环境和用例。调用 ' + proof.callId)
      entry.red = proof
      entry.test = fileAt(after, check.testPath)
      entry.resume = after.version
      before = after
      record(null, cycles)
    }
    if (!entry.green) {
      result = await worker({ phase: 'green', check, tests, red: entry.red, previous: entry.lastFailure })
      const after = await snapshot()
      if (!unchanged(entry.test, fileAt(after, check.testPath)) ||
        tests.some(path => !unchanged(fileAt(before, path), fileAt(after, path)))) {
        return failed('绿灯阶段改动了测试文件，请恢复原断言再重试。')
      }
      entry.resume = after.version
      if (result.outcome !== 'completed') return { ...result, cycles, outcome: result.outcome === 'unavailable' ? 'failed' : result.outcome }
      if (entry.red.source === after.version) return failed(check.id + ' 尚无最小实现变更。')
      const proof = await verify(check, 'green', after)
      if (!proof.valid) {
        entry.lastFailure = proof
        return failed(check.id + ' 定向验证未通过，修正最小实现后重试。调用 ' + proof.callId)
      }
      entry.green = proof
      entry.summary = result.summary
      if (result.domainSuggestions) entry.domainSuggestions = result.domainSuggestions
      entry.types = []
      before = after
      record(null, cycles)
    }
    for (const type of types.slice(entry.types.length)) {
      const proof = await verify(type, 'typecheck', before)
      if (!proof.valid) {
        entry.lastFailure = proof
        delete entry.green
        return failed(type.id + ' 类型检查失败，修正后重跑定向测试和类型检查。调用 ' + proof.callId)
      }
      entry.types.push(proof)
    }
    entry.done = true
    record(null, cycles)
  }
  if (!checks.length) return failed('TDD 缺少本单元的验收条件。')
  return { ...result, id: scope.id, scope, tree, cycles, outcome: 'completed',
    summary: cycles.map(c => c.acceptance + '：' + c.summary).join('\n').slice(0, 6000),
    domainSuggestions: cycles.map(c => c.domainSuggestions).filter(Boolean).join('\n').slice(0, 3000) }
}
