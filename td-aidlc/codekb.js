import { execFile } from 'node:child_process'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { digest, WorkflowError } from './store.js'

const run = promisify(execFile)
const normalize = text => text.replace(/\r\n/g, '\n')
const safeRelative = path => typeof path === 'string' && path.length > 0 && !isAbsolute(path)
  && !/[\\:\u0000-\u001f]/u.test(path) && (path === '.' || path.split('/').every(part => part && part !== '..' && part !== '.'))

export function scanScope(scan) {
  if (!scan || !safeRelative(scan.reposPath) || !Array.isArray(scan.paths) || !scan.paths.length
    || scan.paths.length > 100 || scan.paths.some(path => !safeRelative(path))) {
    throw new WorkflowError('请指定工作区内的仓库相对路径和要扫描的仓库内相对路径，仓库根目录使用点号。')
  }
  return { reposPath: scan.reposPath, paths: [...new Set(scan.paths)].sort() }
}

export async function identifyCodebase(ctx, workspace, scope, signal) {
  const folder = resolve(workspace, scope.reposPath)
  const git = async args => (await run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
    { cwd: folder, encoding: 'utf8', signal, timeout: 10000 })).stdout.trim()
  try {
    const target = await ctx.fs.resolve(folder, { signal })
    const root = await ctx.fs.resolve(workspace, { signal })
    if (!ctx.fs.contains(root, target) || ctx.fs.processPath(target) !== folder) return null
    if (resolve(await git(['rev-parse', '--show-toplevel'])) !== folder) return null
    const commit = await git(['rev-parse', '--verify', 'HEAD'])
    if (!/^[\da-f]{40,64}$/.test(commit)) return null
    const pathspec = folder === workspace ? ['.', ':(top,exclude)aidlc'] : ['.']
    if (await git(['status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none', '--', ...pathspec])) return null
    const index = await git(['ls-files', '-v', '--stage', '-z', '--', ...pathspec])
    const entries = index.split('\0').filter(Boolean)
    if (!entries.length || entries.some(entry => /^[a-zS] /.test(entry))) return null
    const tracked = entries.map(entry => entry.slice(entry.indexOf('\t') + 1))
    if (!scope.paths.every(path => path === '.' || tracked.some(file => file === path || file.startsWith(`${path}/`)))) return null
    const fingerprint = digest(index)
    const remote = (await git(['remote'])).split('\n').includes('origin') ? await git(['remote', 'get-url', 'origin']) : ''
    const label = (remote.split(/[?#]/)[0].split(/[/:]/).at(-1) || basename(folder)).replace(/\.git$/u, '')
    const name = label.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^\.+|\.+$/g, '').slice(0, 48) || 'repo'
    const key = remote || (relative(workspace, folder).split(sep).join('/') || name)
    return { ...scope, commit, fingerprint, directory: `${name}-${digest(key).slice(0, 12)}` }
  } catch (error) {
    signal.throwIfAborted()
    ctx.logger.warn('无法核验存量仓库代码状态\n%s', error instanceof Error ? error.stack : String(error))
    return null
  }
}

export function createCodeKb(ctx, artifactTarget) {
  const root = scan => join('aidlc', 'codekb', scan.directory, scan.fingerprint)

  async function read(workspace, scan, names, exec) {
    const base = root(scan)
    const dir = await artifactTarget(ctx, workspace, base, exec.signal)
    if ((await ctx.fs.stat(dir, exec.signal))?.type !== 'directory') return null
    const entries = await ctx.fs.listDir(dir, exec.signal)
    for (const entry of entries.toSorted((left, right) => right.name.localeCompare(left.name))) {
      if (entry.type !== 'directory' || !/^[\da-f]{64}$/.test(entry.name)) continue
      const folder = join(base, entry.name)
      try {
        const manifest = await artifactTarget(ctx, workspace, join(folder, 'manifest.json'), exec.signal)
        if ((await ctx.fs.stat(manifest, exec.signal))?.type !== 'file') continue
        const contents = normalize(await ctx.fs.readText(manifest, exec.signal))
        if (digest(contents) !== entry.name) continue
        const record = JSON.parse(contents)
        if (record.fingerprint !== scan.fingerprint || !Array.isArray(record.paths) || record.paths.some(path => !safeRelative(path))
          || !scan.paths.every(path => record.paths.some(covered => covered === '.' || path === covered || path.startsWith(`${covered}/`)))
          || !names.every(name => /^[\da-f]{64}$/.test(record.files?.[name] ?? ''))) continue
        const docs = []
        for (const name of names) {
          const path = join(folder, name)
          const target = await artifactTarget(ctx, workspace, path, exec.signal)
          if ((await ctx.fs.stat(target, exec.signal))?.type !== 'file') break
          const content = normalize(await ctx.fs.readText(target, exec.signal))
          const sha256 = digest(content)
          if (sha256 !== record.files[name]) break
          docs.push({ name, content, path, sha256 })
        }
        if (docs.length === names.length) return { folder, docs }
      } catch (error) {
        exec.signal.throwIfAborted()
        ctx.logger.warn('读取仓库知识库失败\n%s', error instanceof Error ? error.stack : String(error))
      }
    }
    return null
  }

  async function publish(workspace, scan, docs, exec) {
    const entries = docs.map(doc => {
      const content = normalize(doc.content)
      return { ...doc, content, sha256: digest(content) }
    })
    const contents = JSON.stringify({ commit: scan.commit, fingerprint: scan.fingerprint, paths: scan.paths,
      files: Object.fromEntries(entries.map(doc => [doc.name, doc.sha256])) }, null, 2) + '\n'
    const folder = join(root(scan), digest(contents))
    const policy = ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session })
    for (const doc of [...entries, { name: 'manifest.json', content: contents }]) {
      const path = join(folder, doc.name)
      const target = await artifactTarget(ctx, workspace, path, exec.signal)
      const stat = await ctx.fs.stat(target, exec.signal)
      if (stat === undefined) {
        await ctx.fs.writeText(target, doc.content, { kind: 'createIfAbsent' }, exec.signal, policy)
      } else if (stat.type !== 'file' || normalize(await ctx.fs.readText(target, exec.signal)) !== doc.content) {
        throw new WorkflowError(`仓库知识库的发布路径已有不同内容：${path}`)
      }
    }
    return { folder, docs: entries.map(doc => ({ ...doc, path: join(folder, doc.name) })) }
  }

  return { read, publish }
}
