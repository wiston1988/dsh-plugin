import { execFile } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { promisify } from 'node:util'
import { isUtf8 } from 'node:buffer'
import { digest, WorkflowError } from './store.js'
import { isProjectPath } from './verification.js'

const run = promisify(execFile)
async function git(cwd, args, signal, encoding = 'utf8') {
  return (await run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
    { cwd, signal, encoding, timeout: 60_000, maxBuffer: 128 * 1024 * 1024 })).stdout
}

async function entry(path) {
  try {
    return await lstat(path)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

async function repository(workspace, path) {
  if (!isProjectPath(path)) return
  const target = join(workspace, path)
  let folder = (await entry(target))?.isDirectory() ? target : dirname(target)
  for (;;) {
    const marker = await entry(join(folder, '.git'))
    if (marker) return marker.isDirectory() && await realpath(folder) === folder ? folder : undefined
    if (folder === workspace) return
    folder = dirname(folder)
  }
}

export async function reproducibleUnit(workspace, paths, signal) {
  const roots = await Promise.all(paths.map(path => repository(workspace, path)))
  const [root] = roots
  if (!root || roots.some(path => path !== root)) return
  const files = paths.map(path => relative(root, join(workspace, path)) || '.')
  const commit = (await git(root, ['rev-parse', '--verify', 'HEAD'], signal)).trim()
  if (!/^[a-f0-9]{40,64}$/u.test(commit)) return
  const scope = root === workspace ? ['.', ':(top,exclude)aidlc', ':(top,exclude).aidlc'] : ['.']
  if (await git(root, ['status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none', '--', ...scope], signal)) return
  const index = await git(root, ['--literal-pathspecs', 'ls-files', '-v', '-z', '--', ...files], signal)
  if (index.split('\0').some(line => /^[a-zS] /u.test(line))) return
  return { root, commit, files }
}

export async function createUnitWorktree(workspace, baseline, signal) {
  const parent = join(workspace, '.aidlc')
  await mkdir(parent, { recursive: true, mode: 0o700 })
  if (await realpath(parent) !== parent) throw new WorkflowError('工作树目录不能经过符号链接。')
  const directory = await mkdtemp(join(parent, 'unit-'))
  const cwd = join(directory, 'worktree')
  try {
    await git(baseline.root, ['worktree', 'add', '--detach', cwd, baseline.commit], signal)
  } catch (error) {
    if (!await entry(cwd)) await rmdir(directory)
    throw error
  }
  return { ...baseline, cwd }
}

export async function validateTree(workspace, tree, signal) {
  const local = relative(workspace, tree.cwd)
  if (!/^\.aidlc\/unit-[\w-]+\/worktree$/u.test(local) || await realpath(tree.cwd) !== tree.cwd
    || (tree.root !== workspace && !isProjectPath(relative(workspace, tree.root)))
    || await realpath(tree.root) !== tree.root || !/^[a-f0-9]{40,64}$/u.test(tree.commit)
    || (await git(tree.cwd, ['rev-parse', 'HEAD'], signal)).trim() !== tree.commit
    || (await git(tree.cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'], signal)).trim() !== join(tree.root, '.git')) {
    throw new WorkflowError('单元工作树基线或位置变化，已保留现场。')
  }
}

export async function disposeTree(workspace, tree, signal) {
  await validateTree(workspace, tree, signal)
  await git(tree.root, ['worktree', 'remove', '--force', tree.cwd], signal)
  await rmdir(dirname(tree.cwd))
}

export async function treeChanges(workspace, tree, signal) {
  await validateTree(workspace, tree, signal)
  const names = await git(tree.cwd, ['diff', '--no-renames', '--name-only', '-z', 'HEAD'], signal)
    + await git(tree.cwd, ['ls-files', '--others', '--exclude-standard', '-z'], signal)
  const changes = []
  for (const file of new Set(names.split('\0').filter(Boolean))) {
    const path = relative(workspace, join(tree.root, file))
    if (!isProjectPath(file) || !isProjectPath(path) || path.startsWith('.aidlc/')) throw new WorkflowError('工作树包含无效路径。')
    const target = join(tree.cwd, file)
    const info = await entry(target)
    const base = await git(tree.cwd, ['--literal-pathspecs', 'ls-tree', '-z', tree.commit, '--', file], signal)
    if ((info && (!info.isFile() || await realpath(target) !== target)) || (base && !base.startsWith('100'))) {
      throw new WorkflowError('需人工核对符号链接或子模块：' + path)
    }
    const before = base ? await git(tree.cwd, ['show', tree.commit + ':' + file], signal, 'buffer') : null
    const after = info ? await readFile(target, { signal }) : null
    if ([before, after].some(data => data && (!isUtf8(data) || data.includes(0)))
      || (info && Boolean(info.mode & 0o111) !== base.startsWith('100755'))) {
      throw new WorkflowError('二进制或执行权限变更需保留工作树单独处理：' + path)
    }
    changes.push({ path, file, before: before && digest(before), after: after && digest(after) })
  }
  return changes.sort((a,b) => a.path.localeCompare(b.path))
}

export async function mergeText(tree, edit, current, signal, logger, resolved) {
  const next = edit.after === null ? null : await readFile(join(tree.cwd, edit.file), 'utf8')
  if (next !== null && digest(next) !== edit.after) throw new WorkflowError('工作树内容已变化：' + edit.path)
  const hash = current === null ? null : digest(current)
  if (resolved || hash === edit.before || hash === edit.after) return next
  if (current === null || next === null || edit.before === null) return undefined
  const base = await git(tree.cwd, ['show', tree.commit + ':' + edit.file], signal)
  const temp = await mkdtemp(join(dirname(tree.cwd), 'merge-'))
  try {
    const files = ['current', 'base', 'next'].map(name => join(temp, name))
    await Promise.all([current, base, next].map((text, i) => writeFile(files[i], text, { mode: 0o600 })))
    return await git(tree.cwd, ['merge-file', '-p', '--', ...files], signal)
  } catch (error) {
    if (Number.isInteger(error.code) && error.code > 0 && error.code <= 127) {
      logger.warn('三方合并存在冲突\n%s', error.stack)
      return undefined
    }
    throw error
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
