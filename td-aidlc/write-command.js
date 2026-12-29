import { isUtf8 } from 'node:buffer'
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { WorkflowError } from './store.js'

function contains(root, path) {
  const suffix = relative(root, path)
  return !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith(`..${sep}`)
}

export async function runIsolatedWrite(ctx, workspace, command, snapshot, exec) {
  const shell = ctx.get('shell')
  const sandbox = ctx.get('sandbox')
  if (shell?.sandboxMode === undefined || !sandbox || exec.host !== undefined) {
    throw new WorkflowError('当前执行环境没有支持隔离写入命令的本地沙箱。')
  }
  const temporaryRoot = await realpath(tmpdir())
  const sharedTemp = process.platform === 'win32' ? temporaryRoot : await realpath('/tmp')
  if ([temporaryRoot, sharedTemp].some(root => contains(root, workspace))) {
    throw new WorkflowError('工作区位于系统可写临时目录，无法与写入命令的副本隔离。请使用文件工具。')
  }
  const scratch = await mkdtemp(join(temporaryRoot, 'td-aidlc-write-'))
  try {
    const policy = { workspaceRoot: scratch, mode: 'workspace-write' }
    const backend = await sandbox.confine(['bash', '-c', command.command], policy, exec.signal)
    if (backend.enforcement !== 'full') throw new WorkflowError('当前沙箱无法完整隔离写入命令。')
    for (const [path, identity] of snapshot.records) {
      exec.signal.throwIfAborted()
      if (!['文件', '链接', '外部链接'].includes(identity[0])) continue
      const dest = join(scratch, path)
      const source = join(workspace, path)
      await mkdir(dirname(dest), { recursive: true })
      if (identity[0] === '文件') {
        if (await realpath(source) !== source || !(await lstat(source)).isFile()) {
          throw new WorkflowError(`创建隔离副本时源码路径发生变化：${path}。`)
        }
        await copyFile(source, dest)
      } else {
        const target = identity[0] === '链接' ? relative(dirname(dest), join(scratch, identity[2])) : await realpath(source)
        await symlink(target, dest)
      }
    }
    const workdir = join(scratch, command.cwd)
    await mkdir(workdir, { recursive: true })
    if (await realpath(workdir) !== workdir) throw new WorkflowError('写入命令工作目录经过符号链接。')
    const spec = shell.resolve({ command: command.command, workdir, sandboxPolicy: policy, signal: exec.signal,
      timeoutMs: 120_000, stdoutMaxBytes: 4000, onExpiry: 'kill' })
    const result = await (await shell.execute(spec)).result()
    const noMatch = command.postCheck === true && result.exitCode === 1
    if (result.sandbox?.enforcement !== 'full' || result.sandbox.mode !== 'workspace-write'
      || result.sandbox.denied || result.aborted || result.timedOut || result.signal || (result.exitCode !== 0 && !noMatch)) {
      const error = new WorkflowError(`写入命令未成功完成：${result.stderr?.text?.slice(-650) ?? ''}`)
      ctx.logger.warn('隔离写入命令失败\n%s\n入参 %s\n出参 %s', error.stack, JSON.stringify(command), JSON.stringify(result))
      throw error
    }
    const outputs = []
    for (const path of command.paths) {
      const source = join(scratch, path)
      const info = await lstat(source).catch(error => {
        if (error.code === 'ENOENT') return undefined
        throw error
      })
      if (!info) throw new WorkflowError(`写入命令未生成已批准的输出 ${path}。`)
      if (!info.isFile() || info.size > 8_000_000 || await realpath(source) !== source) {
        throw new WorkflowError(`写入命令输出 ${path} 必须是小于 8 MB 的普通文件。`)
      }
      const bytes = await readFile(source, { signal: exec.signal })
      if (!isUtf8(bytes) || bytes.includes(0)) throw new WorkflowError(`写入命令输出 ${path} 必须是 UTF-8 文本。`)
      outputs.push({ path, text: bytes.toString('utf8') })
    }
    return { outputs, stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode }
  } finally {
    try {
      await rm(scratch, { recursive: true, force: true })
    } catch (error) {
      ctx.logger.warn('清理写入命令隔离副本失败\n%s', error instanceof Error ? error.stack : String(error))
    }
  }
}
