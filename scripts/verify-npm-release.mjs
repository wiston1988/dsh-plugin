import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const registry = 'https://registry.npmjs.org/'
const integrity = bytes => 'sha512-' + createHash('sha512').update(bytes).digest('base64')

async function install(name, version) {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-npm-check-'))
  try {
    await writeFile(join(cwd, 'package.json'), '{"private":true}')
    const pnpm = process.env.PNPM_BIN || 'pnpm'
    const args = ['add', name + '@' + version, '--registry=' + registry, '--ignore-scripts',
      '--store-dir=' + join(cwd, 'store'), '--fetch-retries=0', '--ignore-workspace']
    execFileSync(pnpm, args, { cwd, stdio: 'inherit', timeout: 120_000 })
    const installed = JSON.parse(await readFile(join(cwd, 'node_modules', name, 'package.json'), 'utf8'))
    if (installed.name !== name || installed.version !== version) throw new Error('实际安装的插件名称或版本不符。')
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

export async function verifyRelease({ name, version }, archive, {
  request = fetch, now = Date.now, wait = sleep, installPackage = install, timeout = 600_000,
} = {}) {
  if (!/^(@[\w.-]+\/)?[\w.-]+$/.test(name) || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('需要有效的 npm 插件名和正式版本号。')
  }
  const spec = name + '@' + version
  const deadline = now() + timeout
  async function pause(ms, reason) {
    if (now() + ms >= deadline) throw new Error(spec + ' 验证超时，' + reason)
    console.log(reason + '，' + Math.ceil(ms / 1000) + ' 秒后检查。')
    await wait(ms)
  }
  async function get(url) {
    const response = await request(url, { signal: AbortSignal.timeout(30_000), redirect: 'error' })
    if (!response.ok) {
      const body = await response.text()
      const error = new Error(JSON.stringify({ method: 'GET', url, status: response.status,
        headers: Object.fromEntries(response.headers), body }))
      if (![404, 429, 502, 503, 504].includes(response.status)) throw error
      console.warn(error.stack)
      const maxAge = Number(response.headers.get('cache-control')?.match(/\bmax-age=(\d+)/i)?.[1] ?? 0)
      const age = Number(response.headers.get('age') || 0)
      const retry = Number(response.headers.get('retry-after')) || 0
      await pause(Math.max(10, retry, maxAge - age + 2) * 1000, '下载源返回 ' + response.status)
      return null
    }
    return response
  }

  // 只有元数据允许带查询参数。安装包必须验证 DSH 实际使用的原始地址。
  let dist
  let published
  while (!dist) {
    const response = await get(registry + name.replace('/', '%2f') + '?verify=' + now())
    if (!response) continue
    const meta = await response.json()
    const release = meta.versions?.[version]
    published = Date.parse(meta.time?.[version])
    if (meta['dist-tags']?.latest !== version || !release?.dist?.tarball ||
        !release.dist.integrity || !Number.isFinite(published)) {
      await pause(10_000, spec + ' 尚未完整发布为 latest')
      continue
    }
    const url = new URL(release.dist.tarball)
    if (release.name !== name || release.version !== version || url.origin !== new URL(registry).origin ||
        url.search || url.hash || url.username || url.password || !url.pathname.endsWith('.tgz')) {
      throw new Error('npm 版本信息或安装包地址异常，停止验证。')
    }
    dist = release.dist
  }
  if (archive && integrity(await readFile(archive)) !== dist.integrity) throw new Error('本地发布包与 npm 完整性摘要不符。')
  const remaining = published + 10_000 - now()
  if (remaining > 0) await pause(remaining, '等待新发布的安装包同步')
  let response
  while (!response) response = await get(dist.tarball)
  const bytes = await response.arrayBuffer()
  if (response.status !== 200 || integrity(Buffer.from(bytes)) !== dist.integrity) {
    throw new Error('安装包响应或 SHA-512 校验失败，停止发布后续步骤。')
  }
  await installPackage(name, version)
  console.log(spec + ' 验证通过，原始地址、SHA-512 和隔离安装均正常。')
  const result = { version, publishTimestamp: Math.floor(published / 1000), tarball: dist.tarball }
  console.log(JSON.stringify(result))
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [directory = 'td-aidlc', archive, ...extra] = process.argv.slice(2)
    if (extra.length) throw new Error('用法：node scripts/verify-npm-release.mjs [插件目录] [本地发布包路径]')
    await verifyRelease(JSON.parse(await readFile(resolve(directory, 'package.json'), 'utf8')), archive)
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
}
