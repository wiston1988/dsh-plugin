import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { isProjectPath, sourceSnapshot, sourceVersion, verificationSource } from '../engine/verification.js'

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'td-aidlc-git-scope-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const write = async (name, content) => {
    const path = join(root, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, content)
  }
  const git = (folder, ...args) => execFileSync('git', args, { cwd: join(root, folder) })
  return { root, write, git }
}

test('共享经验、模板和质量检查配置不计入源码版本或编码计划文件', async t => {
  const { root, write } = await workspace(t)
  const signal = new AbortController().signal
  await write('main.js', '项目源码')
  const initial = await sourceVersion(root, [], signal)
  for (const path of ['aidlc/memory/project.md', 'aidlc/memory/team.md',
    'aidlc/knowledge/GLOSSARY-MAP.md', 'aidlc/knowledge/adr/0001-test.md',
    'aidlc/templates/requirements.md', 'aidlc/sensors/aidlc-required-sections.md',
    'aidlc/stages/inception/requirements-analysis.md']) {
    await write(path, '研发流程资料')
    assert.equal(isProjectPath(path), false)
  }
  assert.equal(await sourceVersion(root, [], signal), initial)
})

test('历史会话的 Go 缓存和工作区构建缓存不影响验证，错误字段明确提示 exclude', async t => {
  const { root, write } = await workspace(t)
  const signal = new AbortController().signal
  await write('td-credit-mcp/go.mod', 'module sample')
  await write('td-credit-mcp/main.go', 'package main')
  const initial = await sourceVersion(root, [], signal)
  await write('td-credit-mcp/.gomodcache/example.org/module/dependency.go', 'package external')
  await write('td-credit-mcp/.gocache2/f0/cache', '编译缓存')
  await write('.build-cache/.gocache/f0/cache', '迁移后的编译缓存')
  assert.equal(await sourceVersion(root, [], signal), initial)
  await write('.aidlc-source-paths.json', '{"version":1,"generated":[".build-cache"]}')
  await assert.rejects(sourceVersion(root, [], signal), /未知字段：generated.*exclude/)
  await write('.aidlc-source-paths.json', '{"version":1,"exclude":[".build-cache"]}')
  assert.match(await sourceVersion(root, [], signal), /^[a-f0-9]{64}$/)
})

test('多仓源码指纹包含 Git 忽略文件，并应用各仓的源码排除规则', async t => {
  const { root, write, git } = await workspace(t)
  const signal = new AbortController().signal
  const version = () => sourceVersion(root, [], signal)
  await write('.gitignore', '/credit-poc/\n')
  git('.', 'init', '-q')
  await write('td-credit-portal/.gitignore', '*.cache\nforced.js\n')
  await write('credit-poc/.gitignore', '.venv/\n')
  git('credit-poc', 'init', '-q')
  git('td-credit-portal', 'init', '-q')
  await write('td-credit-portal/forced.js', '已纳入 Git 的文件')
  git('td-credit-portal', 'add', '-f', '--', 'forced.js')
  await write('td-credit-portal/main.js', '未跟踪的源码')
  await write('credit-poc/app.py', '未跟踪的源码')
  await write('credit-poc/.venv/bin/placeholder', '')
  await symlink(tmpdir(), join(root, 'credit-poc/.venv/bin/python'))
  await write('td-credit-portal/.aidlc-source-paths.json', '{"version":1,"exclude":["output.cache"]}')
  const initial = await version()
  await write('td-credit-portal/output.cache', '忽略的文件')
  await write('credit-poc/.venv/bin/placeholder', '忽略的文件')
  assert.equal(await version(), initial)
  await write('td-credit-portal/program.cache', 'Git 忽略的应用文件')
  assert.notEqual(await version(), initial)
  const afterIgnoredSource = await version()
  await write('td-credit-portal/forced.js', '修改已跟踪文件')
  const changedTracked = await version()
  assert.notEqual(changedTracked, afterIgnoredSource)
  await write('credit-poc/app.py', '修改被外层仓库忽略的子仓源码')
  assert.notEqual(await version(), changedTracked)
  const outside = await mkdtemp(join(tmpdir(), 'td-aidlc-link-source-'))
  t.after(() => rm(outside, { recursive: true, force: true }))
  await writeFile(join(outside, 'source.txt'), '外部源码')
  await symlink(join(outside, 'source.txt'), join(root, 'td-credit-portal/outside'))
  const linked = await version()
  await writeFile(join(outside, 'source.txt'), '外部源码变化')
  assert.notEqual(await version(), linked)
})

test('从 Git 子目录启动时仍使用仓库规则，非 Git 工作区仍校验新增文件', async t => {
  const { root, write, git } = await workspace(t)
  const signal = new AbortController().signal
  await write('repo/.gitignore', '/src/venv/\n')
  await write('repo/src/venv/placeholder', '')
  await write('repo/src/main.js', '项目源码')
  git('repo', 'init', '-q')
  await symlink(tmpdir(), join(root, 'repo/src/venv/python'))
  assert.match(await sourceVersion(join(root, 'repo/src'), [], signal), /^[a-f0-9]{64}$/)
  const initial = await sourceVersion(root, [], signal)
  await write('standalone.txt', '非 Git 文件')
  assert.notEqual(await sourceVersion(root, [], signal), initial)
  await symlink(join(root, 'repo/src/venv/placeholder'), join(root, 'repo/src/points-to-ignored'))
  await assert.rejects(sourceVersion(root, [], signal), /points-to-ignored 指向范围之外/)
})

test('生成物排除可显式纳回源码，工作单元证据只受本单元、依赖和共享输入影响', async t => {
  const { root, write } = await workspace(t)
  const signal = new AbortController().signal
  const snapshot = () => sourceSnapshot(root, ['.m2-repo'], signal, { roots: ['app'] })
  await write('unrelated/main.js', '无关工程')
  await write('app/.aidlc-source-paths.json', '{"version":1,"paths":["dist/bundled.js"],"exclude":["local-cache"]}')
  await write('app/go.mod', 'module app\n')
  await write('app/a.go', '单元一\r\n')
  await write('app/b.go', '单元二\n')
  await write('app/dist/bundled.js', '需要评审的产物')
  const before = await snapshot()
  await write('unrelated/main.js', '变化不进入范围')
  await write('app/vendor/dependency.go', '依赖副本')
  await write('app/dist/generated.js', '普通生成物')
  await write('app/local-cache/entry', '本机缓存')
  await write('app/a.go', '单元一\n')
  assert.equal((await snapshot()).version, before.version)
  const task = { units: [{ id: 'A', dependsOn: [] }, { id: 'B', dependsOn: ['A'] }], implementation: {
    unitPaths: [{ id: 'A', paths: ['app/a.go'] }, { id: 'B', paths: ['app/b.go'] }],
  } }
  const unit = (state, unitId) => verificationSource(task, state, { unitId }, '2.6')
  await write('app/b.go', '仅修改单元二')
  const bEdited = await snapshot()
  assert.equal(unit(before, 'A'), unit(bEdited, 'A'))
  assert.notEqual(unit(before, 'B'), unit(bEdited, 'B'))
  await write('app/a.go', '修改单元二的依赖')
  assert.notEqual(unit(bEdited, 'B'), unit(await snapshot(), 'B'))
  await write('app/dist/bundled.js', '修改显式纳回的源码')
  assert.notEqual((await snapshot()).version, bEdited.version)
})
