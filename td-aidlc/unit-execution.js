import { randomUUID } from 'node:crypto'
import { join, posix, win32 } from 'node:path'
import { digest, WorkflowError } from './store.js'

const maxFiles = 12
const maxBody = 64_000
const maxWave = 4
const readTools = new Set(['read', 'glob', 'grep', 'structured_output', 'run_code'])
const outputSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    files: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, text: { type: 'string' } },
      required: ['path', 'text'], additionalProperties: false } },
  },
  required: ['summary', 'files'],
  additionalProperties: false,
}

function safePath(path) {
  return typeof path === 'string' && path.length > 0 && path.length <= 310 && !/[\\\u0000-\u001f]/u.test(path)
    && !posix.isAbsolute(path) && !win32.isAbsolute(path)
    && path.split('/').every(part => part && !['.', '..', '.git', '.dsh'].includes(part.toLowerCase()))
    && !/^aidlc\/(?:spaces|intents|codekb)(?:\/|$)/i.test(path)
}

export function unitScopes(doc, units) {
  if (!doc) return []
  let plan
  try {
    plan = JSON.parse(doc.content)
  } catch (error) {
    throw new WorkflowError('unit-execution-plan.json 无法解析。', { cause: error })
  }
  if (!Array.isArray(plan?.units) || !plan.units.length || plan.units.length > units.length) {
    throw new WorkflowError('并行编码计划需要列出已定义的工作单元。')
  }
  const names = new Set()
  return plan.units.map(unit => {
    if (!units.some(item => item.id === unit?.id) || names.has(unit.id) || typeof unit.assignment !== 'string'
      || !unit.assignment.trim() || unit.assignment.length > 8_000 || !Array.isArray(unit.paths)
      || !unit.paths.length || unit.paths.length > maxFiles || unit.paths.some(path => !safePath(path))
      || new Set(unit.paths).size !== unit.paths.length) {
      throw new WorkflowError('并行编码计划的单元、职责或文件范围无效。')
    }
    names.add(unit.id)
    return { id: unit.id, assignment: unit.assignment.trim(), paths: unit.paths }
  })
}

export function readyUnits(task) {
  const completed = new Set((task.units ?? []).filter(unit => unit.completion).map(unit => unit.id))
  return (task.units ?? []).filter(unit => !completed.has(unit.id) && unit.dependsOn.every(id => completed.has(id)))
}

export function createUnitExecution(ctx, targetFor) {
  const workers = new Set()
  function denial(execution) {
    if (workers.has(execution.agent?.session.id) && (!readTools.has(execution.name) || execution.host !== undefined)) {
      return '并行工作单元通过结构化结果交付改动，由主对话统一合入。'
    }
  }

  async function inspect(workspace, file, signal) {
    const target = await targetFor(ctx, workspace, join(...file.split('/')), signal)
    const info = await ctx.fs.stat(target, signal)
    if (info && (info.type !== 'file' || (info.size ?? 0) > maxBody)) {
      throw new WorkflowError(`并行编码范围内的 ${file} 需要是小于 64 KB 的文本文件。`)
    }
    const text = info ? await ctx.fs.readText(target, signal) : null
    return { target, info, text, hash: text === null ? null : digest(text) }
  }

  async function runWorker(runtime, task, slot, context, workspace, exec) {
    const childId = randomUUID()
    let activation
    let closing
    const stop = () => {
      if (!closing && activation) {
        closing = activation.dispose().catch(error => {
          ctx.logger.warn('取消并行工作单元失败\n%s', error instanceof Error ? error.stack : String(error))
        })
      }
    }
    const { scope, input } = slot
    workers.add(childId)
    try {
      if (input.reduce((bytes, file) => bytes + Buffer.byteLength(file.text ?? ''), 0) > 256_000) {
        throw new WorkflowError(`${scope.id} 输入文本超出子 Agent 本次材料限额，请拆分范围或逐个处理。`)
      }
      const prompt = [
        '你负责单个研发工作单元，按已批准的编码计划实施。先理解相关代码，使用中文说明改动。',
        '工作区仅供读取。只对分配的路径生成完整 UTF-8 文件正文，不返回未修改文件。通过 structured_output 返回 summary 和 files。超出范围、需要删除文件或者缺少必要决策时，说明阻塞并返回空 files。',
        JSON.stringify({ task: task.request, unit: scope.id, assignment: scope.assignment, context,
          files: input.map(({ path, text }) => ({ path, text })) }),
      ].join('\n')
      activation = await runtime.startActivation({
        provider: 'spawn', delivery: 'caller', parent: exec.agent, cwd: workspace, childId, label: `编码 ${scope.id}`,
        maxDepth: runtime.resolveMaxDepth(), signal: exec.signal, outputSchema, prompt: [{ type: 'text', text: prompt }],
      })
      exec.signal.addEventListener('abort', stop, { once: true })
      if (exec.signal.aborted) stop()
      const result = await activation.result
      exec.signal.throwIfAborted()
      const { summary, files } = result.structured ?? {}
      if (result.stopReason !== 'completed' || typeof summary !== 'string' || !summary.trim()
        || summary.length > 6_000 || !Array.isArray(files) || files.length > scope.paths.length) {
        throw new WorkflowError(`${scope.id} 未返回有效的单元实现。`)
      }
      const allowed = new Map(input.map(file => [file.path, file]))
      const seen = new Set()
      const changes = []
      for (const change of files) {
        const original = allowed.get(change?.path)
        if (!original || seen.has(change.path) || typeof change.text !== 'string'
          || Buffer.byteLength(change.text) > maxBody || change.text.includes('\0')) {
          throw new WorkflowError(`${scope.id} 返回了未分配的路径、重复路径或无效文本。`)
        }
        seen.add(change.path)
        const text = change.text.replace(/\r\n/g, '\n')
        const after = digest(text)
        if (after !== original.hash) changes.push({ path: change.path, before: original.hash, after, text })
      }
      return { id: scope.id, summary: summary.trim(), changes }
    } catch (error) {
      exec.signal.throwIfAborted()
      ctx.logger.warn('并行工作单元 %s 执行失败\n%s', scope.id, error instanceof Error ? error.stack : String(error))
      return { id: scope.id, summary: error instanceof WorkflowError ? error.message : '子 Agent 未取得有效结果。', changes: [] }
    } finally {
      exec.signal.removeEventListener('abort', stop)
      await closing
      workers.delete(childId)
    }
  }

  async function dispatch(workspace, task, context, exec) {
    const runtime = ctx.get('subagents')
    if (!runtime?.getProvider('spawn')) throw new WorkflowError('DSH 未启用独立子 Agent，可继续在主对话逐个完成工作单元。')
    const capacity = runtime.capacityOf(exec.agent)
    const limit = Math.min(maxWave, capacity.limit - capacity.running)
    if (limit < 1) throw new WorkflowError('DSH 子 Agent 当前没有空闲执行槽。')
    const ready = new Set(readyUnits(task).map(unit => unit.id))
    const assignedPaths = new Set()
    const scopes = []
    for (const scope of task.unitScopes ?? []) {
      if (!ready.has(scope.id) || scope.paths.some(path => assignedPaths.has(path.toLowerCase()))) continue
      scopes.push(scope)
      scope.paths.forEach(path => assignedPaths.add(path.toLowerCase()))
      if (scopes.length === limit) break
    }
    if (!scopes.length) throw new WorkflowError('没有具备已批准文件范围的可执行单元，可在主对话继续实施。')
    const input = await Promise.all(scopes.map(async scope => ({
      scope,
      input: await Promise.all(scope.paths.map(async path => ({ path, ...(await inspect(workspace, path, exec.signal)) }))),
    })))
    const runs = await Promise.allSettled(input.map(slot => runWorker(runtime, task, slot, context, workspace, exec)))
    exec.signal.throwIfAborted()
    return runs.map(run => {
      if (run.status === 'rejected') throw run.reason
      return run.value
    })
  }

  async function integrate(workspace, proposals, exec) {
    const edits = proposals.flatMap(proposal => proposal.changes)
    const planned = await Promise.all(edits.map(async edit => {
      const current = await inspect(workspace, edit.path, exec.signal)
      if (current.hash !== edit.before && current.hash !== edit.after) {
        throw new WorkflowError(`${edit.path} 在子 Agent 实现后已变化，保留当前文件，请重新调度该批次。`)
      }
      return { edit, current }
    }))
    const policy = ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session })
    for (const { edit, current } of planned) {
      exec.signal.throwIfAborted()
      if (current.hash === edit.after) continue
      const intent = current.info ? { kind: 'replaceIfVersion', version: current.info.version } : { kind: 'createIfAbsent' }
      await ctx.fs.writeText(current.target, edit.text, intent, exec.signal, policy)
    }
  }

  return { denial, dispatch, integrate }
}
