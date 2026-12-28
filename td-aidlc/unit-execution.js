import { randomUUID } from 'node:crypto'
import { lstatSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { digest, WorkflowError } from './store.js'
import { isProjectPath } from './verification.js'
import { createUnitWorktree, reproducibleUnit } from './unit-worktree.js'

const maxFiles = 12
const maxBody = 64_000
const maxWave = 4
const readTools = new Set(['read', 'glob', 'grep', 'structured_output', 'run_code'])
const outputSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    files: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, text: { type: ['string', 'null'] } },
      required: ['path', 'text'], additionalProperties: false } },
  },
  required: ['summary', 'files'],
  additionalProperties: false,
}

function safePath(path) {
  return isProjectPath(path) && !path.split('/').some(part => part.toLowerCase() === '.dsh')
    && !/^aidlc\/spaces(?:\/|$)/i.test(path)
}

export async function unitScopes(doc, units, workspace, exec, logger, issues, serial) {
  if (!doc) return []
  let plan
  try {
    plan = JSON.parse(doc.content)
  } catch (error) {
    logger.warn('无法解析并行计划\n%s', error.stack)
    issues.push(new WorkflowError('unit-execution-plan.json 无法解析。', { cause: error }))
    return []
  }
  if (!Array.isArray(plan?.units) || !plan.units.length) {
    issues.push(new WorkflowError('unit-execution-plan.json 需要列出已定义的工作单元。'))
    return []
  }
  const names = new Set()
  const owners = new Map()
  const scopes = []
  for (const [index, unit] of plan.units.entries()) {
    const id = unit?.id
    if (!units.some(item => item.id === id && !item.completion) || names.has(id)) {
      issues.push(new WorkflowError('unit-execution-plan.json 中单元编号未知或重复：' + (id ?? index)))
      continue
    }
    names.add(id)
    const paths = unit.paths
    let reason
    if (typeof unit.assignment !== 'string' || !unit.assignment.trim() || unit.assignment.length > 8_000) {
      reason = 'assignment 缺失或超过 8000 字符'
    } else if (!Array.isArray(paths) || !paths.length) {
      reason = 'paths 未列出具体文件'
    } else if (paths.length > maxFiles) {
      reason = 'paths 共 ' + paths.length + ' 项，超过上限 ' + maxFiles
    } else if (paths.some(path => !safePath(path))) {
      reason = 'paths 含无效的工作区相对路径'
    } else {
      for (const path of paths) {
        const key = path.toLowerCase()
        if (owners.has(key)) {
          reason = '路径 ' + path + ' 与 ' + owners.get(key) + ' 重叠'
          break
        }
        let existing = join(workspace, path)
        while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing)
        if (realpathSync(existing) !== existing) {
          reason = path + ' 经过符号链接'
          break
        }
        const info = lstatSync(join(workspace, path), { throwIfNoEntry: false })
        if (info && (!info.isFile() || info.size > maxBody || info.nlink !== 1)) {
          reason = path + ' 不是可独立编辑的 64 KB 以内普通文件'
          break
        }
        owners.set(key, id)
      }
      if (!reason) {
        try {
          if (!await reproducibleUnit(workspace, paths, exec.signal)) reason = '无法复现独立工作树的 Git 基线'
        } catch (error) {
          logger.warn('核对工作单元 Git 基线失败\n%s', error.stack)
          exec.signal.throwIfAborted()
          reason = '无法核对 Git 基线'
        }
      }
    }
    if (reason) {
      serial.push({ id, reason })
      for (const [path, owner] of owners) if (owner === id) owners.delete(path)
    } else {
      scopes.push({ id, assignment: unit.assignment.trim(), paths })
    }
  }
  return scopes
}

export function readyUnits(task) {
  const completed = new Set((task.units ?? []).filter(unit => unit.completion).map(unit => unit.id))
  return (task.units ?? []).filter(unit => !completed.has(unit.id) && unit.dependsOn.every(id => completed.has(id)))
}

export function approvedUnitScopes(task, parallel = false) {
  const pending = readyUnits(task)
  return pending.flatMap(unit => {
    if (task.implementation?.serialUnits?.some(item => item.id === unit.id)) return []
    const explicit = task.unitScopes?.find(scope => scope.id === unit.id)
    const approved = task.implementation?.unitPaths?.find(scope => scope.id === unit.id)?.paths
    const paths = approved?.length ? approved : explicit?.paths ?? (parallel ? [] : task.implementation?.paths ?? [])
    return paths.length ? [{ id: unit.id, paths, assignment: explicit?.assignment ?? `按编码计划实施 ${unit.id} 并满足该单元的验证目标。` }] : []
  })
}

export function createUnitExecution(ctx, targetFor, destinations) {
  const workers = new Map()
  function denial(execution) {
    const worker = workers.get(execution.agent?.session.id)
    if (!worker) return
    if (execution.host === undefined && readTools.has(execution.name)) return
    if (worker.worktree && execution.host === undefined) {
      const { cwd, files } = worker.worktree
      const allowed = new Set(files.map(path => join(cwd, path)))
      const pathArgs = destinations(execution)
      const actualCwd = ctx.workingDirectory.get?.(execution.agent.session)
      const paths = pathArgs.filter(path => isAbsolute(path) || actualCwd === cwd).map(path => resolve(cwd, path))
      if (paths.length && paths.length === pathArgs.length && paths.every(path => {
        if (!allowed.has(path)) return false
        try {
          let existing = path
          while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing)
          return realpathSync(existing) === existing
        } catch (error) {
          ctx.logger.warn('无法核对工作树写入路径\n%s', error instanceof Error ? error.stack : String(error))
          return false
        }
      })) return
    }
    return worker.worktree ? '只允许写入本单元工作树内已批准的文件。'
      : '串行工作单元通过结构化结果交付改动，由主对话统一合入。'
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
    const { scope, input, baseline } = slot
    let worktree
    try {
      if (baseline) {
        worktree = await createUnitWorktree(workspace, baseline, exec.signal)
        const initial = await Promise.all(worktree.files.map(file => inspect(worktree.cwd, file, exec.signal)))
        if (initial.some((file, index) => file.hash !== input[index].hash)) {
          throw new WorkflowError(`${scope.id} 的工作树与当前批准范围内的文件内容不一致，请串行实施。`)
        }
      }
      workers.set(childId, { worktree })
      let remaining = 96_000
      const material = input.map(({ path, text }, index) => {
        const size = Buffer.byteLength(text ?? '')
        const entry = { path: worktree?.files[index] ?? path }
        if (worktree || size > remaining) return entry
        remaining -= size
        return { ...entry, text }
      })
      const prompt = [
        '你负责单个研发工作单元，按已批准的编码计划实施。先理解相关代码，使用中文说明改动。',
        worktree ? '你在独立 Git 工作树中。使用文件工具实施分配的路径，通过 structured_output 返回 summary 和空 files，由父对话提取并验证改动。'
          : '工作区仅供读取。只返回本单元改动的文件及完整 UTF-8 正文。删除文件时将 text 设为 null。通过 structured_output 返回 summary 和 files。未附正文的文件可使用 read 查阅。',
        JSON.stringify({ task: task.request, unit: scope.id, assignment: scope.assignment, context,
          files: material }),
      ].join('\n')
      activation = await runtime.startActivation({
        provider: 'spawn', delivery: 'caller', parent: exec.agent, cwd: worktree?.cwd ?? workspace, childId, label: `编码 ${scope.id}`,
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
      const edited = worktree ? (await Promise.all(input.map(async (file, index) => ({ path: file.path,
        text: (await inspect(worktree.cwd, worktree.files[index], exec.signal)).text })))) : files
      const allowed = new Map(input.map(file => [file.path, file]))
      const seen = new Set()
      const changes = []
      for (const change of edited) {
        const original = allowed.get(change?.path)
        if (!original || seen.has(change.path) || (change.text !== null && (typeof change.text !== 'string'
          || Buffer.byteLength(change.text) > maxBody || change.text.includes('\0')))) {
          throw new WorkflowError(`${scope.id} 返回了未分配的路径、重复路径或无效文本。`)
        }
        seen.add(change.path)
        const text = change.text?.replace(/\r\n/g, '\n') ?? null
        const after = text === null ? null : digest(text)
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
      if (worktree) await worktree.dispose().catch(error => {
        ctx.logger.warn('清理单元工作树失败\n%s', error instanceof Error ? error.stack : String(error))
      })
    }
  }

  async function dispatch(workspace, task, context, exec, parallel = false) {
    const runtime = ctx.get('subagents')
    if (!runtime?.getProvider('spawn')) throw new WorkflowError('DSH 未启用独立子 Agent，可继续在主对话逐个完成工作单元。')
    const capacity = runtime.capacityOf(exec.agent)
    const limit = Math.min(parallel ? maxWave : 1, capacity.limit - capacity.running)
    if (limit < 1) throw new WorkflowError('DSH 子 Agent 当前没有空闲执行槽。')
    const assignedPaths = new Set()
    const scopes = []
    for (const scope of approvedUnitScopes(task, parallel)) {
      if (scope.paths.some(path => assignedPaths.has(path.toLowerCase()))) continue
      scopes.push(scope)
      scope.paths.forEach(path => assignedPaths.add(path.toLowerCase()))
      if (scopes.length === limit) break
    }
    if (!scopes.length && parallel) return dispatch(workspace, task, context, exec)
    if (!scopes.length) throw new WorkflowError('当前单元没有已批准的文件范围。请用 amend_plan 登记文件范围，或在主对话实施。')
    const baselines = parallel && scopes.length > 1 ? await Promise.all(scopes.map(scope =>
      reproducibleUnit(workspace, scope.paths, exec.signal).catch(error => {
        exec.signal.throwIfAborted()
        ctx.logger.warn('无法核对并行单元的 Git 基线\n%s', error instanceof Error ? error.stack : String(error))
        return undefined
      }))) : []
    if (parallel) {
      for (let i = baselines.length - 1; i >= 0; i--) {
        if (baselines[i]) continue
        scopes.splice(i, 1)
        baselines.splice(i, 1)
      }
      if (baselines.length < 2) return dispatch(workspace, task, context, exec)
    }
    const input = await Promise.all(scopes.map(async (scope, index) => ({
      scope,
      baseline: baselines[index],
      input: await Promise.all(scope.paths.map(async path => ({ path, ...(await inspect(workspace, path, exec.signal)) }))),
    })))
    const runs = await Promise.allSettled(input.map(slot => runWorker(runtime, task, slot, context, workspace, exec)))
    exec.signal.throwIfAborted()
    const proposals = runs.map(run => {
      if (run.status === 'rejected') throw run.reason
      return run.value
    })
    return { mode: parallel ? 'parallel' : 'serial', proposals }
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
      if (edit.text === null) {
        await ctx.fs.deleteFile(current.target, { version: current.info.version }, exec.signal, policy)
        continue
      }
      const intent = current.info ? { kind: 'replaceIfVersion', version: current.info.version } : { kind: 'createIfAbsent' }
      await ctx.fs.writeText(current.target, edit.text, intent, exec.signal, policy)
    }
  }

  return { denial, dispatch, integrate }
}
