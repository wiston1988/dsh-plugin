import { execFile } from 'node:child_process'
import { lstat, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { WorkflowError } from './store.js'

const run = promisify(execFile)

async function git(cwd, args, signal) {
  return (await run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
    { cwd, signal, encoding: 'utf8', timeout: 30_000 })).stdout
}

async function entry(path) {
  return lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
}

async function repository(workspace, path) {
  for (let folder = dirname(join(workspace, path)); ; folder = dirname(folder)) {
    const marker = await entry(join(folder, '.git'))
    if (marker) return marker.isDirectory() && await realpath(folder) === folder ? folder : undefined
    if (folder === workspace) return
  }
}

export async function reproducibleUnit(workspace, paths, signal) {
  const roots = await Promise.all(paths.map(path => repository(workspace, path)))
  const [root] = roots
  if (!root || roots.some(path => path !== root)) return
  const files = paths.map(path => relative(root, join(workspace, path)).split(sep).join('/'))
  const commit = (await git(root, ['rev-parse', '--verify', 'HEAD'], signal)).trim()
  if (!/^[\da-f]{40,64}$/u.test(commit)) return
  const scope = root === workspace ? ['.', ':(top,exclude)aidlc', ':(top,exclude).aidlc'] : ['.']
  if (await git(root, ['status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none', '--', ...scope], signal)) return
  const index = await git(root, ['--literal-pathspecs', 'ls-files', '-v', '-z', '--', ...files], signal)
  const tracked = index.split('\0').filter(Boolean)
  if (tracked.some(line => /^[a-zS] /u.test(line))) return
  const indexedFiles = new Set(tracked.map(line => line.slice(2)))
  const untrackedInputs = await Promise.all(files.filter(file => !indexedFiles.has(file)).map(file => entry(join(root, file))))
  if (untrackedInputs.some(Boolean)) return
  return { root, commit, files }
}

export async function createUnitWorktree(workspace, baseline, signal) {
  const parent = join(workspace, '.aidlc')
  await mkdir(parent, { recursive: true, mode: 0o700 })
  if (await realpath(parent) !== parent) throw new WorkflowError('工作树目录不能经过符号链接。')
  const directory = await mkdtemp(join(parent, 'unit-'))
  const cwd = join(directory, 'worktree')
  const dispose = async () => {
    await git(baseline.root, ['worktree', 'remove', '--force', cwd])
    await rm(directory, { recursive: true, force: true })
  }
  try {
    await git(baseline.root, ['worktree', 'add', '--detach', cwd, baseline.commit], signal)
  } catch (error) {
    if (await entry(join(cwd, '.git'))) await dispose()
    else await rm(directory, { recursive: true, force: true })
    throw error
  }
  return { cwd, files: baseline.files, dispose }
}
