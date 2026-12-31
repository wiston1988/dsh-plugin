import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { digest, WorkflowError } from './store.js'

const streams = ['stdout', 'stderr']
const previewLimit = 1600
const pageSize = 4000
const retainedRuns = 40
const defaultReadonlyStdoutBytes = 4000
const maxReadonlyStdoutBytes = 12_000
const approvalFailures = new Map([
  ['SANDBOX_ESCALATION_REJECTED', '你拒绝了本次验证的提权申请。'],
  ['SANDBOX_ESCALATION_CANCELLED', '本次验证的提权审批已取消。'],
  ['SANDBOX_ESCALATION_UNAVAILABLE', '当前会话无法发起验证提权审批。'],
])

export function createForegroundRunner(ctx) {
  const pending = new Map()
  const captured = new WeakMap()

  const outputDirectory = agent => join(ctx.profileContext.dir, 'td-aidlc', 'verification-output', digest(String(agent.session.id)))

  async function capture(agent, callId, value) {
    const output = {}
    for (const stream of streams) {
      const source = value?.[stream]
      if (typeof source?.text !== 'string') continue
      output[stream] = { text: source.text, truncated: source.truncated === true,
        ...(source.spillPath ? { spillPath: source.spillPath } : {}) }
    }
    if (!Object.keys(output).length) return
    const runs = captured.get(agent) ?? new Map()
    runs.set(callId, output)
    if (runs.size > retainedRuns) runs.delete(runs.keys().next().value)
    captured.set(agent, runs)
    try {
      const directory = outputDirectory(agent)
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const name = `${Date.now()}-${digest(callId)}.json`
      await writeFile(join(directory, name), JSON.stringify(output), { flag: 'wx', mode: 0o600 })
      const files = (await readdir(directory)).filter(file => /^\d+-[a-f0-9]{64}\.json$/u.test(file)).sort()
      await Promise.all(files.slice(0, -retainedRuns).map(file => rm(join(directory, file), { force: true })))
    } catch (error) {
      ctx.logger.warn('无法保留验证输出\n%s', error instanceof Error ? error.stack : String(error))
    }
  }

  function preview(agent, callId) {
    const output = captured.get(agent)?.get(callId)
    if (!output) return
    return Object.fromEntries(Object.entries(output).map(([stream, source]) => [stream, {
      ...source, text: source.text.slice(-previewLimit), previewTruncated: source.text.length > previewLimit,
    }]))
  }

  async function readOutput(agent, callId, stream, offset = 0) {
    if ((stream !== undefined && !streams.includes(stream)) || !Number.isSafeInteger(offset) || offset < 0) {
      throw new WorkflowError('请选择 stdout 或 stderr，并提供有效的输出偏移量。')
    }
    let output = captured.get(agent)?.get(callId)
    if (!output) {
      try {
        const directory = outputDirectory(agent)
        const suffix = `-${digest(callId)}.json`
        const file = (await readdir(directory)).find(name => name.endsWith(suffix))
        if (file) output = JSON.parse(await readFile(join(directory, file), 'utf8'))
      } catch (error) {
        ctx.logger.warn('无法读取已保存的验证输出\n%s', error instanceof Error ? error.stack : String(error))
      }
    }
    if (stream === undefined) {
      const candidates = ['stderr', 'stdout'].filter(name => output?.[name]?.text)
      stream = candidates.find(name => /AssertionError|ERR_ASSERTION|Failed tests|^✖|Exception|Error:/imu.test(output[name].text))
        ?? candidates[0] ?? streams.find(name => output?.[name])
    }
    const source = output?.[stream]
    if (!source) throw new WorkflowError('当前对话没有这次验证的输出，或输出缓存已失效。')
    if (offset > source.text.length) throw new WorkflowError('输出偏移量超出当前保留的文本。')
    const text = source.text.slice(offset, offset + pageSize)
    const end = offset + text.length
    return { callId, stream, ...source, text, offset, nextOffset: end < source.text.length ? end : null }
  }

  function matching(execution) {
    const run = pending.get(String(execution.rootCallId ?? execution.callId))
    const args = execution.arguments
    return run && execution.agent === run.agent && execution.host === undefined && execution.name === 'bash'
      && args?.command === run.args.command && args?.workdir === run.args.workdir
      && args?.description === run.args.description && args?.timeoutMs === run.args.timeoutMs
      && args?.run_in_background !== true && args?.sandbox_permissions === run.args.sandbox_permissions
      && args?.justification === run.args.justification ? run : undefined
  }

  function observe(execution, result) {
    const run = matching(execution)
    if (run) {
      run.result = result
      run.callId = String(execution.callId)
    }
  }

  async function attempt(args, exec) {
    const id = randomUUID()
    const run = { agent: exec.agent, args, callId: id }
    pending.set(id, run)
    let response
    let toolError
    let workspaceWriteDenied = false
    try {
      const ptc = !ctx.tools.get?.('bash', exec.agent) && Boolean(ctx.tools.get?.('run_code', exec.agent))
      const input = ptc ? { description: args.description, code: `await tools.bash(${JSON.stringify(args)})` } : args
      const batch = await ctx.tools.execute({
        agent: exec.agent, signal: exec.signal,
        calls: [{ type: 'tool-call', id, name: ptc ? 'run_code' : 'bash', arguments: JSON.stringify(input) }],
      })
      exec.signal.throwIfAborted()
      const result = (ptc ? run.result : undefined) ?? batch.results[0]?.result
      const value = ptc ? run.result?.value : result?.value
      toolError = result?.error
      response = value ?? result
      if (value?.kind === 'foreground') await capture(exec.agent, run.callId, value)
      if (value?.kind === 'promoted' && value.jobId) {
        const jobs = ctx.get('jobs')
        if (!jobs) throw new WorkflowError(`验证超时并转为后台任务 ${value.jobId}，请先取消该任务。`)
        jobs.kill(value.jobId, exec.agent.id, '研发验证须在前台完成')
        const job = await jobs.wait(value.jobId, 10_000, exec.agent.id, exec.signal)
        if (job.status === 'running' || job.status === 'stopping') {
          throw new WorkflowError(`验证超时，后台任务 ${value.jobId} 正在停止。`)
        }
        throw new WorkflowError('验证命令超时，已停止后台任务。')
      }
      if (!result || result.isError || value?.kind !== 'foreground' || typeof value.cwd !== 'string'
        || resolve(value.cwd) !== args.workdir || value.aborted || value.timedOut || value.signal || value.stopped
        || value.sandbox?.runnerFailed || !Number.isInteger(value.exitCode)) {
        throw new WorkflowError(`DSH 未取得有效的前台结果。${toolError?.message ?? ''}`)
      }
      if (value.sandbox?.denied === true) {
        workspaceWriteDenied = value.sandbox.mode === 'workspace-write'
        throw new WorkflowError('DSH 沙箱拒绝了验证命令的文件操作。')
      }
      if (value.exitCode !== 0) {
        const error = new WorkflowError(`命令退出状态为 ${value.exitCode}。`)
        ctx.logger.warn('前台检查失败\n%s\n入参 %s\n出参 %s', error.stack, JSON.stringify(args), JSON.stringify(value))
      }
      const output = [value.stderr?.text, value.stdout?.text].filter(Boolean).join('\n').slice(-24_000)
      const cause = value.exitCode === 0 ? undefined
        : /tests run:.*failures: [1-9]|failed tests:|^--- FAIL:/imu.test(output) ? 'test'
          : /failed to create parent directories|(?:cache|\.lock|maven.repo.local)[^\n]*(?:permission denied|operation not permitted)/iu.test(output) ? 'sandbox'
            : /no compiler is provided|offline mode|command not found|could not resolve dependencies|unknownhostexception/iu.test(output) ? 'environment' : 'unknown'
      return { callId: run.callId, exitCode: value.exitCode, ...(cause ? { cause } : {}),
        detail: `前台命令退出状态为 ${value.exitCode}。` }
    } catch (error) {
      ctx.logger.warn('前台检查无法完成\n%s\n入参 %s\n出参 %s', error instanceof Error ? error.stack : String(error),
        JSON.stringify(args), JSON.stringify(response ?? null))
      exec.signal.throwIfAborted()
      const sandbox = response?.sandbox
      return { callId: run.callId, exitCode: null, cause: sandbox?.denied ? 'sandbox' : response?.timedOut ? 'timeout' : 'runner',
        failure: { workspaceWriteDenied, toolErrorCode: toolError?.info?.code },
        detail: error instanceof WorkflowError ? error.message : '无法通过 DSH 前台工具执行检查。' }
    } finally {
      pending.delete(id)
    }
  }

  async function execute(args, exec, canRetry) {
    const { failure, ...first } = await attempt(args, exec)
    if (!failure?.workspaceWriteDenied || !canRetry || !await canRetry()
      || ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session }).mode !== 'workspace-write') return first
    exec.signal.throwIfAborted()
    const { failure: retryFailure, ...retry } = await attempt({ ...args,
      sandbox_permissions: 'danger-full-access',
      justification: `「工作区内修改」阻止了已批准的${args.description}。是否允许在 ${args.workdir} 以完全权限重跑一次命令 ${args.command}？`,
    }, exec)
    const approvalFailure = approvalFailures.get(retryFailure?.toolErrorCode)
    if (approvalFailure) return { ...first, detail: approvalFailure, approvalInterrupted: true }
    return { ...retry, initialCallId: first.callId }
  }

  function outputText(agent, callId) {
    const output = captured.get(agent)?.get(callId)
    return streams.map(stream => output?.[stream]?.text ?? '').join('\n')
  }

  return { execute, observe, preview, readOutput, outputText, permits: execution => Boolean(matching(execution)) }
}

export function readonlyBashTool(ctx) {
  return {
    name: 'readonly_bash',
    description: '用宿主只读沙箱运行 Bash，适用于 Git 状态、版本历史和工具链诊断。源码优先用 grep、glob、read。命令在前台执行，标准输出默认保留末尾 4000 字节。',
    parameters: { type: 'object', additionalProperties: false, required: ['command'], properties: {
      command: { type: 'string', maxLength: 4000 },
      workdir: { type: 'string', description: '工作区内的工作目录，默认为当前工作区。' },
      stdoutMaxBytes: { type: 'integer', minimum: 1, maximum: maxReadonlyStdoutBytes,
        description: '标准输出保留预算。默认 4000 字节，长输出可加大预算或缩小命令范围。' },
    } },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [
      { type: 'text', text: JSON.stringify(value) },
    ] },
    async execute(args, exec) {
      try {
        const shell = ctx.get('shell')
        const sandbox = ctx.get('sandbox')
        const standing = exec.agent && ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session })
        if (!standing || !sandbox || shell?.sandboxMode === undefined || exec.host !== undefined) {
          throw new WorkflowError('当前执行环境未提供本地只读沙箱。可使用 grep、glob 和 read。')
        }
        const workspace = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
        const root = await ctx.fs.resolve(workspace, { signal: exec.signal })
        const directory = await ctx.fs.resolve(args.workdir ?? '.', { cwd: workspace, signal: exec.signal })
        if (!ctx.fs.contains(root, directory) || (await ctx.fs.stat(directory, exec.signal))?.type !== 'directory') {
          throw new WorkflowError('只读终端的工作目录必须在当前工作区内。')
        }
        if (typeof args.command !== 'string' || !args.command.trim() || args.command.length > 4000) {
          throw new WorkflowError('请输入不超过 4000 字符的只读命令。')
        }
        const stdoutMaxBytes = args.stdoutMaxBytes ?? defaultReadonlyStdoutBytes
        if (!Number.isSafeInteger(stdoutMaxBytes) || stdoutMaxBytes < 1 || stdoutMaxBytes > maxReadonlyStdoutBytes) {
          throw new WorkflowError(`标准输出保留预算必须在 1 到 ${maxReadonlyStdoutBytes} 字节之间。`)
        }
        const { additionalWritableRoots, ...base } = standing
        const sandboxPolicy = { ...base, mode: 'read-only' }
        const backend = await sandbox.confine(['bash', '-c', args.command], sandboxPolicy, exec.signal)
        if (backend.enforcement !== 'full') throw new WorkflowError('当前沙箱无法完整执行只读策略。可使用 grep、glob 和 read。')
        const workdir = ctx.fs.processPath(directory)
        const spec = shell.resolve({ command: args.command, workdir, sandboxPolicy, signal: exec.signal,
          timeoutMs: 30_000, stdoutMaxBytes, onExpiry: 'kill' })
        const running = await shell.execute(spec)
        const result = await running.result()
        if (result.sandbox?.mode !== 'read-only' || result.sandbox.enforcement !== 'full') {
          throw new WorkflowError('终端未返回完整的只读沙箱执行证明。')
        }
        if (result.exitCode !== 0) {
          const error = new WorkflowError(`只读命令退出状态为 ${result.exitCode}。`)
          ctx.logger.warn('只读命令执行失败\n%s\n入参 %s\n出参 %s', error.stack, JSON.stringify(args), JSON.stringify(result))
        }
        const output = {}
        for (const stream of streams) {
          const source = result[stream]
          const observed = running.observed?.[stream]?.readFrom(0)
          output[stream] = source?.text ?? ''
          output[`${stream}Truncated`] = source?.truncated === true || observed?.lossy === true
          if (observed) output[`${stream}TotalBytes`] = observed.nextOffset
        }
        return { exitCode: result.exitCode ?? null, cwd: result.cwd ?? workdir, denied: result.sandbox.denied === true,
          timedOut: result.timedOut === true, ...output }
      } catch (error) {
        ctx.logger.warn('无法执行只读命令\n%s\n入参 %s', error instanceof Error ? error.stack : String(error), JSON.stringify(args))
        exec.signal.throwIfAborted()
        return { error: error instanceof WorkflowError ? error.message : '无法通过宿主只读沙箱执行命令。' }
      }
    },
  }
}
