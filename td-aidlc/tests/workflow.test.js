import { compose } from '../engine/composer.js'
import { newTask } from '../engine/task-queue.js'

import { assessment } from './fixtures.js'
import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readdir, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { installAnchor } from './host.js'
import test from 'node:test'
import { apply } from '../index.js'
import { testGaps, observable, fixtureDocuments, fixtureImplementation, fixtureUnit, testDecisions, domainMap, mapPath, orderGlossary } from './fixtures.js'
import { createIntentStore } from '../engine/intent-store.js'
import { digest } from '../engine/store.js'
import { routes } from '../engine/workflow.js'
import { reviewRules } from '../engine/engineering.js'
import { readonlyBashArgs } from '../engine/shell-policy.js'

function fixtureAgent({ label, prompt }) {
  const stage = routes.feature.find(stage => stage.id === (label.startsWith('逆向') ? '1.1' : '1.2'))
  const structured = label.startsWith('评审') ? { findings: [] } : label.startsWith('编码')
    ? { outcome: 'completed', summary: '登记代码改动与现有回归证据。' }
    : { evidence: '已核对仓库。', documents: fixtureDocuments(label.startsWith('逆向') && prompt?.[0].text.includes('"artifacts":["reverse-engineering.md"]')
      ? { ...stage, files: ['reverse-engineering.md'] } : stage) }
  return { result: Promise.resolve({ stopReason: 'completed', structured }) }
}

function withPractices(startActivation) {
  return args => /^(发布工程实践|质量实践核查|开发实践核查|安全实践核查|评审 1\.2)/.test(args.label) ? fixtureAgent(args) : startActivation(args)
}

async function harness(t, subagents = { getProvider: () => true, resolveMaxDepth: () => 1, startActivation: fixtureAgent }, executeCheck) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-workflow-test-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const workspace = join(root, 'workspace')
  const profileDir = join(root, 'profile')
  await mkdir(workspace)
  const hooks = new Map()
  const tools = new Map()
  const guards = new Set()
  const answers = []
  const questions = []
  const summaryQuestions = []
  let fixtureConfirmation = false
  const logs = []
  let exitCode = 0
  const context = {
    profileContext: { dir: profileDir, installAnchor },
    workingDirectory: { ensure: async () => workspace, get: () => workspace },
    fs: {
      resolve: async (path, options) => resolve(options.cwd ?? workspace, path),
      processPath: path => path,
      contains(parent, child) {
        const suffix = relative(parent, child)
        return !isAbsolute(suffix) && !suffix.startsWith('..')
      },
      async stat(path) {
        try {
          const entry = await stat(path)
          return { type: entry.isFile() ? 'file' : 'directory', size: entry.size, version: entry.mtimeMs }
        } catch (error) {
          if (error.code === 'ENOENT') return undefined
          throw error
        }
      },
      async listDir(path) {
        const entries = await readdir(path, { withFileTypes: true })
        return entries.map(entry => ({ name: entry.name, type: entry.isFile() ? 'file' : entry.isDirectory() ? 'directory' : 'other' }))
      },
      readText: path => readFile(path, 'utf8'),
      async writeText(path, contents, expected) {
        await mkdir(dirname(path), { recursive: true })
        if (expected.kind === 'replaceIfVersion') {
          assert.equal((await stat(path)).mtimeMs, expected.version)
          await writeFile(path, contents)
        } else {
          assert.equal(expected.kind, 'createIfAbsent')
          await writeFile(path, contents, { flag: 'wx' })
        }
      },
    },
    tools: { getAll: () => ['read', 'write', 'bash', 'send_message', 'run_code', 'structured_output', 'extra'].map(name => ({ name })), register: definition => tools.set(definition.name, definition), guard: callback => guards.add(callback), execute: executeCheck ?? (async ({ calls }) => {
      const args = JSON.parse(calls[0].arguments)
      return { results: [{ result: { isError: false, value: { kind: 'foreground', cwd: args.workdir, exitCode } } }] }
    }) },
    skills: { register: skill => { assert.match(skill.name, /^td-aidlc(?:-|$)/) } },
    systemPrompt: { section: () => {} },
    userQuestions: {
      async ask({ questions: batch }) {
        if (fixtureConfirmation && batch[0].question.endsWith('是否按以下摘要生成产物？')) {
          summaryQuestions.push(...batch)
          return { answers: [{ id: batch[0].id, selected: ['确认生成'] }] }
        }
        questions.push(...batch)
        return { answers: batch.map(question => {
          const incoming = answers.shift()
          if (typeof incoming === 'function') return incoming(question)
          if (incoming instanceof Error) throw incoming
          const choice = typeof incoming === 'string' ? incoming : incoming?.choice
          return { id: question.id, selected: choice ? [choice] : [], custom: incoming?.comment }
        }) }
      },
    },
    logger: { warn: (_format, stack) => logs.push(stack) },
    effect: callback => callback(),
    on: (key, listener) => hooks.set(key, listener),
    get: key => key === 'subagents' ? subagents : key === 'sandboxPolicy'
      ? { resolve: () => ({ mode: 'workspace-write', workspaceRoot: workspace }) } : undefined,
  }
  function agent(id) {
    return { session: { id, header: {} } }
  }
  const first = agent('chat-1')
  apply(context)
  async function confirmFixture(task, owner = first, docs = fixtureDocuments(task.stage)) {
    const question = docs.find(doc => doc.name.endsWith('-questions.md'))
    if (question) await projectFile({ workspace }, join(task.artifactDirectory, question.name), question.content)
    const checkpoint = (await run({ action: 'status' }, owner)).active.summaryConfirmation
    if (!checkpoint || checkpoint.confirmed) return task
    fixtureConfirmation = true
    try {
      return await run({ ...task.stageCalls.confirm_summary, points: ['按问题文件中的范围与验收条件实施。'] }, owner)
    } finally { fixtureConfirmation = false }
  }
  async function run(args, owner = first, toolName = 'td_aidlc') {
    const tool = tools.get(toolName)
    const execution = { agent: owner, signal: new AbortController().signal }
    if (!args.artifacts || args.stage === '3.1') {
      return tool.execute(args, execution)
    }
    const { artifacts, ...call } = args
    const task = (await tool.execute({ action: 'status' }, execution)).active
    if (task?.artifactDirectory && (call.stage ?? call.reportId?.split(':')[1]) === task.stage.id) {
      for (const doc of artifacts) {
        await projectFile({ workspace }, join(task.artifactDirectory, doc.name), doc.content)
      }
    }
    return tool.execute(call, execution)
  }
  async function full(receipt) {
    if (!receipt.details) return receipt
    let text = ''
    let offset = 0
    do {
      const page = await run({ ...receipt.details, offset })
      assert.equal(page.error, undefined)
      text += page.text
      offset = page.nextOffset
    } while (offset !== null)
    return JSON.parse(text)
  }
  async function verify(task, code = 0, checkId) {
    exitCode = code
    try {
      return await run({ action: 'run_verification', revision: task.revision, checkId })
    } finally {
      exitCode = 0
    }
  }
  async function send(text, { source = 'user', id = 'message-' + ++sendSeq, admit = true } = {}) {
    const message = { id, source: { kind: source }, role: 'user', content: [{ type: 'text', text }] }
    const signal = new AbortController().signal
    const next = async () => admit ? { kind: 'enter', messages: [message] } : { kind: 'reject' }
    return hooks.get('agent/pre-step')({ agent: first, messages: [message], signal }, next)
  }
  let sendSeq = 0
  function guard(execution) {
    for (const callback of guards) {
      const denial = callback({ agent: first, ...execution })
      if (denial) return denial
    }
  }
  async function fileTool(name, args, failure) {
    const exec = { name, arguments: args, token: Symbol(), agent: first, signal: new AbortController().signal }
    const denial = guard(exec)
    if (denial) return { error: denial }
    const path = join(workspace, args.file_path)
    const result = await hooks.get('tools/execute')(exec, async () => {
      if (failure) return { isError: true, error: { message: failure } }
      const intent = await hooks.get('fs/' + name + '-intent')(path, exec, () => undefined)
      if (name === 'write') {
        assert.equal(intent.kind, 'createIfAbsent')
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, args.content, { flag: 'wx' })
      } else {
        assert.equal(intent.version, (await stat(path)).mtimeMs)
        const before = await readFile(path, 'utf8')
        await writeFile(path, before.replace(args.old_string, () => args.new_string))
      }
      return { isError: false, value: { path: args.file_path } }
    })
    return result.isError ? { error: result.error.message } : result.value
  }
  // 阶段用例从一份已确认的任务快照开始。入口协议另用 send 和真实工具调用验证。
  async function begin(command) {
    const [, route, request] = /^\/(\w+) (.+)$/su.exec(command)
    const store = createIntentStore(profileDir, context.logger)
    const state = store.load(workspace)
    const task = newTask({ title: Array.from(request).slice(0,48).join(''), request, route, plan: compose(route, assessment(route)) }, first.session.id)
    task.revision = 1
    task.history.push({ type: '启动任务', at: new Date().toISOString(), session: task.owner, source: '测试准备' })
    store.commit(state, task)
    return hooks.get('agent/pre-step')({ agent: first, messages: [], signal: new AbortController().signal }, async () => ({ kind: 'enter', messages: [] }))
  }
  return { hooks, tools, confirmFixture, summaryQuestions, run, full, send, begin, guard, fileTool, answers, questions, logs, first, agent, verify, workspace, profileDir, restart: () => apply(context) }
}

function triageInput(call, mode = 'light', extra = {}) {
  return { ...call, ...(call.route && { assessment: assessment(call.route, call.request) }), triage: { ...call.triage, mode, existing: '已核对入口与测试，现有实现未覆盖需求。',
    precedent: '未发现冲突的领域决定。', summary: '按请求范围实施并验证。', ...extra } }
}

async function consult(h, text) {
  await h.send(text)
  const pending = (await h.run({ action: 'status' })).intake
  if (pending) {
    const closed = await h.run({ action: 'intake', requestId: pending.requestId, resolution: 'close', reason: '用户仅咨询' })
    assert.equal(closed.kind, 'answered', text)
  }
  assert.equal((await h.run({ action: 'status' })).active, null)
}

async function triage(h, mode = 'light', task, owner) {
  const call = task?.stageCalls.triage ?? (await h.run({ action: 'next' }, owner)).nextCall
  const result = await h.run(triageInput(call, mode), owner)
  assert.equal(result.error, undefined)
  return result
}

async function submit(h, task, extra = {}, owner) {
  if (task.stage.intake) task = await triage(h, 'full', task, owner)
  if (['1.1', '1.2'].includes(task.stage.id) && !task.leadDelivered) {
    const reverse = task.stageCalls.analyze_reverse
    const call = task.stageCalls.discover_practices ?? (reverse.scan.reposPath ? reverse : { ...reverse, scan: { reposPath: '.', paths: ['.'] } })
    task = await h.run(call, owner)
    if (task.stageCalls?.confirm_summary && !task.leadDelivered) {
      task = await h.confirmFixture(task, owner, [])
      task = await h.run(task.stageCalls.discover_practices, owner)
    }
    assert.equal(task.error, undefined)
  }
  if (task.constructionMode === 'unset') {
    h.answers.unshift('逐阶段确认')
    task = await h.run(task.stageCalls.choose_construction_mode, owner)
    assert.equal(task.constructionMode, 'gated')
  }
  if (task.stageCalls?.confirm_summary && task.stage.id !== '1.2') {
    const confirmed = await h.confirmFixture(task, owner, extra.artifacts)
    if (confirmed.confirmed) Object.assign(task, confirmed)
  }
  if (task.reproduction?.outcome === 'pending') {
    task = await h.run(task.stageCalls.run_verification, owner)
    if (task.error) return task
  }
  if (task.stage.id === '2.6' && task.stageCalls?.dispatch_units) {
    task = await h.run(task.stageCalls.dispatch_units, owner)
    if (task.error) return task
    task = await h.run(task.stageCalls.integrate_units, owner)
  }
  return h.run({
    action: 'submit', stage: task.stage.id, revision: task.revision, summary: '本阶段产物已完成。',
    artifacts: fixtureDocuments(task.stage),
    ...(task.stage.id === '3.1' || (task.stage.lightweight && task.stage.id === '2.7') ? { release: { applications: [['订单', '更新', '功能', '', '']], configReview: [['订单', 'src/config.js', '无', '无']] } } : {}),
    ...(task.stage.id === '2.5' ? { implementation: fixtureImplementation(task) } : {}),
    ...extra,
  }, owner)
}

async function skip(h, task) {
  if (task.stage.intake) return triage(h, 'light', task)
  const result = await h.run({ ...task.stageCalls.skip, reason: '本次工作不适用。' })
  assert.equal(result.committed, true, JSON.stringify(result.issues))
  return (await h.run({ action: 'status' })).active
}

async function toRequirements(h, task) {
  const practices = await skip(h, task)
  return submit(h, practices)
}

async function projectFile(h, path, text) {
  const target = join(h.workspace, path)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, text)
  return target
}

function git(h, ...args) {
  return execFileSync('git', ['-c', 'user.name=研发流程测试', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: h.workspace, encoding: 'utf8' })
}

async function advanceTo(h, task, stage, extras = {}) {
  if (task.stage.intake && stage !== '1.1') task = await triage(h, 'light', task)
  while (task.stage?.id !== stage) {
    if (task.stage.gate) h.answers.push('确认并继续')
    const next = await submit(h, task, extras[task.stage.id] ?? {})
    assert.equal(next.error, undefined)
    task = next
  }
  return task
}

test('路线仅包含公司约定的阶段', () => {
  assert.deepEqual(routes.bugfix.map(stage => stage.id), ['1.1', '2.5', '2.6', '2.7'])
  assert.deepEqual(routes.express, routes.bugfix)
  assert.deepEqual(routes.feature.map(stage => stage.id), [
    '1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.7',
    '2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '3.1',
  ])
  for (const route of Object.values(routes)) {
    assert.deepEqual(route.flatMap(stage => stage.gate ?? []), [routes.feature, routes.refactor].includes(route) ? ['需求确认', '编码计划确认', '测试结果验收'] : [])
  }
})

test('快速路线支持确认启动和斜杠启动，并按小型功能的验收条件验证', async t => {
  const events = []
  const h = await redGreenHarness(t, events)
  const request = '给订单列表增加状态筛选'
  const payload = { action: 'start', assessment: assessment('express'), route: 'express', title: request, request }
  assert.equal((await h.run(payload)).active, null)
  assert.equal(h.questions.at(-1).question, `启动快速路线：${request}？`)
  h.answers.push('开始')
  const confirmed = await h.run(payload)
  assert.equal(confirmed.route, 'express')
  assert.equal(confirmed.decisions[0].source, '对话确认')
  h.answers.push('暂停')
  await h.run({ action: 'pause' })

  await h.send('/express')
  await h.send('/express ' + request, { source: 'user-question-reply' })
  assert.equal((await h.run({ action: 'status' })).active, null)
  await h.send('/express ' + request)
  const preview = await h.run((await h.run({ action: 'next' })).triageCall)
  const offered = await h.run(triageInput({ ...preview.proposeCall, route: 'express', title: request, request }, 'light', { category: 'enhancement' }))
  await h.run(offered.nextCall)
  let task = (await h.run({ action: 'status' })).active
  assert.equal(task.route, 'express')
  assert.equal(task.request, request)
  assert.equal(task.decisions[0].source, '用户斜杠命令')
  assert.equal(h.questions.length, 3)
  assert.equal(task.stage.id, '2.5')
  assert.equal(task.stage.gate, null)
  assert.match(h.guard({ name: 'write', arguments: { file_path: 'orders.js' } }), /当前阶段/)

  task = await advanceTo(h, task, '2.7', { '2.5': { implementation: expressPlan() } })
  assert.deepEqual(events.filter(item => item.includes('case')), ['redcase0', 'greencase0', 'redcase1', 'greencase1'])
  assert.match(task.playbook.testing, /按验收条件验证本次改动/)
  task = await h.verify(task)
  const prompts = h.questions.length
  task = await submit(h, task, { test: { outcome: 'passed' } })
  assert.equal(h.questions.length, prompts)
  assert.equal(task.status, 'completed')
  assert.equal(task.route, 'express')
  const plan = await readFile(join(h.workspace, task.artifacts['2.7'].find(file => file.path.endsWith('/发布计划.md')).path), 'utf8')
  assert.match(plan, /\| 订单 \| 更新 \| 功能 \|/)
})

test('跳过非适用扫描，区分计划与编码，人工接受未验证后生成发布计划', async t => {
  const h = await harness(t)
  const payload = { action: 'start', assessment: assessment('feature'), route: 'feature', title: '修复订单超时', request: '修复订单超时并验证回归。' }
  const unconfirmed = await h.run(payload)
  assert.equal(unconfirmed.active, null)
  assert.equal(unconfirmed.tasks.length, 0)
  h.answers.push('开始')
  let task = await h.run(payload)
  assert.equal(task.stage.id, '1.1')
  task = await toRequirements(h, task)
  const { active } = await h.run({ action: 'status' })
  assert.match(active.playbook.check, /每轮只问前置决定已经明确的问题/)
  assert.match(active.writing.find(file => file.name === 'requirements-analysis-questions.md').note, /保留真人原答/)
  task = await submit(h, task)
  assert.equal(task.stage.id, '1.3')
  assert.match(task.intentDirectory, /^\d{6}-修复订单超时$/)
  assert.equal(task.pending.files[0], join('aidlc', 'intents', task.intentDirectory,
    'inception', 'requirements-analysis', 'requirements.md'))
  assert.match(h.questions.at(-1).question, /1\.3 需求分析（需求确认）/)
  assert.match(h.questions.at(-1).id, /^td-aidlc-review:/)
  assert.match(h.questions.at(-1).detail, /- \[requirements\.md\]\(<\/[^\n]+\/inception\/requirements-analysis\/requirements\.md>\)/)
  assert.match(h.questions.at(-1).detail, /- \[阶段评审记录\.md\]\(<\/[^\n]+\/inception\/requirements-analysis\/%E9%98%B6%E6%AE%B5%E8%AF%84%E5%AE%A1%E8%AE%B0%E5%BD%95\.md>\)/)
  assert.equal(task.decisions.at(-1).stage, '1.3')
  assert.equal(task.decisions.at(-1).stageName, '需求分析')
  assert.ok(task.pending)
  assert.match((await submit(h, task)).error, /待验收/)
  h.answers.push('要求修改')
  task = await h.run({ action: 'review' })
  assert.equal(task.pending, null)
  h.answers.push('确认并继续')
  task = await advanceTo(h, await submit(h, task), '2.5')
  assert.equal(task.stage.id, '2.5')
  h.answers.push('确认并继续')
  task = await submit(h, task)
  assert.equal(task.stage.id, '2.6')
  task = await submit(h, task)
  assert.equal(task.stage.id, '2.7')
  assert.match((await submit(h, task, { test: { outcome: 'passed' } })).error, /未验证/)
  h.answers.push('接受未验证风险并继续')
  task = await submit(h, task, { summary: '单测成功，库存下游测试环境不可用。', test: { outcome: 'unverified', followUp: '上线前验证库存服务真实联调。' } })
  assert.equal(task.stage.id, '3.1')
  const prompts = h.questions.length
  const release = (await h.run({ action: 'status' })).active.stageCalls.submit
  assert.equal(release.stage, '3.1')
  assert.equal(release.revision, task.revision)
  assert.equal(Object.hasOwn(release, 'artifacts'), false)
  assert.deepEqual(release.release.applications, [])
  const invalid = await h.run({ ...release, artifacts: [{ name: '发布计划.md', content: '# 发布计划' }],
    release: { applications: [['订单']] } })
  assert.match(invalid.error, /阶段说明.*summary/)
  assert.match(invalid.error, /发布计划由插件按模板生成/)
  assert.match(invalid.error, /release\.applications\[0\] 需要 5 列/)
  assert.deepEqual(invalid.stageCalls.submit, release)
  assert.equal(invalid.issues.length, 3)
  const missing = await h.run({ ...release, summary: '核对配置', release: {
    applications: [['新服务', '迁移', '功能', '', ''], ['前端', '更新', '功能', '', '']],
    configReview: [['新服务', 'report.go', 'EXAMPLE_REPORT_TOKEN', '无']],
    scm: [['新服务', '全部', '生产', '新增', 'EXAMPLE_REPORT_TOKEN', '引用密钥']],
  } })
  assert.match(missing.error, /前端 的配置核对记录/)
  assert.match(missing.error, /environment 缺少 新服务 的配置明细：EXAMPLE_REPORT_TOKEN/)
  assert.match(missing.error, /与配置核对记录不符/)
  task = await h.run({ ...release, summary: '发布前补验库存服务联调。',
    release: { ...release.release, applications: [['订单', '修复超时', '缺陷', '库存', '']],
      configReview: [['订单', 'internal/config/report.go', 'EXAMPLE_REPORT_TOKEN,OLD_TOKEN', 'example.web.service-url']],
      environment: [['订单', '全部', '生产', '新增', 'EXAMPLE_REPORT_TOKEN', '引用密钥'], ['订单', '全部', '生产', '删除', 'OLD_TOKEN', '清理旧键']],
      scm: [['订单', '全部', '生产', '修改', 'example.web.service-url', '旧服务切换到新服务']] } })
  assert.equal(task.status, 'completed')
  assert.equal(h.questions.length, prompts)
  const plan = await readFile(join(h.workspace, task.artifacts['3.1'][0].path), 'utf8')
  assert.match(plan, /库存下游测试环境不可用/)
  assert.match(plan, /上线前验证库存服务真实联调/)
  assert.match(plan, /\| 订单 \| 修复超时 \| 缺陷 \| 库存 \|  \|  \|/)
  assert.match(plan, /\| □ \|/)
  assert.match(plan, /可观测性/)
  assert.match(plan, /#### 环境变量/)
  assert.match(plan, /订单 .*新增 .*EXAMPLE_REPORT_TOKEN/)
  assert.match(plan, /删除 .*OLD_TOKEN/)
  assert.match(plan, /修改 .*example.web.service-url/)
  assert.doesNotMatch(plan, /ConfigMap|工单变更/)
  const phase = task.artifacts['3.1'].find(f => f.path.endsWith('/phase-check-construction.md'))
  const phaseReport = await readFile(join(h.workspace, phase.path), 'utf8')
  assert.match(phaseReport, /^- 1\.1 逆向理解存量系统：/m)
  assert.match(phaseReport, /发布前补验：上线前验证库存服务真实联调/)
})

test('仅有旧目录时不加载旧模板、领域地图和全局决策', async t => {
  const h = await harness(t)
  await projectFile(h, 'aidlc/memory/templates/requirements.md', '## 旧模板专属章节')
  await projectFile(h, 'aidlc/memory/GLOSSARY-MAP.md', '无效的旧地图')
  await projectFile(h, 'aidlc/memory/adr/0001-old.md', '# 旧目录专属决策')
  await h.begin('/feature 修复订单查询')
  await toRequirements(h, (await h.run({ action: 'status' })).active)
  const task = (await h.run({ action: 'status' })).active
  assert.equal(task.writing.find(rule => rule.name === 'requirements.md').template, undefined)
  assert.doesNotMatch(JSON.stringify(await h.run({ action: 'next' })), /旧目录专属决策|0001-old.md|旧模板专属章节/)
})

test('团队模板和需求编号校验通过后才登记产物并请求确认', async t => {
  const h = await harness(t)
  const path = join(h.workspace, 'aidlc/templates/requirements.md')
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, '# 公司需求模板\n\n## 业务目标\n\n## 验收条件\n')
  await h.begin('/feature 修复订单查询')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const status = (await h.run({ action: 'status' })).active
  assert.deepEqual(status.writing.find(rule => rule.name === 'requirements.md').headings, ['业务目标', '验收条件'])
  assert.match((await submit(h, task)).error, /缺少二级章节.*业务目标.*验收条件/)
  const artifacts = fixtureDocuments(task.stage)
  artifacts.find(file => file.name === 'requirements.md').content = '# 需求\n\n## 业务目标\n\n## 验收条件\n'
  assert.match((await submit(h, task, { artifacts })).error, /FR 编号/)
  assert.equal(h.questions.length, 0)
  assert.deepEqual((await h.run({ action: 'status' })).active.artifacts['1.3'], undefined)
  artifacts.find(file => file.name === 'requirements.md').content += '\nFR1 订单查询返回正确结果。\n' + testDecisions
  const submitted = await submit(h, task, { artifacts })
  assert.equal(submitted.pending.files.length, 4)
  assert.equal(h.questions.length, 1)
})

test('只读 Bash 允许查询当前分支和省略描述，逐段拒绝写入及提权', async t => {
  const h = await harness(t)
  h.answers.push('开始')
  await h.run({ action: 'start', assessment: assessment('feature'), route: 'feature', title: '拆分服务', request: '拆分运营服务。' })
  const guard = args => h.guard({ name: 'bash', token: Symbol(), arguments: args })
  const repo = { command: `cd ${h.workspace}/source-service; ls -a; echo ===AGENTS===; head -80 AGENTS.md 2>/dev/null; echo ===CI===; cat .gitlab-ci.yml 2>/dev/null | head -60; echo ===build.sh===; cat build.sh; echo ===VERSION===; cat VERSION; echo ===branch===; git branch --show-current; git log --oneline -3; echo ===Makefile/scripts===; ls scripts; cat Dockerfile | head -30`, description: '盘点仓库' }
  const memory = { command: `ls ${h.workspace}/aidlc/knowledge 2>/dev/null; echo ===; head -60 ${h.workspace}/aidlc/knowledge/GLOSSARY-MAP.md 2>/dev/null; echo ===ADR===; ls ${h.workspace}/aidlc/knowledge/adr 2>/dev/null`, workdir: h.workspace }
  assert.equal(guard(repo), undefined)
  assert.equal(guard(memory), undefined)
  assert.deepEqual(readonlyBashArgs(repo), repo)
  assert.deepEqual(readonlyBashArgs(memory), { ...memory, description: '查询工作区只读信息' })
  for (const command of ['git branch new', 'git branch -D old', 'git branch --show-current new',
    'git branch --show-current && touch file', 'git branch --show-current > file']) {
    assert.match(guard({ command }), /当前阶段未授权/)
  }
  for (const extra of [{ description: 42 }, { run_in_background: true }, { sandbox_permissions: 'require_escalated' }]) {
    assert.match(guard({ ...memory, ...extra }), /当前阶段未授权/)
  }
})

test('阶段结果提供当前修订和产物入口，产物经过正式提交校验', async t => {
  const h = await harness(t)
  h.answers.push('开始')
  await h.run({ action: 'start', assessment: assessment('feature'), route: 'feature', title: '调整订单查询', request: '调整订单查询。' })
  const scan = await triage(h, 'full')
  assert.deepEqual(scan.readTools, ['grep', 'glob', 'read', 'readonly_bash'])
  assert.match(h.guard({ name: 'subagent' }), /analyze_reverse.*readonly_bash/)
  const bash = command => ({ name: 'bash', token: Symbol(), arguments: { command, description: '盘点仓库' } })
  assert.equal(h.guard(bash('cd service-a && find cmd -type f | sort && ls docs/*.md | head -20')), undefined)
  assert.equal(h.guard(bash('git status --short 2>/dev/null')), undefined)
  assert.match(h.guard(bash('ls docs && touch source.go')), /下一步.*td_aidlc/)
  assert.match(h.guard(bash(`mkdir -p "${scan.artifactDirectory}"`)), /用 write 写入/)
  const checked = await h.run({ ...scan.stageCalls.check_codekb, scan: { reposPath: '.', paths: ['.'] } })
  assert.equal(checked.stageCalls.submit.revision, scan.revision + 1)
  assert.equal(checked.artifactDirectory, scan.artifactDirectory)
  assert.match((await h.run({ ...checked.stageCalls.submit, revision: undefined })).error, /analyze_reverse/)
  const requirements = await toRequirements(h, checked)
  const docs = fixtureDocuments(requirements.stage)
  const create = file => ({ name: 'write', arguments: { file_path: file } })
  const documentPath = join(requirements.artifactDirectory, docs[0].name)
  assert.match(h.guard(create(documentPath)), /confirm_summary/)
  const call = (await h.confirmFixture(requirements)).stageCalls.submit
  assert.equal(h.guard(create(documentPath)), undefined)
  assert.match(h.guard(create(join(scan.artifactDirectory, 'business-overview.md'))), /当前阶段/)
  assert.match(h.guard(create(join(requirements.artifactDirectory, '自定义文件.md'))), /本阶段/)
  assert.match(h.guard(create(join('aidlc', 'intents', requirements.intentDirectory, 'requirements.md'))), /td_aidlc.*report/)
  await projectFile(h, join(requirements.artifactDirectory, 'target.md'), docs[0].content)
  await symlink('target.md', join(h.workspace, documentPath))
  assert.match(h.guard(create(documentPath)), /符号链接/)
  for (const doc of docs.slice(1)) await projectFile(h, join(requirements.artifactDirectory, doc.name), doc.content)
  const submitFiles = call
  const denied = await h.run(submitFiles)
  assert.match(denied.error, /符号链接/)
  assert.match(denied.error, /summary/)
  assert.deepEqual(denied.stageCalls.submit, call)
  assert.equal(h.questions.length, 1)
  await rm(join(h.workspace, documentPath))
  await projectFile(h, documentPath, docs[0].content)
  const pending = await h.run({ ...submitFiles, summary: '已核对需求。' })
  assert.deepEqual(pending.stageCalls, { review: { action: 'review' } })
  assert.equal(pending.artifactDirectory, undefined)
  assert.match(h.guard(create(documentPath)), /当前阶段/)
  const official = pending.pending.files.find(path => path.endsWith('/' + docs[0].name))
  assert.equal(official, documentPath)
  assert.match(h.guard({ ...create(official), agent: h.agent('other-chat') }), /冻结/)
  assert.equal(await readFile(join(h.workspace, official), 'utf8'), docs[0].content.trim())
})

test('阶段调用骨架随阶段和修订更新，格式问题一次退回且不触发审批', async t => {
  const h = await harness(t)
  await h.begin('/feature 调整订单查询')
  const pendingScan = await triage(h, 'full')
  const scan = await h.run({ ...pendingScan.stageCalls.analyze_reverse, scan: { reposPath: '.', paths: ['.'] } })
  assert.deepEqual(scan.writing.filter(file => file.required).map(file => file.name), scan.stage.files)
  const artifacts = fixtureDocuments(scan.stage)
  artifacts.find(file => file.name === 'component-inventory.md').content = '# 组件清单'
  const scanFailure = await h.run({ ...scan.stageCalls.submit, artifacts })
  assert.match(scanFailure.error, /阶段说明.*summary/)
  assert.match(scanFailure.error, /component-inventory\.md.*缺少二级章节.*组件清单.*依赖与职责/)
  assert.equal((await h.run({ action: 'status' })).active.revision, scan.revision)

  await h.run({ ...scan.stageCalls.skip, reason: '本次沿用已核对的范围。' })
  const requirements = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.3')
  assert.equal(requirements.stageCalls.submit.stage, '1.3')
  assert.equal(requirements.stageCalls.submit.revision, requirements.revision)
  assert.match(requirements.writing.find(file => file.name === 'traceability.json').note, /"id":"NFR1","kind":"non-functional"/)
  const documents = fixtureDocuments(requirements.stage)
  documents.find(file => file.name === 'requirements.md').content += '\nNFR1 查询应保持现有响应时间。\nNFR2 查询应保留审计记录。'
  const questions = documents.find(file => file.name === 'requirements-analysis-questions.md')
  questions.content = '# 澄清记录\n\n- [Answer]: 保留现有字段。\n[Answer]:'
  const trace = documents.find(file => file.name === 'traceability.json')
  const ids = JSON.parse(trace.content).ids
  ids.push({ id: 'NFR1', kind: 'nonfunctional' }, { id: 'NFR2', kind: 'nonfunctional' })
  trace.content = JSON.stringify({ ids })
  const requirementsFailure = await h.run({ ...requirements.stageCalls.submit, summary: '已分析需求。', artifacts: documents })
  assert.match(requirementsFailure.error, /第 3 行.*列表符号/)
  assert.match(requirementsFailure.error, /第 4 行.*缺少答案/)
  assert.match(requirementsFailure.error, /NFR1 应标为 non-functional/)
  assert.match(requirementsFailure.error, /NFR2 应标为 non-functional/)
  assert.equal(h.questions.length, 0)
  const rejected = (await h.run({ action: 'status' })).active
  assert.equal(rejected.revision, requirements.revision)
  assert.deepEqual(rejected.artifacts, requirements.artifacts)

  questions.content = fixtureDocuments(requirements.stage).find(doc => doc.name === questions.name).content
    .replace(/^\[Answer\]:.*$/m, '### Q1 是否保留字段？\n轮次：1\n依赖：无\n状态：已确认\n[Answer]: 保留现有字段。')
  trace.content = JSON.stringify({ ids: ids.map(row => row.id.startsWith('NFR') ? { ...row, kind: 'non-functional' } : row) })
  await submit(h, requirements, { summary: '已核对需求。', artifacts: documents })
  const pending = (await h.run({ action: 'status' })).active
  assert.deepEqual(pending.stageCalls, { review: { action: 'review' } })
  h.answers.push('确认并继续')
  assert.equal((await h.run(pending.stageCalls.review)).stage.id, '1.4')
})

test('编码计划确认后仅接受当前修订的验证调用', async t => {
  const h = await harness(t)
  await h.begin('/feature 调整订单查询')
  const plan = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  assert.deepEqual(plan.writing.filter(file => file.required).map(file => file.name), plan.stage.files)
  assert.ok(plan.stageCalls.submit.implementation)
  assert.ok(!plan.writing.some(file => file.name === 'traceability.json'))
  assert.equal(plan.writing.find(file => file.name === 'unit-execution-plan.json').required, false)
  h.answers.push('确认并继续')
  await h.run({ ...plan.stageCalls.submit, summary: '已制定编码计划。', artifacts: fixtureDocuments(plan.stage),
    implementation: fixtureImplementation(plan) })
  const coding = (await h.run({ action: 'status' })).active
  assert.deepEqual(coding.stageCalls.run_verification, { action: 'run_verification', revision: coding.revision })
  assert.equal((await h.run({ action: 'run_verification', revision: coding.revision - 1 })).errorCode, 'stale_revision')
  assert.equal((await h.run({ action: 'run_verification' })).revision, coding.revision + coding.implementation.checks.length)
})

test('领域设计一次报告无效追溯目标和缺少的上游功能需求，修正后可直接重提', async t => {
  const h = await harness(t)
  await h.begin('/feature 新增订单查询')
  const requirements = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.3')
  const requirementDocs = fixtureDocuments(requirements.stage)
  const requirementDoc = requirementDocs.find(file => file.name === 'requirements.md')
  requirementDoc.content = requirementDoc.content.replace('\n\n## 非功能需求',
    '\n\nFR2 运营人员查询时可按状态过滤，验收条件为仅返回指定状态的订单。\n\n## 非功能需求')
  requirementDocs.find(file => file.name === 'traceability.json').content = JSON.stringify({
    ids: [{ id: 'FR1', kind: 'functional' }, { id: 'FR2', kind: 'functional' }],
  })
  h.answers.push('确认并继续')
  const afterRequirements = await submit(h, requirements, { artifacts: requirementDocs })
  assert.equal(afterRequirements.stage.id, '1.4')
  const task = await advanceTo(h, afterRequirements, '1.5')
  const { active } = await h.run({ action: 'status' })
  assert.deepEqual(active.expectedTraceability, ['FR1', 'FR2'])
  assert.match(active.writing.find(rule => rule.name === 'traceability.json').note, /expectedTraceability.*decisions\.md/)

  const artifacts = fixtureDocuments(task.stage)
  const trace = artifacts.find(file => file.name === 'traceability.json')
  artifacts.find(file => file.name === 'decisions.md').content += '\n### D1 复用查询服务\n'
  trace.content = JSON.stringify({ coverage: [{ id: 'FR1', status: 'OK', target: 'decisions.md D1' }] })
  const { error } = await submit(h, task, { artifacts })
  assert.match(error, /coverage\[0\].*FR1.*target.*「D1」/)
  assert.match(error, /缺少上游追溯：FR2/)
  assert.match(error, /「components\.md」.*「decisions\.md」/)
  assert.ok(h.logs.some(stack => stack.includes('verifyCoverage')))
  assert.equal((await h.run({ action: 'status' })).active.revision, task.revision)

  trace.content = JSON.stringify({ coverage: [
    { id: 'FR1', status: 'OK', target: 'decisions.md' },
    { id: 'FR2', status: 'OK', target: 'components.md decisions.md' },
  ] })
  const next = await submit(h, task, { artifacts })
  assert.equal(next.error, undefined)
  assert.equal(next.stage.id, '1.6')
})

test('独立评审先阻止有明确问题的提交，再记录通过修改的评审意见', async t => {
  const finding = { artifact: 'requirements.md', finding: '目标与验收要求冲突', remedy: '对齐目标和验收要求' }
  const responses = [[{ ...finding, severity: 'blocking' }], [{ ...finding, severity: 'advisory' }]]
  const h = await harness(t, {
    getProvider: () => true,
    resolveMaxDepth: () => 1,
    startActivation: withPractices(async ({ provider, childId, parent, delivery, prompt }) => {
      assert.match(prompt[0].text, /原始请求.*修复订单查询/)
      assert.match(prompt[0].text, /遗漏分支/)
      assert.match(prompt[0].text, /requirements-analysis-questions.md/)
      assert.equal(h.guard({ name: 'read', agent: h.agent(childId) }), undefined)
      assert.match(h.guard({ name: 'write', agent: h.agent(childId) }), /文档评审/)
      assert.match(h.guard({ name: 'ask_user_question', agent: h.agent(childId) }), /文档评审/)
      assert.equal(provider, 'spawn')
      assert.equal(parent, h.first)
      assert.equal(delivery, 'caller')
      const agent = h.agent(childId)
      assert.match(h.guard({ name: 'bash', agent }), /文档评审/)
      assert.equal(h.guard({ name: 'structured_output', agent }), undefined)
      return { result: Promise.resolve({ stopReason: 'completed', structured: { findings: responses.shift() } }) }
    }),
  })
  await h.begin('/feature 修复订单查询')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  await h.confirmFixture(task)
  const step = await h.run({ action: 'next' })
  const call = { ...step.nextCall, summary: '核对需求', artifacts: fixtureDocuments(task.stage) }
  const correction = await h.run(call)
  assert.equal(correction.kind, 'correct')
  assert.equal(correction.error, undefined)
  assert.match(correction.issues.join('\n'), /目标与验收要求冲突.*对齐目标和验收要求/s)
  assert.equal(h.questions.length, 0)
  const waiting = await h.run({ ...call, ...correction.nextCall, summary: '已对齐目标与验收要求' })
  assert.equal(waiting.reason, 'approval')
  const next = (await h.run({ action: 'status' })).active
  assert.ok(next.pending)
  const report = next.pending.files.find(file => file.endsWith('/阶段评审记录.md'))
  assert.match(await readFile(join(h.workspace, report), 'utf8'), /R-1 建议/)
})

test('任务暂停后可恢复待确认状态并回退', async t => {
  const h = await harness(t)
  await h.begin('/feature 新增导出')
  let firstTask = await toRequirements(h, (await h.run({ action: 'status' })).active)
  assert.equal(firstTask.stage.id, '1.3')
  firstTask = await submit(h, firstTask)
  const path = firstTask.pending.files[0]
  assert.match(path, /^aidlc\/intents\/[^/]+\/inception\/requirements-analysis\//)
  h.answers.push('暂停')
  await h.run({ action: 'pause' })
  h.answers.push('开始')
  const second = await h.run({ action: 'start', assessment: assessment('feature'), route: 'feature', title: '登录修复', request: '修复登录问题。' })
  assert.match((await h.run({ action: 'resume', taskId: firstTask.id })).error, /先暂停/)
  assert.notEqual(second.id, firstTask.id)
  h.answers.push('暂停')
  await h.run({ action: 'pause' })
  h.restart()
  const nextChat = h.agent('chat-2')
  h.answers.push('恢复')
  firstTask = await h.run({ action: 'resume', taskId: firstTask.id }, nextChat)
  assert.equal(firstTask.pending.files[0], path)
  assert.match(h.questions.at(-1).detail, /1\.3 需求分析/)
  const resumed = (await h.run({ action: 'status' }, nextChat)).tasks.find(task => task.id === firstTask.id)
  assert.equal(resumed.stage, '1.3')
  assert.equal(resumed.stageName, '需求分析')
  h.answers.push('确认并继续')
  firstTask = await h.run({ action: 'review' }, nextChat)
  assert.equal(firstTask.stage.id, '1.4')
  h.answers.push('回退')
  firstTask = await h.run({ action: 'rewind', stage: '1.3', reason: '调整数据权限。' }, nextChat)
  assert.equal(firstTask.stage.id, '1.3')
  assert.equal(firstTask.artifacts['1.3'], undefined)
  assert.match(await readFile(join(h.workspace, path), 'utf8'), /## 功能需求/)
})

test('暂停确认服务失败时，只有当前对话的真人斜杠指令可以直接暂停', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复订单过滤')
  const task = (await h.run({ action: 'status' })).active
  h.answers.push(new Error('问答服务暂不可用'))
  assert.match((await h.run({ action: 'pause', taskId: task.id })).error, /发送 \/pause/)
  assert.match(h.logs.at(-1), /问答服务暂不可用/)
  await h.send('/pause', { source: 'user-question-reply' })
  await h.send('/pause', { admit: false })
  assert.equal((await h.run({ action: 'status' })).active.id, task.id)
  assert.match(h.guard({ name: 'bash', arguments: { command: 'npm test' } }), /下一步.*td_aidlc/)
  await h.send('/pause')
  assert.equal(h.questions.length, 1)
  assert.equal((await h.run({ action: 'status' })).active, null)
  assert.equal(h.guard({ name: 'bash', arguments: { command: 'npm test' } }), undefined)
  const saved = createIntentStore(h.profileDir, { warn() {} }).load(h.workspace).tasks[task.id]
  assert.equal(saved.status, 'paused')
  assert.equal(saved.history.at(-1).source, '用户斜杠命令')
})

test('同日同名的新任务使用不同目录并各自保留任务编号', async t => {
  const h = await harness(t)
  const command = '/feature 给订单列表增加状态筛选'
  await h.begin(command)
  const first = (await h.run({ action: 'status' })).active
  assert.match(first.intentDirectory, /^\d{6}-给订单列表增加状态筛选$/)
  h.answers.push('暂停')
  await h.run({ action: 'pause' })
  const folder = join(h.workspace, 'aidlc', 'intents')
  const occupied = join(folder, `${first.intentDirectory}-2`)
  await mkdir(occupied)
  await writeFile(join(occupied, 'notes.md'), '已有文件')
  await h.begin(command)
  const status = await h.run({ action: 'status' })
  assert.equal(status.active.intentDirectory, `${first.intentDirectory}-3`)
  assert.notEqual(status.active.id, first.id)
  assert.equal(status.tasks.find(task => task.id === first.id).status, 'paused')
  assert.equal(await readFile(join(occupied, 'notes.md'), 'utf8'), '已有文件')
  for (const task of [first, status.active]) {
    const contents = await readFile(join(folder, task.intentDirectory, 'aidlc-state.md'), 'utf8')
    assert.ok(contents.includes(`"id":"${task.id}"`))
  }
})

test('新版状态按任务中记载的目录恢复和写入产物', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复订单查询')
  const task = (await h.run({ action: 'status' })).active
  h.answers.push('暂停')
  await h.run({ action: 'pause' })
  const root = join(h.workspace, 'aidlc', 'intents')
  const oldName = `${task.intentDirectory}-${task.id}`
  const oldPath = join(root, oldName)
  await rename(join(root, task.intentDirectory), oldPath)
  const statePath = join(oldPath, 'aidlc-state.md')
  const state = await readFile(statePath, 'utf8')
  await writeFile(statePath, state.replace(`"intentDirectory":"${task.intentDirectory}"`, `"intentDirectory":"${oldName}"`))

  h.restart()
  h.answers.push('恢复')
  const restored = await h.run({ action: 'resume', taskId: task.id })
  assert.equal(restored.intentDirectory, oldName)
  const requirements = await submit(h, await toRequirements(h, restored))
  assert.ok(requirements.pending.files.every(file => file.startsWith(join('aidlc', 'intents', oldName) + '/')))
  assert.deepEqual(await readdir(root), [oldName])
})

test('改动待审批产物会使旧审批失效', async t => {
  const h = await harness(t)
  h.answers.push('开始')
  let task = await h.run({ action: 'start', assessment: assessment('feature'), route: 'feature', title: '修复请求', request: '修复请求。' })
  task = await toRequirements(h, task)
  task = await submit(h, task)
  await writeFile(join(h.workspace, task.pending.files[0]), '未经审批的变更')
  h.answers.push('确认并继续')
  assert.match((await h.run({ action: 'review' })).error, /缺少|标题|FR/)
  assert.equal((await h.run({ action: 'status' })).active.pending, null)
  assert.equal((await h.run({ action: 'status' })).active.stage.id, '1.3')
  assert.ok(h.logs.some(log => log.includes('at ')))
})

test('从 Git 检出接续已确认任务，保留审计并校验阶段产物', async t => {
  const first = await harness(t)
  const second = await harness(t)
  git(first, 'init', '-q')
  await first.begin('/feature 修复订单导出')
  const requirements = await toRequirements(first, (await first.run({ action: 'status' })).active)
  first.answers.push('确认并继续')
  const plan = await advanceTo(first, await submit(first, requirements), '2.5')
  assert.equal(plan.stage.id, '2.5')
  const firstAudit = join(first.workspace, 'aidlc', 'intents', plan.intentDirectory, 'audit')
  const [originalShard] = await readdir(firstAudit)
  const originalText = await readFile(join(firstAudit, originalShard), 'utf8')
  assert.match(originalShard, /^[a-z0-9-]+-[a-f0-9-]{36}\.md$/)
  git(first, 'add', 'aidlc/intents')
  git(first, 'commit', '-qm', '保存阶段进度')
  git(second, '-c', 'core.autocrlf=true', 'clone', '-q', first.workspace, '.')
  const discovered = await second.run({ action: 'status' })
  assert.equal(discovered.active, null)
  assert.equal(discovered.tasks[0].stage, '2.5')
  second.answers.push('恢复')
  const resumed = await second.run({ action: 'resume', taskId: plan.id })
  assert.equal(resumed.stage.id, '2.5')
  assert.equal(resumed.decisions.some(event => event.approval === '确认并继续'), true)
  second.answers.push('确认并继续')
  assert.equal((await submit(second, resumed)).stage.id, '2.6')
  const folder = join(second.workspace, 'aidlc', 'intents', plan.intentDirectory)
  assert.match(await readFile(join(folder, 'aidlc-state.md'), 'utf8'), /2\.6 代码生成/)
  const audit = join(folder, 'audit')
  const shards = await readdir(audit)
  assert.equal(shards.length, 2)
  assert.equal((await readFile(join(audit, originalShard), 'utf8')).replaceAll('\r\n', '\n'), originalText)
  const resumedText = await readFile(join(audit, shards.find(shard => shard !== originalShard)), 'utf8')
  assert.match(resumedText, /恢复任务/)
  assert.match(resumedText, /确认并继续/)
  assert.equal(resumedText.includes('启动任务'), false)
})

test('当前副本从已提交状态补写缺失的审计分片', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复订单导出')
  const first = (await h.run({ action: 'status' })).active
  const audit = join(h.workspace, 'aidlc', 'intents', first.intentDirectory, 'audit')
  const [shard] = await readdir(audit)
  const path = join(audit, shard)
  const original = await readFile(path, 'utf8')
  await rm(path)
  h.restart()
  assert.equal((await toRequirements(h, first)).stage.id, '1.3')
  const recovered = await readFile(path, 'utf8')
  assert.ok(recovered.startsWith(original))
  assert.equal((recovered.match(/启动任务/g) ?? []).length, 1)
  assert.match(recovered.slice(original.length), /阶段完成/)
})

test('子仓库编码计划在审批前校验文件，并提示如何留在流程内修正计划', async t => {
  const h = await harness(t)
  const modified = 'core/src/orders.js'
  const deleted = 'core/src/legacy.js'
  const added = 'portal/core/test/orders.test.js'
  await projectFile(h, 'portal/' + modified, '原实现\n')
  await projectFile(h, 'portal/' + deleted, '旧文件\n')
  await h.begin('/feature 修复订单查询')
  const scan = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const task = await advanceTo(h, scan, '2.5')
  const { checks } = fixtureImplementation(task)
  checks[0].cwd = 'portal'
  const implementation = { ...fixtureImplementation(task), paths: [modified, deleted, added], checks }
  const before = h.questions.length
  const badUnits = await submit(h, task, {
    implementation: { ...implementation, unitPaths: [{ id: 'unknown', paths: [modified] }] },
  })
  assert.match(badUnits.error, /核对单元 unknown/)
  const legacyPaths = await submit(h, task, { implementation })
  assert.match(legacyPaths.error, /core\/src\/orders\.js 在工作区根下不存在.*portal\/core\/src\/orders\.js/)
  assert.match(legacyPaths.error, /core\/src\/legacy\.js 在工作区根下不存在.*portal\/core\/src\/legacy\.js/)
  const fixed = { ...implementation, paths: ['portal/' + modified, 'portal/' + deleted, added], newPaths: [] }
  const unmarked = await submit(h, task, { implementation: fixed })
  assert.match(unmarked.error, /portal\/core\/test\/orders\.test\.js 在工作区内不存在.*implementation\.newPaths/)
  assert.match((await submit(h, task, { revision: task.revision - 1 })).error,
    new RegExp(`2\\.5 编码计划的当前修订号为 ${task.revision}`))
  assert.equal(h.questions.length, before)
  assert.equal((await h.run({ action: 'status' })).active.revision, task.revision)
  assert.match(h.logs.at(-1), /WorkflowError: .*当前修订号[\s\S]*\n\s+at /)

  fixed.newPaths = [added]
  h.answers.push('确认并继续')
  const coding = await submit(h, task, { implementation: fixed })
  assert.equal(coding.stage.id, '2.6')
  assert.match(h.questions.at(-1).detail, /其中拟新增文件\nportal\/core\/test\/orders\.test\.js/)
  assert.match((await submit(h, task, { implementation: fixed })).error, /当前为 2\.6 代码生成.*rewind 回退到 2\.5/)
  assert.match(h.guard({ name: 'edit', arguments: { file_path: modified } }), /接管授权/)
  for (const file_path of fixed.paths) assert.match(h.guard({ name: 'edit', arguments: { file_path } }), /接管授权/)

  h.answers.push('回退')
  const reopened = await h.run({ action: 'rewind', stage: '2.5', reason: '重新核对拟改路径。' })
  assert.equal(reopened.stage.id, '2.5')
  assert.equal(reopened.status, 'active')
  h.answers.push('确认并继续')
  assert.equal((await submit(h, reopened, { implementation: fixed })).stage.id, '2.6')
})

test('未能复用知识库时仍用扫描仓库提示路径，并支持显式新增同名文件', async t => {
  const h = await harness(t)
  const path = 'src/orders.js'
  await projectFile(h, 'portal/' + path, '原实现\n')
  git(h, '-C', 'portal', 'init', '-q')
  git(h, '-C', 'portal', 'add', path)
  git(h, '-C', 'portal', 'commit', '-qm', '提交原实现')
  await projectFile(h, 'portal/' + path, '本地改动\n')
  await h.begin('/feature 修复订单查询')
  const start = await triage(h, 'full')
  const scan = await h.run({ action: 'check_codekb', revision: start.revision, scan: { reposPath: 'portal', paths: [path] } })
  const task = await advanceTo(h, scan, '2.5')
  const implementation = { ...fixtureImplementation(task), paths: [path] }
  assert.match((await submit(h, task, { implementation })).error, /找到对应文件：portal\/src\/orders\.js/)
  h.answers.push('确认并继续')
  const coding = await submit(h, task, { implementation: { ...implementation, newPaths: [path] } })
  assert.equal(coding.stage.id, '2.6')
  assert.deepEqual(coding.implementation.paths, [path])
})

test('仓库知识库在代码与范围吻合时自动复用，其他范围和未提交变更需要重新分析', async t => {
  const h = await harness(t)
  git(h, 'init', '-q')
  await projectFile(h, 'orders/list.js', 'export const orders = []\n')
  await projectFile(h, 'auth/roles.js', 'export const roles = []\n')
  git(h, 'add', 'orders', 'auth')
  git(h, 'commit', '-qm', '添加源码')
  const check = (task, paths) => h.run({ action: 'check_codekb', revision: task.revision, scan: { reposPath: '.', paths } })
  await h.begin('/feature 增加订单过滤')
  const first = await check(await triage(h, 'full'), ['orders'])
  assert.match(first.notice, /analyze_reverse/)
  const scanned = await submit(h, first)
  assert.equal(scanned.stage.id, '1.2')
  const files = scanned.artifacts['1.1']
  assert.equal(files.filter(file => file.path.startsWith('aidlc/codekb/')).length, 9)
  git(h, 'add', 'aidlc')
  git(h, 'commit', '-qm', '保存逆向分析')
  h.answers.push('暂停')
  await h.run({ action: 'pause' })
  await h.begin('/feature 修复角色权限')
  const unmatched = await check(await triage(h, 'full'), ['auth'])
  assert.equal(unmatched.stage.id, '1.1')
  await projectFile(h, 'orders/list.js', 'export const orders = [1]\n')
  const dirty = await check(unmatched, ['orders/list.js'])
  assert.equal(dirty.stage.id, '1.1')
  git(h, 'restore', 'orders/list.js')
  const reused = await check(dirty, ['orders/list.js'])
  assert.equal(reused.stage.id, '1.2', reused.error ?? reused.notice)
  assert.equal(reused.decisions.at(-1).reused, true)
  assert.equal(reused.artifacts['1.1'][0].path, files[0].path)
  const interview = await submit(h, reused)
  const reference = await check(interview, ['orders/list.js'])
  assert.equal(reference.matched, true)
  assert.equal(reference.files.length, 9)
  assert.equal(reference.files[0], files[0].path)
  assert.equal((await h.run({ action: 'next' })).revision, interview.revision)
  assert.deepEqual(h.questions.map(question => question.question), ['暂停研发任务：增加订单过滤？'])
})

test('插件只在专属配置目录写入本机身份，并忽略旧快照', async t => {
  const h = await harness(t)
  const legacy = join(h.profileDir, 'company-workflow')
  const oldSnapshot = join(legacy, digest(h.workspace), '000000000103.json')
  await mkdir(dirname(oldSnapshot), { recursive: true })
  await writeFile(oldSnapshot, '旧快照无需解析')
  await writeFile(join(legacy, 'profile-id'), '旧身份')
  assert.deepEqual((await h.run({ action: 'status' })).tasks, [])
  await h.begin('/express 增加订单状态筛选')
  const { active } = await h.run({ action: 'status' })
  assert.equal(active.route, 'express')
  const config = join(h.profileDir, 'td-aidlc')
  assert.deepEqual(await readdir(config), ['profile-id'])
  assert.match(await readFile(join(config, 'profile-id'), 'utf8'), /^[0-9a-f-]{36}$/)
  assert.equal(await readFile(oldSnapshot, 'utf8'), '旧快照无需解析')
  assert.equal(await readFile(join(legacy, 'profile-id'), 'utf8'), '旧身份')
})

test('同一修订只能提交一次任务状态', async t => {
  const { profileDir, workspace, begin, run } = await harness(t)
  await begin('/feature 增加订单状态筛选')
  const { active } = await run({ action: 'status' })
  const store = createIntentStore(profileDir, { warn: () => {} })
  const first = store.load(workspace)
  const second = store.load(workspace)
  first.tasks[active.id].revision += 1
  second.tasks[active.id].revision += 1
  store.commit(first, first.tasks[active.id])
  assert.throws(() => store.commit(second, second.tasks[active.id]), /已在别处更新/)
  assert.equal(store.load(workspace).tasks[active.id].revision, active.revision + 1)
})

test('feature 逐阶段通过，真实前台证据可提交为通过', async t => {
  const h = await harness(t)
  h.answers.push('开始')
  let task = await h.run({ action: 'start', assessment: assessment('feature'), route: 'feature', title: '新增导出', request: '按权限导出订单。' })
  const completed = []
  async function withInteractionCoverage(stage, target) {
    const id = 'UX1.1.1'
    const { active } = await h.run({ action: 'status' })
    assert.deepEqual(active.expectedTraceability, ['FR1', id])
    const artifacts = fixtureDocuments(stage)
    const trace = artifacts.find(file => file.name === 'traceability.json')
    const { coverage } = JSON.parse(trace.content)
    trace.content = JSON.stringify({ coverage: [...coverage, { id, status: 'OK', target }] })
    return artifacts
  }
  while (task.stage && task.stage.id !== '2.7') {
    completed.push(task.stage.id)
    if (task.stage.gate) h.answers.push('确认并继续')
    if (task.stage.id === '1.4') {
      const artifacts = fixtureDocuments(task.stage)
      artifacts.find(file => file.name === 'interaction-spec.md').content += '\n\nUX1.1.1 对应 FR1，查询失败时展示重试入口。'
      task = await submit(h, task, { artifacts })
    } else if (task.stage.id === '1.6') {
      const artifacts = fixtureDocuments(task.stage)
      const graph = artifacts.find(file => file.name === 'unit-of-work-dependency.md')
      const original = graph.content
      graph.content = original.replace('"depends_on":[]', '"depends_on":["U1"]')
      assert.match((await submit(h, task, { artifacts })).error, /依赖图包含.*循环/)
      graph.content = original.replace(/^\{"units":.*$/m, JSON.stringify({ units: [fixtureUnit('U1'), fixtureUnit('U2', ['U1'])] }))
      task = await submit(h, task, { artifacts })
    } else if (task.stage.id === '2.1') {
      task = await submit(h, task, { artifacts: await withInteractionCoverage(task.stage, 'functional-spec.md') })
    } else if (task.stage.id === '2.6') {
      assert.match((await h.run({ action: 'submit', revision: task.revision, stage: '2.6', summary: '未实施。', artifacts: fixtureDocuments(task.stage) })).error, /派发/)
      assert.match((await h.run({ action: 'complete_unit', unitId: 'U1', revision: task.revision })).error, /授权接管/)
      task = await h.run(task.stageCalls.dispatch_units)
      assert.deepEqual(task.unitWave.units, ['U1'])
      task = await h.run(task.stageCalls.integrate_units)
      h.restart()
      task = (await h.run({ action: 'status' })).active
      assert.equal(task.units[0].completion, '登记代码改动与现有回归证据。')
      task = await h.run(task.stageCalls.dispatch_units)
      assert.deepEqual(task.unitWave.units, ['U2'])
      task = await h.run(task.stageCalls.integrate_units)
      task = await submit(h, task, { artifacts: await withInteractionCoverage(task.stage, 'code-summary.md') })
    } else {
      task = await submit(h, task)
    }
    assert.equal(task.error, undefined)
  }
  task = await h.verify(task)
  const evidence = task.verification
  h.answers.push('确认并继续')
  task = await h.full(await submit(h, task, { test: { outcome: 'passed' } }))
  assert.equal(task.stage.id, '3.1')
  assert.equal(task.testRisk, null)
  assert.ok(task.artifacts['1.7'].some(f => f.path.endsWith('/phase-check-inception.md')))
  assert.deepEqual(completed, routes.feature.slice(0, -2).map(stage => stage.id))
  const report = await readFile(join(h.workspace, task.artifacts['2.7'].find(f => f.path.endsWith('/test-results.md')).path), 'utf8')
  for (const run of evidence) assert.ok(report.includes(run.callId))
  assert.match(report, /代码版本 [a-f0-9]{64}/)
  task = await h.full(await submit(h, task, { artifacts: [] }))
  assert.equal(task.status, 'completed')
  const intentRoot = join('aidlc', 'intents', task.intentDirectory)
  for (const { id, directory } of routes.feature) {
    const files = task.artifacts[id]
    assert.ok(files.length)
    const folder = join(intentRoot, directory)
    assert.ok(files.every(({ path }) => dirname(path) === folder))
  }
  assert.ok(task.artifacts['1.1'].some(({ path }) =>
    path === join(intentRoot, 'inception', 'reverse-engineering', 'business-overview.md')))
})

test('指定路线仍经真人原文、五维评估和启动授权，重复消息不重启', async t => {
  const h = await harness(t)
  const text = '/feature 给订单增加导出'
  await h.send(text, { source: 'user-question-reply' })
  await h.send(text, { admit: false })
  assert.equal((await h.run({ action: 'status' })).intake, undefined)
  await h.send(text, { id: 'feature-1' })
  assert.equal((await h.run({ action: 'status' })).active, null)
  const preview = await h.run((await h.run({ action: 'next' })).triageCall)
  assert.equal(preview.requestedRoute, 'feature')
  const call = triageInput({ ...preview.proposeCall, title: '订单', route: 'feature' }, 'light', { category: 'enhancement' })
  assert.match((await h.run({ ...call, assessment: undefined })).error, /五维/)
  const proposal = await h.run(call)
  h.answers.push('开始')
  let task = await h.run(proposal.nextCall)
  assert.equal(task.request, '给订单增加导出')
  assert.equal(task.decisions[0].source, '用户斜杠命令')
  assert.equal(task.stage.id, '1.1')
  assert.equal(task.stage.optional, false)
  assert.equal(h.questions.length, 1)
  await h.send(text, { id: 'feature-1' })
  assert.equal((await h.run({ action: 'status' })).active.id, task.id)
  task = await submit(h, task)
  task = await submit(h, task)
  task = await submit(h, task)
  assert.equal(task.stage.id, '1.3')
  assert.ok(task.pending)
})

test('编码门禁校验原生写入、PTC 子调用和计划摘要', async t => {
  const h = await harness(t)
  const target = 'src/orders.js'
  const edit = { name: 'edit', arguments: { file_path: target } }
  const patch = { name: 'apply_patch', arguments: { input: `*** Begin Patch\n*** Add File: ${target}\n+修复\n*** End Patch` } }
  assert.equal(h.guard(patch), undefined)
  await h.begin('/feature 修复订单')
  let task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  task = await advanceTo(h, task, '2.5')
  task = await submit(h, task, { implementation: { ...fixtureImplementation(task), paths: [target] } })
  assert.ok(task.pending)
  assert.match(h.guard(patch), /未授权/)
  assert.match(h.guard({ ...edit, parent: {} }), /未授权/)
  assert.match(h.guard({ name: 'bash', arguments: { command: 'npm test' } }), /下一步.*td_aidlc/)
  assert.equal(h.guard({ name: 'read', arguments: { file_path: target } }), undefined)
  assert.match(h.guard({ name: 'write', arguments: { file_path: 'aidlc/codekb/project/architecture.md' } }), /td_aidlc/)
  h.answers.push('确认并继续')
  task = await h.run({ action: 'review' })
  assert.match(h.guard(patch), /接管授权/)
  assert.match(h.guard({ ...edit, parent: {} }), /接管授权/)
  assert.match(h.guard({ name: 'write', arguments: { file_path: 'src/other.js' } }), /接管授权/)
  const extraPatch = { name: 'apply_patch', arguments: {
    input: `*** Begin Patch\n*** Add File: ${target}\n+修复\n *** Add File: src/other.js\n+其他改动\n*** End Patch`,
  } }
  assert.match(h.guard(extraPatch), /接管授权/)
  const differentPath = { name: 'apply_patch', arguments: {
    input: `*** Begin Patch\n*** Add File:  ${target}\n+其他改动\n*** End Patch`,
  } }
  assert.match(h.guard(differentPath), /接管授权/)
  const plan = task.artifacts['2.5'][0].path
  await projectFile(h, plan, '变更批准后的内容')
  assert.match(h.guard(edit), /已变更/)
  assert.match((await submit(h, task)).error, /已变更/)
  assert.match(h.guard({ name: 'bash', arguments: { command: 'npm test' } }), /已变更/)
  h.answers.push('暂停')
  await h.run({ action: 'pause' })
  assert.equal(h.guard(patch), undefined)
})

test('阶段检查在审批前执行，阻断报告留存且警告不妨碍通过', async t => {
  let state = 'failed'
  const executed = []
  const h = await harness(t, undefined, async ({ calls, agent }) => {
    const args = JSON.parse(calls[0].arguments)
    assert.equal(agent, h.first)
    executed.push(args)
    if (state === 'unavailable') return { results: [{ result: { isError: true, error: { message: '工具不可用' } } }] }
    return { results: [{ result: { isError: false, value: { kind: 'foreground', cwd: args.workdir, exitCode: state === 'failed' ? 1 : 0 } } }] }
  })
  const checks = {
    'acceptance-heading': { default_severity: 'blocking', check: 'heading', artifact: 'requirements.md', value: '功能需求' },
    'test-dry-run': { default_severity: 'blocking', command: 'npm run check', timeout_seconds: 10 },
    'suggest-convention': { default_severity: 'advisory', check: 'contains', artifact: 'requirements.md', value: '跨端数据' },
  }
  await projectFile(h, 'aidlc/stages/inception/requirements-analysis.md',
    ['---', 'sensors:', ...Object.keys(checks).map(id => `  - ${id}`), '---', ''].join('\n'))
  for (const [id, fields] of Object.entries(checks)) {
    const manifest = { id, kind: 'deterministic', fire_on: 'gate', ...fields }
    await projectFile(h, `aidlc/sensors/aidlc-${id}.md`,
      ['---', ...Object.entries(manifest).map(([key, value]) => `${key}: ${JSON.stringify(value)}`), '---', ''].join('\n'))
  }
  await h.begin('/feature 修复订单')
  let task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  for (const [checkState, outcome] of [['failed', '失败'], ['unavailable', '未验证']]) {
    state = checkState
    assert.equal((await h.run({ action: 'status' })).active.qualityChecks.length, 3)
    h.answers.push('执行检查')
    task = await submit(h, task)
    assert.match(task.error, /存在阻断项/)
    assert.equal(task.checks.find(check => check.id === 'test-dry-run').outcome, outcome)
    assert.match(h.questions.at(-1).question, /质量检查命令/)
    assert.ok(task.decisions.at(-1).files[0].path.endsWith('/阶段质量检查.md'))
  }
  state = 'passed'
  h.answers.push('执行检查')
  task = await submit(h, task)
  assert.ok(task.pending)
  assert.equal(h.questions.length, 4)
  assert.equal(executed.length, 3)
  assert.equal(executed[0].timeoutMs, 10_000)
  const report = task.pending.files.find(file => file.endsWith('/阶段质量检查.md'))
  assert.match(await readFile(join(h.workspace, report), 'utf8'), /suggest-convention · 失败/)
})

test('阶段引用独立 Sensor，写入检查只提示，门禁检查可阻断', async t => {
  const h = await harness(t)
  const binding = 'aidlc/stages/inception/requirements-analysis.md'
  const manifest = (id, fireOn, matches) => `---\nid: ${id}\nkind: deterministic\ncheck: contains\nfire_on: ${fireOn}\ndefault_severity: blocking\nartifact: requirements.md\nvalue: 已同步\n${matches ? `matches: '${matches}'\n` : ''}---\n`
  await projectFile(h, binding, '---\nsensors:\n  - write-note\n  - gate-check\n  - other-file\n---\n')
  await projectFile(h, 'aidlc/sensors/aidlc-write-note.md', manifest('write-note', 'write', '*.md'))
  await projectFile(h, 'aidlc/sensors/aidlc-other-file.md', manifest('other-file', 'gate', '*.json'))
  await h.begin('/feature 修复订单')
  const practices = await triage(h)
  const firstPass = await h.run(practices.stageCalls.discover_practices)
  const confirmed = await h.confirmFixture(firstPass, h.first, [])
  const discovered = await h.run(confirmed.stageCalls.discover_practices)
  const receipt = await h.run({ ...discovered.stageCalls.report, summary: '已核对实践。', artifacts: fixtureDocuments(discovered.stage) })
  assert.equal(receipt.committed, true)
  assert.match(receipt.issues.join('\n'), /缺失的 Sensor gate-check/)
  assert.match((await h.run({ action: 'status' })).error, /缺失的 Sensor gate-check/)
  await projectFile(h, 'aidlc/sensors/aidlc-gate-check.md', manifest('gate-check', 'gate', '*.md'))
  const status = (await h.run({ action: 'status' })).active
  assert.deepEqual(status.qualityChecks.map(check => [check.id, check.severity, check.fireOn]), [
    ['write-note', 'advisory', 'write'], ['gate-check', 'blocking', 'gate'], ['other-file', 'blocking', 'gate'],
  ])
  const task = await submit(h, status)
  assert.match(task.error, /存在阻断项/)
  assert.deepEqual(task.checks.map(check => [check.id, check.outcome]), [['write-note', '失败'], ['gate-check', '失败']])
})

test('阶段观察随产物保留，可复用纠正在重新审批前单独确认', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复订单')
  let task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const diary = join(h.workspace, task.memoryPath)
  assert.match(await readFile(diary, 'utf8'), /## 取舍/)
  const note = { action: 'note_memory', revision: task.revision, stage: '1.3',
    observation: { topic: '取舍', text: '保留既有订单筛选入口。' } }
  await h.run(note)
  await h.run(note)
  const observation = await readFile(diary, 'utf8')
  assert.equal(observation.match(/保留既有订单筛选入口/g).length, 1)
  const correction = '订单验收应始终覆盖多租户隔离。'
  h.answers.push({ choice: '要求修改', comment: correction })
  task = await submit(h, task)
  task = await h.run({ action: 'propose_learning', revision: task.revision, stage: '1.3',
    learning: { topic: '测试约定', text: correction } })
  h.answers.push('为团队保留', '确认并继续')
  task = await submit(h, task)
  assert.equal(task.stage.id, '1.4')
  assert.match(h.questions.at(-2).question, /后续任务/)
  assert.match(h.questions.at(-1).question, /需求确认/)
  assert.match(h.questions.at(-1).detail, /memory\.md/)
  assert.equal(await readFile(diary, 'utf8'), observation)
  const { learnings } = (await h.run({ action: 'status' })).active
  assert.deepEqual(learnings.map(item => [item.text, item.scope, item.stage]), [[correction, 'team', '1.3']])
  assert.ok(task.decisions.some(item => item.type === '保存研发经验' && item.approval === '为团队保留'))
})

test('独立记录经验无需研发任务，已有任务的状态也保持原样', async t => {
  const h = await harness(t)
  const learning = { topic: '测试约定', text: '订单查询要覆盖多租户隔离。' }
  const args = { action: 'remember', learning }
  h.answers.push('不保留')
  assert.equal((await h.run(args)).notice, '这条经验未保存。')
  assert.deepEqual(await readdir(h.workspace), [])

  h.answers.push('为本项目保留')
  assert.match((await h.run(args)).notice, /aidlc\/memory\/project\.md/)
  assert.deepEqual(await readdir(join(h.workspace, 'aidlc')), ['memory'])
  const memory = join(h.workspace, 'aidlc', 'memory')
  assert.deepEqual(await readdir(memory), ['project.md'])
  const project = join(memory, 'project.md')
  const contents = await readFile(project, 'utf8')
  assert.match(contents, /^## 测试约定\n\n<!-- td-aidlc-learning: [\dTZ:.\-]+ -->\n- 订单查询要覆盖多租户隔离。\n$/)

  await h.begin('/feature 支持按条件导出')
  const before = (await h.run({ action: 'status' })).active
  assert.equal(before.learnings[0].text, learning.text)
  const teamRule = { topic: '通用约定', text: '导出任务共用批量处理组件。' }
  h.answers.push('为团队保留')
  const saved = await h.run({ action: 'remember', learning: teamRule }, h.agent('chat-2'))
  assert.match(saved.notice, /aidlc\/memory\/team\.md/)
  h.answers.push('为本项目保留')
  await h.run(args)
  assert.equal(await readFile(project, 'utf8'), contents)
  const { learnings, ...after } = (await h.run({ action: 'status' })).active
  const { learnings: original, ...task } = before
  assert.deepEqual(after, task)
  assert.deepEqual(learnings.find(item => item.scope === 'project'), original[0])
  assert.equal(learnings.find(item => item.scope === 'team').text, teamRule.text)
})

test('手写 Markdown 经验可复用，新经验追加到对应话题', async t => {
  const h = await harness(t)
  const memory = join(h.workspace, 'aidlc', 'memory')
  await mkdir(memory, { recursive: true })
  const project = join(memory, 'project.md')
  await writeFile(project, '# 项目经验\n\n## 测试约定\n\n- 优先使用共享测试数据。\n\n```md\n- 这条只是示例。\n```\n\n## 禁止事项\n\n- 禁止提交真实客户数据。\n')
  const learning = { topic: '测试约定', text: '覆盖退款场景。\n  包括部分退款。' }
  h.answers.push('为本项目保留')
  const result = await h.run({ action: 'remember', learning })
  assert.match(result.notice, /aidlc\/memory\/project\.md/)
  assert.match(await readFile(project, 'utf8'), /```\n\n<!-- td-aidlc-learning: [\dTZ:.\-]+ -->\n- 覆盖退款场景。\n    包括部分退款。\n\n## 禁止事项/)
  await h.begin('/feature 支持按条件导出')
  const { learnings } = (await h.run({ action: 'status' })).active
  assert.deepEqual(new Set(learnings.map(item => item.text)), new Set([
    '优先使用共享测试数据。', '禁止提交真实客户数据。', learning.text,
  ]))
})

test('确认的长期做法供新任务读取，拒绝的经验不会写入', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复订单')
  let task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  h.answers.push({ choice: '要求修改', comment: '订单相关验收统一补一条多租户回归。' })
  task = await submit(h, task)
  assert.equal(task.learningCandidate.stage, '1.3')
  const args = { action: 'remember', revision: task.revision,
    learning: { topic: '测试约定', text: task.learningCandidate.text } }
  h.answers.push('不保留')
  await h.run(args)
  assert.deepEqual((await h.run({ action: 'status' })).active.learnings, [])
  h.answers.push('为团队保留')
  task = await h.run(args)
  assert.match(task.notice, /aidlc\/memory\/team\.md/)
  h.answers.push('为团队保留')
  const repeated = await h.run({ ...args, revision: task.revision })
  assert.equal(repeated.revision, task.revision)
  h.answers.push('暂停')
  await h.run({ action: 'pause' })
  h.restart()
  await h.begin('/feature 支持按条件导出')
  const next = (await h.run({ action: 'status' })).active
  assert.equal(next.learnings.length, 1)
  assert.equal(next.learnings[0].scope, 'team')
  assert.equal(next.learnings[0].stage, '1.3')
  assert.match(next.learnings[0].text, /多租户/)
})

test('并行子 Agent 在第一批同时运行，按批准范围合入后才放行依赖单元', async t => {
  const started = []
  const releases = new Map()
  const provider = {
    getProvider: () => true,
    resolveMaxDepth: () => 1,
    capacityOf: () => ({ running: 0, limit: 2 }),
    async startActivation({ label, childId, cwd, prompt }) {
      if (label.startsWith('合并冲突')) return { result: Promise.resolve({ stopReason: 'completed', structured: { outcome: 'conflict', summary: '文件已变化' } }) }
      if (!label.startsWith('编码')) return fixtureAgent({ label })
      const input = JSON.parse(prompt[0].text.split('\n').at(-1))
      const isolated = cwd !== h.workspace
      if (isolated) {
        const file = join(cwd, input.files[0].path)
        const write = path => h.guard({ agent: h.agent(childId), name: 'write', arguments: { file_path: path } })
        assert.match(cwd, /\.aidlc\/unit-/)
        assert.equal(write(file), undefined)
        assert.match(write(join(h.workspace, input.files[0].path)), /本单元工作树/)
        await mkdir(dirname(file), { recursive: true })
        await writeFile(file, `new ${input.unit}\n`)
      } else {
        const path = join(cwd, input.files[0].path)
        assert.equal(h.guard({ agent: h.agent(childId), name: 'write', arguments: { file_path: path } }), undefined)
        await writeFile(path, 'new ' + input.unit + '\n')
      }
      assert.equal(h.guard({ agent: h.agent(childId), name: 'read' }), undefined)
      started.push(input.unit)
      return { result: new Promise(resolve => releases.set(input.unit, () => resolve({ stopReason: 'completed',
        structured: { summary: `完成 ${input.unit}`, outcome: 'completed' },
      }))) }
    },
  }
  const h = await harness(t, provider)
  await projectFile(h, 'service-a/first.txt', 'original\n')
  git(h, 'init', '-q')
  git(h, 'add', 'service-a/first.txt')
  git(h, 'commit', '-qm', '初始化工作树基线')
  await h.begin('/feature 新增订单')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.6')
  const unitArtifacts = sliceDocuments(task.stage, [fixtureUnit('U1'), fixtureUnit('U2'), fixtureUnit('U3', ['U1', 'U2'])])
  task = await submit(h, task, { artifacts: unitArtifacts })
  task = await advanceTo(h, task, '2.5')
  const scopes = [
    { id: 'U1', assignment: '实现目录一', paths: ['service-a/first.txt'] },
    { id: 'U2', assignment: '实现目录二', paths: ['service-b/second.txt'] },
    { id: 'U3', assignment: '汇合两个单元', paths: ['service-a/third.txt'] },
  ]
  h.answers.push('确认并继续')
  task = await submit(h, task, {
    implementation: { ...fixtureImplementation(task), paths: scopes.flatMap(unit => unit.paths), unitPaths: scopes },
    artifacts: [...fixtureDocuments(task.stage), { name: 'unit-execution-plan.json', content: JSON.stringify({ units: scopes }) }],
  })
  assert.match(h.guard({ name: 'subagent' }), /dispatch_units/)
  const dispatch = () => h.run(task.stageCalls.dispatch_units)
  const wave = dispatch()
  const waitFor = async count => {
    for (let attempt = 0; started.length < count && attempt < 1200; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    assert.equal(started.length, count, JSON.stringify(h.logs))
  }
  await waitFor(2)
  assert.deepEqual([...started].sort(), ['U1', 'U2'])
  releases.get('U1')()
  releases.get('U2')()
  task = await wave
  assert.equal(task.mode, 'parallel')
  assert.deepEqual(task.unitWave.units, ['U1', 'U2'])
  assert.equal(task.stageCalls.dispatch_units, undefined)
  assert.equal(task.stageCalls.amend_plan, undefined)
  assert.deepEqual(task.stageCalls.integrate_units, { action: 'integrate_units', revision: task.revision })
  assert.deepEqual(task.stageCalls.discard_unit_wave, { action: 'discard_unit_wave', revision: task.revision, reason: '' })
  assert.match((await h.run({ action: 'dispatch_units', revision: task.revision })).error, /上一批/)
  const integrate = () => h.run(task.stageCalls.integrate_units)
  const first = await projectFile(h, 'service-a/first.txt', 'someone else\n')
  assert.match((await integrate()).error, /已变化/)
  assert.equal(await readFile(first, 'utf8'), 'someone else\n')
  await assert.rejects(readFile(join(h.workspace, 'service-b/second.txt'), 'utf8'), { code: 'ENOENT' })
  await writeFile(first, 'original\n')
  h.restart()
  task = (await h.run({ action: "status" })).active
  task = await integrate()
  assert.deepEqual(task.readyUnits, ['U3'])
  assert.equal(await readFile(first, 'utf8'), 'new U1\n')
  assert.equal(await readFile(join(h.workspace, 'service-b/second.txt'), 'utf8'), 'new U2\n')
  const last = dispatch()
  await waitFor(3)
  assert.equal(started.at(-1), 'U3')
  releases.get('U3')()
  task = await last
  assert.equal(task.mode, 'serial')
  assert.match(task.notice, /已按串行方式调度/)
  task = (await h.run({ action: "status" })).active
  task = await integrate()
  task = await submit(h, task)
  assert.equal(task.stage.id, '2.7')
  task = await h.verify(task, 1, 'regression')
  const callId = task.verification[0].callId
  const plan = task.artifacts['2.5']
  task = await h.full(await submit(h, task, { test: { outcome: 'failed', failure: {
    category: 'code', diagnosis: '订单过滤错误。', fix: '修正过滤条件。', impact: '仅影响 U1。', callId, units: ['U1'],
  } } }))
  assert.equal(task.stage.id, '2.6')
  assert.deepEqual(task.units.filter(unit => !!unit.completion).map(unit => unit.id), ['U2', 'U3'])
  assert.deepEqual(task.repair.units, ['U1'])
  assert.equal(task.units[0].verification, undefined)
  assert.ok(task.units[1].verification.length)
  assert.deepEqual(task.artifacts['2.5'], plan)
  assert.deepEqual(task.implementation.unitPaths.map(unit => unit.id), ['U1', 'U2', 'U3'])
})

test('自动回退用真实失败证据、复用编码计划并保留三次回退记录', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复订单')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.7')
  const failure = { category: 'code', diagnosis: '过滤分支错误。', fix: '修复分支。', impact: '订单查询。' }
  assert.match((await submit(h, task, { test: { outcome: 'failed', failure } })).error, /未验证/)
  task = await h.verify(task, 1, 'regression')
  task = await submit(h, task, { test: { outcome: 'failed', failure: { category: 'environment', diagnosis: '数据库不可用。' } } })
  assert.equal(task.stage.id, '2.7')
  assert.equal(task.automaticRepair, true)
  const submitFailure = task => submit(h, task, {
    test: { outcome: 'failed', failure: { ...failure, callId: task.verification[0].callId } },
  })
  for (let i = 1; i <= 3; i++) {
    task = await h.verify(task, 1, 'regression')
    task = await submitFailure(task)
    assert.equal(task.stage.id, '2.6')
    assert.equal(task.decisions.filter(event => event.type === '测试失败自动回退').length, i)
    task = await advanceTo(h, task, '2.7')
  }
  task = await h.verify(task, 1, 'regression')
  task = await submitFailure(task)
  assert.equal(task.stage.id, '2.7')
  assert.match(task.notice, /已用完 3 次/)
  task = await h.verify(task)
  h.answers.push('确认并继续')
  task = await submit(h, task, { test: { outcome: 'passed' } })
  assert.equal(task.stage.id, '3.1')
  const report = task.artifacts['2.7'].find(file => file.path.endsWith('/test-results.md')).path
  assert.match(await readFile(join(h.workspace, report), 'utf8'), /第 3 次/)
})

test('验证失败不能被其他目标覆盖，代码变更会使待验收和发布依据失效', async t => {
  const h = await harness(t)
  const source = await projectFile(h, 'src/orders.js', '旧代码\n')
  await h.begin('/feature 修复订单')
  let task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  task = await advanceTo(h, task, '2.5')
  const implementation = fixtureImplementation(task)
  implementation.paths = ['src/orders.js']
  implementation.checks.push({ id: 'build', target: '构建', command: 'npm run build' })
  h.answers.push('确认并继续')
  task = await submit(h, task, { implementation })
  task = await advanceTo(h, task, '2.7')
  task = await h.verify(task, 1, 'regression')
  task = await h.verify(task, 0, 'build')
  assert.match((await submit(h, task, { test: { outcome: 'passed' } })).error, /失败/)
  assert.match((await submit(h, task, { test: { outcome: 'unverified', followUp: '以后重跑。' } })).error, /失败/)
  await writeFile(source, '修复代码\n')
  task = await h.verify(task, 0, 'build')
  assert.match((await submit(h, task, { test: { outcome: 'passed' } })).error, /失败/)
  task = await h.verify(task, 0)
  task = await submit(h, task)
  assert.ok(task.pending)
  await writeFile(source, '审批后又改了代码\n')
  task = await h.run({ action: 'review' })
  assert.match(task.notice, /受检代码或编码计划已变化/)
  assert.equal(task.pending, null)
  h.restart()
  task = await h.verify(task)
  h.answers.push('确认并继续')
  task = await h.full(await submit(h, task))
  assert.equal(task.stage.id, '3.1')
  const audit = join(h.workspace, 'aidlc', 'intents', task.intentDirectory, 'audit')
  const [shard] = await readdir(audit)
  const shardPath = join(audit, shard)
  const persisted = await readFile(shardPath, 'utf8')
  const acceptance = task.decisions.find(event => event.stage === '2.7' && event.approval === '确认并继续')
  assert.match(acceptance.source, /^[a-f0-9]{64}$/)
  assert.ok(acceptance.evidence.every(run => run.source === acceptance.source && run.plan === acceptance.plan))
  assert.ok(persisted.includes(acceptance.source))
  assert.ok(acceptance.evidence.every(run => persisted.includes(run.callId)))
  await writeFile(source, '验收后重新改动\n')
  assert.match((await submit(h, task, { artifacts: [] })).error, /没有匹配的测试验收/)
  h.answers.push('回退')
  task = await h.run({ action: 'rewind', stage: '2.7', reason: '代码有新修改。' })
  assert.equal(task.stage.id, '2.7')
  const updated = await readFile(shardPath, 'utf8')
  assert.ok(updated.startsWith(persisted))
  assert.match(updated.slice(persisted.length), /回退阶段/)
})

test('关闭自动修复后业务代码故障需要真人明确同意定向回退', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复订单')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.7')
  h.answers.push('恢复逐次确认')
  task = await h.run({ action: 'set_repair_mode', automatic: false, revision: task.revision })
  task = await h.verify(task, 1)
  const failure = { category: 'code', diagnosis: '过滤条件有误。', fix: '修改过滤条件。', impact: '订单列表。',
    callId: task.verification[0].callId }
  task = await submit(h, task, { test: { failure } })
  assert.equal(task.stage.id, '2.7')
  assert.equal(task.automaticRepair, false)
  assert.equal(task.repair, null)
  h.answers.push('定向回退')
  task = await submit(h, task, { test: { failure } })
  assert.equal(task.stage.id, '2.6')
  assert.equal(task.decisions.at(-1).type, '测试失败确认回退')
})

test('原阶段修订只重新授权差异并保留其他检查的通过证据', async t => {
  const h = await harness(t)
  await projectFile(h, 'src/new_test.go', '测试源码\n')
  const oldFile = await projectFile(h, 'src/old_handler.go', '原服务\n')
  await h.begin('/feature 修复订单')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const implementation = fixtureImplementation(task)
  implementation.paths.push('src/old_handler.go')
  implementation.newPaths = []
  implementation.checks.push({ id: 'build', target: '构建', command: 'npm run build' })
  h.answers.push('确认并继续')
  task = await submit(h, task, { implementation })
  assert.match(h.guard({ name: 'bash', arguments: { command: 'mkdir generated' } }), /未授权/)
  await rm(oldFile)
  task = await advanceTo(h, task, '2.7')
  task = await h.verify(task, 0, 'build')
  const buildCall = task.verification[0].callId
  task = await h.verify(task, 1, 'regression')
  h.answers.push('留在当前阶段')
  const declined = await h.run({ action: 'amend_plan', revision: task.revision, reason: '修复验证命令。',
    amendment: { checks: [{ id: 'regression', command: 'npm run test:orders' }] } })
  assert.equal(declined.stage.id, '2.7')
  assert.match(declined.notice, /仍在当前阶段/)
  assert.match(declined.implementation.checks[0].command, /npm test/)
  h.answers.push('批准局部修订')
  task = await h.run({ action: 'amend_plan', revision: declined.revision, reason: '修正验证命令并补充测试范围。',
    amendment: { checks: [{ id: 'regression', command: 'npm run test:orders' }],
      addPaths: [{ path: 'src/new_test.go', unitId: 'U1', testRepair: true }] } })
  assert.equal(task.error, undefined)
  assert.equal(task.stage.id, '2.7')
  assert.equal(task.implementation.checks[0].command, 'npm run test:orders')
  assert.match(h.guard({ name: 'edit', arguments: { file_path: 'src/new_test.go' } }), /接管授权/)
  const status = (await h.run({ action: 'status' })).active
  assert.equal(status.testEvidence.find(check => check.id === 'build').callId, buildCall)
  assert.ok(task.artifacts['2.5'].some(file => file.path.endsWith('/编码计划修订.json')))
})

test('环境阻塞停留在当前阶段，单个诊断最多自动重跑两次', async t => {
  let environmentBlocked = false
  const h = await harness(t, undefined, async ({ calls }) => {
    const { workdir } = JSON.parse(calls[0].arguments)
    return { results: [{ result: { isError: false, value: { kind: 'foreground', cwd: workdir, exitCode: environmentBlocked ? 1 : 0,
      stderr: { text: environmentBlocked ? 'No compiler is provided in this environment' : '' } } } }] }
  })
  await h.begin('/feature 修复订单')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.7')
  environmentBlocked = true
  task = await h.verify(task, 1, 'regression')
  assert.equal(task.verification[0].cause, 'environment')
  assert.equal(task.verification[0].outcome, 'unverified')
  const firstRecovery = await h.run({ action: 'recover_verification', revision: task.revision, checkId: 'regression' })
  assert.equal(firstRecovery.kind, 'correct')
  assert.equal(firstRecovery.error, undefined)
  assert.equal(firstRecovery.nextCall.callId, task.verification[0].callId)
  assert.equal(firstRecovery.nextActions[0].recover.test.failure.category, 'environment')
  const retry = current => h.run({ action: 'recover_verification', revision: current.revision, checkId: 'regression',
    callId: current.verification[0].callId, reason: '已核对 JAVA_HOME 和 javac。',
    test: { failure: { category: 'environment', diagnosis: '缺少 JDK 编译器。' } } })
  task = await retry(task)
  task = await retry(task)
  const stopped = await retry(task)
  assert.equal(stopped.stage.id, '2.7')
  assert.match(stopped.notice, /已达两次/)
  assert.equal(stopped.revision, task.revision)
  const callId = task.verification[0].callId
  h.restart()
  const output = await h.run({ action: 'read_verification_output', callId, stream: 'stderr' })
  assert.match(output.text, /No compiler is provided/)
})

test('验证只在沙箱明确拒绝后对原命令和目录申请单次提权', async t => {
  for (const scenario of ['同意', '拒绝', '日志提示', '源码变化']) {
    await t.test(scenario, async t => {
      const calls = []
      const h = await harness(t, undefined, async ({ calls: [call] }) => {
        const args = JSON.parse(call.arguments)
        const request = { name: call.name, callId: call.id, arguments: args }
        assert.equal(h.guard(request), undefined)
        assert.match(h.guard({ ...request, arguments: { ...args, workdir: h.workspace } }), /正在校验/)
        calls.push(args)
        if (args.sandbox_permissions) {
          if (scenario === '拒绝') return { results: [{ result: { isError: true,
            error: { info: { code: 'SANDBOX_ESCALATION_REJECTED' } } } }] }
          return { results: [{ result: { isError: false, value: { kind: 'foreground', cwd: args.workdir, exitCode: 0 } } }] }
        }
        if (scenario === '源码变化') await projectFile(h, 'backend/main.js', '发生变化')
        return { results: [{ result: { isError: false, value: { kind: 'foreground', cwd: args.workdir, exitCode: 1,
          sandbox: { mode: 'workspace-write', denied: scenario !== '日志提示' },
          stderr: { text: 'cache: permission denied' } } } }] }
      })
      await projectFile(h, 'backend/main.js', '原始内容')
      await h.begin('/feature 修复订单')
      const planning = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
      const implementation = fixtureImplementation(planning)
      const check = implementation.checks.find(check => check.id === 'regression')
      check.cwd = 'backend'
      h.answers.push('确认并继续')
      const coding = await submit(h, planning, { implementation })
      const verified = await h.verify(coding, 0, check.id)
      assert.equal(verified.error, undefined)
      const [evidence] = verified.verification
      assert.equal(calls[0].sandbox_permissions, undefined)
      if (scenario === '同意' || scenario === '拒绝') {
        assert.equal(calls.length, 2)
        const { sandbox_permissions, justification, ...retry } = calls[1]
        assert.equal(sandbox_permissions, 'danger-full-access')
        assert.ok(justification.includes(check.command) && justification.includes(calls[0].workdir))
        assert.deepEqual(retry, calls[0])
        assert.equal(evidence.outcome, scenario === '同意' ? 'passed' : 'unverified')
        if (scenario === '同意') assert.ok(evidence.initialCallId && evidence.initialCallId !== evidence.callId)
        else assert.match(evidence.detail, /拒绝了本次验证/)
      } else {
        assert.equal(calls.length, 1)
        assert.equal(evidence.outcome, 'unverified')
        assert.equal(evidence.cause, scenario === '源码变化' ? 'source_changed' : 'sandbox')
      }
    })
  }
})

test('真实失败经两次人工决定后仍以失败状态进入发布计划', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复订单')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.7')
  task = await h.verify(task, 1, 'regression')
  const failedCall = task.verification[0].callId
  h.answers.push('接受测试失败')
  task = await submit(h, task, { test: { acceptFailure: true, followUp: '由值班人复测已报告的失败。' } })
  assert.equal(task.stage.id, '2.7')
  assert.equal(task.pending.outcome, 'failed')
  h.answers.push('确认失败风险并继续')
  task = await h.run({ action: 'review' })
  assert.equal(task.stage.id, '3.1')
  assert.equal(task.testRisk.outcome, 'failed')
  assert.equal(task.testRisk.checks[0].callId, failedCall)
  task = await submit(h, task, { artifacts: [] })
  const plan = await readFile(join(h.workspace, task.artifacts['3.1'][0].path), 'utf8')
  assert.match(plan, /已接受的失败项/)
  assert.ok(plan.includes(failedCall))
})

test('长验证回执保留可解析的阶段和修订，完整回执可分页找回', async t => {
  const h = await harness(t, undefined, async ({ calls }) => {
    const { workdir } = JSON.parse(calls[0].arguments)
    return { results: [{ result: { isError: false, value: { kind: 'foreground', cwd: workdir, exitCode: 0,
      stdout: { text: '完整验证输出\n'.repeat(1200) },
      stderr: { text: '完整错误流\n'.repeat(1200) } } } }] }
  })
  await h.begin('/feature 修复订单')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const implementation = fixtureImplementation(task)
  for (let i = 0; i < 13; i++) implementation.checks.push({ id: 'check-' + i, target: '回执检查', command: 'npm test' })
  h.answers.push('确认并继续')
  task = await submit(h, task, { implementation })
  const receipt = await h.verify(task)
  assert.ok(Buffer.byteLength(JSON.stringify(receipt)) <= 24_000)
  assert.equal(receipt.stage.id, '2.6')
  assert.equal(receipt.revision, task.revision + implementation.checks.length)
  const full = await h.full(receipt)
  assert.equal(full.verification.length, implementation.checks.length)
  assert.match(full.verification.at(-1).output.stdout.text, /完整验证输出/)
})

test('审批等待超时后保留原计划并可重新打开确认卡', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复订单')
  let task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  task = await advanceTo(h, task, '2.5')
  h.answers.push(Object.assign(new Error('审批等待超时'), { code: 'ASK_TIMED_OUT' }))
  task = await submit(h, task)
  assert.equal(task.stage.id, '2.5')
  assert.ok(task.pending)
  assert.match(task.notice, /仍在等待/)
  const files = (await h.full(task)).pending.files
  h.restart()
  task = (await h.full(await h.run({ action: 'status' }))).active
  assert.deepEqual(task.pending.files, files)
  h.answers.push('确认并继续')
  task = await h.run({ action: 'review' })
  assert.equal(task.stage.id, '2.6')
  assert.deepEqual(task.artifacts['2.5'].map(file => file.path), files)
})

test('研发指引随会话恢复，长模板分段读取，重复提交不会重复审批', async t => {
  const h = await harness(t)
  await consult(h, '你好')
  assert.equal((await h.send('请修复登录问题')).messages.at(-1).source.name, 'td-aidlc')
  assert.equal((await h.run({ action: 'next' })).kind, 'start')
  const preview = await h.run((await h.run({ action: 'next' })).triageCall)
  await h.run({ ...preview.closeCall, reason: '先不实施' })
  await h.begin('/feature 修复登录')
  await triage(h, 'full')
  const first = await h.run({ action: 'next' })
  assert.deepEqual(await h.run({ action: 'next' }), first)
  const skip = { ...first.skipCall, reason: '已知问题。' }
  assert.equal((await h.run(skip)).stage, '1.2')
  h.restart()
  assert.equal((await h.send('继续')).messages.at(-1).source.name, 'td-aidlc')
  assert.equal((await h.run(skip)).replayed, true)
  await advanceTo(h, (await h.run({ action: 'status' })).active, '1.3')
  await h.confirmFixture((await h.run({ action: 'status' })).active)
  const requirements = await h.run({ action: 'next' })
  const template = Array.from({ length: 500 }, (_, i) => '## 分项需求及验收依据' + i).join('\n')
  await projectFile(h, 'aidlc/templates/requirements.md', template)
  let page = await h.run({ action: 'next' })
  assert.equal(page.kind, 'continue')
  const oldCall = page.nextCall
  const invalidPage = await h.run({ ...oldCall, offset: 45000 })
  assert.equal(invalidPage.kind, 'correct')
  assert.equal(invalidPage.error, undefined)
  assert.deepEqual(invalidPage.nextCall, { action: 'next' })
  let body = page.text
  while (page.nextCall) {
    page = await h.run(page.nextCall)
    assert.equal(page.kind, 'continue')
    body += page.text
  }
  assert.match(JSON.parse(body).templates[0].content, /## 分项需求及验收依据499/)
  await rm(join(h.workspace, 'aidlc/templates/requirements.md'))
  const call = { ...requirements.nextCall, summary: '确认登录需求。',
    artifacts: fixtureDocuments({ id: '1.3', files: requirements.templates.map(item => item.name) }) }
  const bad = await h.run({ ...call, artifacts: [] })
  assert.equal(bad.kind, 'correct')
  assert.ok(bad.issues.length)
  assert.equal(requirements.checkCall, undefined)
  assert.match(bad.issues.join('\n'), /缺少本阶段产物/)
  assert.ok(bad.recovery.templates.some(template => template.name === 'requirements.md' && template.content.includes('## 测试决策')))
  assert.equal(bad.error, undefined)
  assert.deepEqual(bad.nextCall, { action: 'report', reportId: call.reportId })
  h.answers.push('确认并继续')
  assert.equal((await h.run({ ...bad.nextCall, summary: call.summary, artifacts: call.artifacts })).stage, '1.4')
  const count = h.questions.length
  assert.equal((await h.run(call)).replayed, true)
  assert.equal(h.questions.length, count)
  assert.equal((await h.run({ ...call, summary: '过期修改' })).errorCode, 'stale_revision')
  assert.equal((await h.run(oldCall)).kind, 'correct')
})

test('功能开发按工作单元提交实施范围，获批后可自行补充文件并保留变更基线', async t => {
  const h = await harness(t)
  await projectFile(h, 'shared/config.js', '原配置')
  await h.begin('/feature 迁移运营服务')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const plan = await h.run({ action: 'next' })
  assert.equal(plan.stage, '2.5')
  assert.equal(plan.nextCall.implementation.paths, undefined)
  assert.equal(plan.nextCall.implementation.unitPaths, undefined)
  const checks = plan.nextCall.implementation.checks.map(check => ({
    ...check, id: check.unitId, target: '处理器可执行', command: 'npm test', cwd: 'target-service',
  }))
  h.answers.push('确认并继续')
  const coding = await h.run({ ...plan.nextCall, summary: '新建服务并迁移处理器。',
    artifacts: fixtureDocuments(task.stage), implementation: { ...testGaps, scope: '迁移运营服务', checks } })
  assert.equal(coding.stage, '2.6')
  assert.equal(coding.preferredCall.action, 'dispatch_units')
  assert.match(h.guard({ name: 'bash', arguments: { command: 'mkdir target-service' } }), /未授权/)
  await projectFile(h, 'target-service/handler.js', '迁移后的实现')
  await projectFile(h, 'shared/config.js', '关联配置')
  const verified = await h.run(coding.tools.run_verification)
  assert.equal(verified.verification[0].outcome, 'passed')
  const ready = await h.run({ action: 'next' })
  const wave = await h.run(ready.preferredCall)
  const complete = await h.run(wave.stageCalls.integrate_units)
  assert.equal(complete.error, undefined)
  const report = await h.run({ action: 'next' })
  assert.deepEqual(report.coverageRules.Deferred, ['2.7', '3.1'])
  assert.deepEqual(Object.keys(report.coverageRules), ['OK', 'N/A', 'Deferred'])
  assert.equal(JSON.parse(report.templates.find(file => file.name === 'traceability.json').content).coverage[0].id, 'FR1')
  const testing = await h.run({ ...report.nextCall, summary: '迁移完成，同时更新共享配置。',
    artifacts: fixtureDocuments(complete.stage) })
  assert.equal(testing.stage, '2.7')
  const path = testing.upstream.find(item => item.stage === '2.6').files.find(path => path.endsWith('source-manifest.json'))
  assert.deepEqual(JSON.parse(await readFile(join(h.workspace, path), 'utf8')).files, [
    { path: 'shared/config.js', operation: 'modified' }, { path: 'target-service/handler.js', operation: 'created' },
  ])
})

test('需求访谈直接写入文件，恢复后沿用原答并回退到已审批的需求', async t => {
  const h = await harness(t)
  await h.begin('/feature 支持部分取消')
  const original = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.3')
  const next = () => h.run({ action: 'next' })
  let step = await next()
  assert.equal(step.projectKnowledge.map, null)
  assert.deepEqual(step.projectKnowledge.domains, [])
  assert.equal(h.tools.has('td_aidlc_clarify_requirements'), false)
  assert.equal(h.guard({ name: 'ask_user_question' }), undefined)
  assert.equal(h.guard({ name: 'write', arguments: { file_path: step.interviewFile } }), undefined)
  const record = ({ path, content }) => h.fileTool('write', { file_path: path, content })
  const documents = fixtureDocuments(original.stage)
  const questions = documents.find(doc => doc.name.endsWith('-questions.md'))
  const waiting = questions.content.replace(/^\[Answer\]:.*$/m, '### Q1 支持部分取消吗？\n轮次：1\n依赖：无\n状态：待确认\n[Answer]:')
    .replace('未决事项：无', '未决事项：Q1')
  await projectFile(h, step.interviewFile, waiting)
  h.restart()
  step = await next()
  assert.equal(await readFile(join(h.workspace, step.interviewFile), 'utf8'), waiting)
  assert.equal(step.interviewHistoryCall, undefined)
  const report = () => h.run({ ...step.nextCall, summary: '取消范围和剩余履约已明确。', artifacts: documents })
  await projectFile(h, mapPath, domainMap('ordering'))
  const proposal = { path: orderGlossary, content: '**部分取消**：取消部分商品。' }
  assert.match((await record(proposal)).error, /已回答/)
  questions.content = questions.content.replace(/^\[Answer\]:.*$/m, [
    '### Q1 支持部分取消吗？', '轮次：1', '依赖：无', '状态：已确认', '建议及理由：允许，支持拆单。', '关联词表：ordering::部分取消', '[Answer]: 可以，残余商品继续履约。',
    '### Q2 其他商品怎么处理？', '轮次：1', '依赖：无', '状态：已确认', '关联决策：global::ADR-0001', '[Answer]: 见 Q1 原答，残余商品继续履约。',
  ].join('\n'))
  await projectFile(h, step.interviewFile, questions.content)
  const glossary = { path: orderGlossary, content: '# 订单词表\n\n**部分取消**：取消订单中的部分商品。' }
  const legacy = await record({ ...glossary, path: 'ordering/GLOSSARY.md' })
  assert.match(legacy.error, /未授权/)
  const questionCount = h.questions.length
  assert.equal((await record(glossary)).path, glossary.path)
  assert.equal(h.questions.length, questionCount)
  const entry = (await h.run({ action: 'status' })).active.decisions.at(-1)
  assert.equal(entry.summary, '自动更新词表')
  assert.equal(entry.approval, undefined)
  assert.equal(entry.sha256, digest(await readFile(join(h.workspace, glossary.path), 'utf8')))
  assert.match(await readFile(join(h.workspace, glossary.path), 'utf8'), /部分取消/)

  step = await next()
  h.answers.push('确认写入')
  const adr = { path: 'aidlc/knowledge/adr/0001-partial-cancel.md', decisionId: 'Q2', content: '# 取消按商品记录\n\n同一订单的商品可分别处理。' }
  assert.equal((await record(adr)).path, adr.path)
  step = await next()
  const projectKnowledge = step.projectKnowledge
  assert.deepEqual(projectKnowledge.selectedTerms, ['ordering::部分取消'])
  assert.equal(projectKnowledge.domains[0].glossary, glossary.path)
  assert.deepEqual(projectKnowledge.adrs, [adr.path])
  h.answers.push('确认并继续')
  await h.confirmFixture((await h.run({ action: 'status' })).active, h.first, documents)
  step = await next()
  const design = await report()
  assert.equal(design.stage, '1.4')
  assert.deepEqual(design.projectKnowledge, projectKnowledge)
  const transcript = design.approvedRequirements.find(path => path.endsWith('-questions.md'))
  const stored = await readFile(join(h.workspace, transcript), 'utf8')
  assert.match(stored, /残余商品继续履约/)
  assert.equal(stored, questions.content)
  assert.doesNotMatch(stored, /td-aidlc:generated/)
  const baseline = design.approvedRequirements.find(path => path.endsWith('/requirements.md'))
  assert.equal(await readFile(join(h.workspace, baseline), 'utf8'), documents.find(doc => doc.name === 'requirements.md').content)
  const mockups = (await h.run({ action: 'status' })).active
  await skip(h, mockups)
  assert.equal((await next()).stage, '1.5')
  assert.deepEqual((await next()).projectKnowledge, projectKnowledge)
  await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const plan = await next()
  assert.deepEqual(plan.projectKnowledge, projectKnowledge)
  h.answers.push('回退')
  assert.equal((await h.run({ ...plan.tools.rewind_requirements, reason: '退款验收需调整。' })).stage.id, '1.3')
  step = await next()
  assert.deepEqual(step.priorRequirements, design.approvedRequirements)
  assert.equal(step.requirementsFeedback, '退款验收需调整。')
  assert.equal(await readFile(join(h.workspace, step.interviewFile), 'utf8'), questions.content)
  assert.ok(step.interviewHistoryCall)
  assert.match(await readFile(join(h.workspace, adr.path), 'utf8'), /取消按商品记录/)

  await h.send('/pause')
  await h.begin('/feature 更新退款说明')
  const secondTask = (await h.run({ action: 'status' })).active
  assert.notEqual(secondTask.id, original.id)
  await toRequirements(h, secondTask)
  step = await next()
  assert.equal(step.stage, '1.3')
  assert.equal(step.projectKnowledge.selectedTerms, undefined)
  assert.deepEqual(step.projectKnowledge.adrs, [adr.path])
  assert.equal(step.approvedRequirements, undefined)
})

test('产品在主对话查证事实，需求分析不提供独立查证入口', async t => {
  const h = await harness(t)
  await h.begin('/feature 修改订单状态显示')
  await toRequirements(h, (await h.run({ action: 'status' })).active)
  const step = await h.run({ action: 'next' })
  assert.equal(step.tools.research_requirements, undefined)
  assert.equal(step.playbook.lead, '产品')
  assert.equal(step.playbook.reviewer.role, 'product-lead')
  assert.match(h.guard({ name: 'subagent' }), /主对话/)
  assert.match((await h.run({ action: 'research_requirements' })).error, /未识别/)
})

test('逆向协作先扫描再综合，两个子代理使用同一工作区的只读证据', async t => {
  const started = []
  let h
  const provider = {
    getProvider: () => true,
    resolveMaxDepth: () => 1,
    async startActivation({ label, childId, prompt }) {
      started.push(label)
      assert.match(h.guard({ agent: h.agent(childId), name: 'write' }), /只能读取/)
      if (label === '逆向架构综合') assert.match(prompt[0].text, /扫描找到订单入口/)
      return { result: Promise.resolve({ stopReason: 'completed', structured: {
        documents: fixtureDocuments(routes.feature[0]), evidence: label === '逆向开发扫描' ? '扫描找到订单入口' : '综合归纳处理边界',
      } }) }
    },
  }
  h = await harness(t, provider)
  await h.begin('/feature 抽取模块')
  await triage(h, 'full')
  const before = await h.run({ action: 'next' })
  const call = { ...before.tools.analyze_reverse, scan: { reposPath: '.', paths: ['.'] } }
  const single = await h.run({ ...call, collaborators: false })
  assert.equal(single.evidence, '扫描找到订单入口')
  const collaborative = await h.run({ ...call, revision: single.revision })
  assert.equal(collaborative.evidence, '综合归纳处理边界')
  assert.deepEqual(started, ['逆向开发扫描', '逆向开发扫描', '逆向架构综合'])
  assert.equal((await h.run({ action: 'next' })).revision, before.revision + 2)
})

test('编码计划预检一次列出历史范围、目录和命令问题且不触发审批', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复验证配置')
  const plan = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  await projectFile(h, 'source-service/internal/handler.go', 'package internal')
  const step = await h.run({ action: 'next' })
  const result = await h.run({ ...step.nextCall, summary: '核对本阶段范围', artifacts: fixtureDocuments(plan.stage),
    implementation: { paths: ['source-service/internal'], newPaths: ['target-service/main.go'],
      testRepairPaths: ['source-service/internal/handler.go'], checks: [{ id: 'go', target: '人工确认', command: '' }] } })
  assert.equal(result.kind, 'correct')
  assert.equal(result.error, undefined)
  assert.match(result.issues.join('\n'), /implementation.newPaths.*target-service\/main.go/)
  assert.match(result.issues.join('\n'), /implementation.testRepairPaths.*source-service\/internal\/handler.go/)
  assert.match(result.issues.join('\n'), /source-service\/internal 指向的目标不是文件/)
  assert.equal((await h.run({ action: 'next' })).revision, step.revision)
})


test('细化原型按当前会话和显式阶段跳过，参数纠错不计入拒绝次数', async t => {
  const h = await harness(t)
  await h.begin('/feature 拆分运营服务')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.4')
  const step = await h.run({ action: 'next' })
  const skip = { action: 'report', outcome: 'skip', stage: '1.4', reason: '未改变界面或接口交互。' }
  const { stage: _stage, ...missingStage } = skip
  for (let attempt = 0; attempt < 2; attempt++) {
    const correction = await h.run(missingStage)
    assert.equal(correction.kind, 'correct')
    assert.equal(correction.refusals, undefined)
    assert.deepEqual(correction.nextCall, skip)
  }
  assert.deepEqual(step.skipCall, { ...skip, reason: '' })
  const stale = await h.run({ ...skip, taskId: task.id, revision: task.revision - 1 })
  assert.equal(stale.errorCode, 'stale_revision')
  assert.equal(stale.refusals, undefined)
  assert.equal((await h.run({ ...skip, stage: '1.5' })).committed, false)
  assert.equal((await h.run({ ...skip, taskId: task.id })).committed, false)
  assert.equal((await h.run({ action: 'skip', stage: '1.4', revision: task.revision, reason: skip.reason })).committed, false)
  const result = await h.run(skip)
  assert.equal(result.committed, true)
  assert.equal(result.stage, '1.5')
  const replay = await h.run(skip)
  assert.equal(replay.committed, false)
  assert.equal(replay.stage, '1.5')
  assert.equal(replay.kind, 'run_stage')
  const legacyReplay = await h.run({ action: 'report', reportId: `${task.id}:1.4:${task.revision}:skip`, reason: skip.reason })
  assert.equal(legacyReplay.committed, false)
  assert.equal(legacyReplay.kind, 'correct')
})

test('提交和跳过独立计数，查询不重置，第二次拒绝停止且只有真人能放弃本次尝试', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复登录')
  await triage(h, 'full')
  const step = await h.run({ action: 'next' })
  const bad = { ...step.nextCall, artifacts: [], summary: '缺少产物' }
  assert.equal((await h.run(bad)).refusals, 1)
  assert.equal((await h.run(step.skipCall)).refusals, 1)
  await h.run({ action: 'status' })
  assert.equal((await h.run({ action: 'next' })).revision, step.revision)
  const stop = await h.run({ ...bad, summary: '调整参数' })
  assert.equal(stop.kind, 'waiting')
  assert.equal(stop.reason, 'refusal_limit')
  assert.equal(stop.nextCall, undefined)
  assert.equal(stop.error, undefined)
  assert.equal(stop.committed, false)
  const held = await h.run({ action: 'next' })
  assert.equal(held.nextCall, undefined)
  assert.deepEqual(held.skipCall, step.skipCall)
  await h.send('放弃本次提交', { source: 'skill-invocation' })
  assert.equal((await h.run(bad)).reason, 'refusal_limit')
  assert.equal((await h.run(step.skipCall)).reason, 'refusal_limit')
  assert.equal((await h.run({ action: 'next' })).kind, 'waiting')
  await h.send('放弃本次提交')
  assert.equal((await h.run(bad)).refusals, 1)
  assert.equal((await h.run(step.skipCall)).reason, 'refusal_limit')
  await h.send('放弃本次跳过')
  assert.equal((await h.run({ ...step.skipCall, reason: '已掌握现有实现' })).stage, '1.2')
})

test('审批挂起后重报只返回审批入口，不重新评审或消耗拒绝次数', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复登录')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.3')
  await h.confirmFixture(task)
  const step = await h.run({ action: 'next' })
  const call = { ...step.nextCall, summary: '确认需求', artifacts: fixtureDocuments(task.stage) }
  h.answers.push('稍后处理')
  const waiting = await h.run(call)
  assert.equal(waiting.reason, 'approval')
  const count = h.questions.length
  for (let i = 0; i < 3; i++) {
    const again = await h.run({ ...call, summary: '更新说明' })
    assert.equal(again.reason, 'approval')
    assert.deepEqual(again.reviewCall, waiting.reviewCall)
  }
  assert.equal(h.questions.length, count)
  h.answers.push('确认并继续')
  assert.equal((await h.run(waiting.reviewCall)).stage.id, '1.4')
})

test('审批打开后外部编辑会触发重新评审，旧回答不能批准新内容', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复查询')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const path = join(h.workspace, task.artifactDirectory, 'requirements.md')
  h.answers.push(question => {
    assert.match(h.guard({ name: 'edit', arguments: { file_path: path } }), /冻结/)
    appendFileSync(path, '\n新增验收说明。\n')
    return { id: question.id, selected: ['确认并继续'] }
  }, '稍后处理')
  const waiting = await submit(h, task)
  assert.equal(waiting.stage.id, '1.3')
  assert.ok(waiting.pending)
  assert.match(waiting.notice, /requirements\.md/)
  assert.notEqual(h.questions.at(-2).id, h.questions.at(-1).id)
  assert.match(await readFile(path, 'utf8'), /新增验收说明/)
  h.answers.push('确认并继续')
  const approved = await h.run({ action: 'review', taskId: task.id, revision: waiting.revision })
  assert.equal(approved.stage.id, '1.4')
  assert.equal(approved.artifacts['1.3'][0].sha256, digest(await readFile(path, 'utf8')))
})

test('2.5 按问题连续计数并同时检查多个验证字段', async t => {
  const h = await harness(t)
  await h.begin('/feature 更新接口')
  const plan = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const step = await h.run({ action: 'next' })
  for (const doc of fixtureDocuments(plan.stage)) await projectFile(h, join(step.artifactDirectory, doc.name), doc.content)
  const report = checks => h.run({ ...step.nextCall, summary: '核对接口', implementation: { ...fixtureImplementation(plan), checks: [...fixtureImplementation(plan).checks, ...checks] } })
  const first = await report([{ id: '', target: '', timeoutMs: 1 }])
  assert.equal(first.refusals, 1)
  assert.match(first.issues.join(' '), /\.id.*\.target.*\.timeoutMs/)
  const second = await report([{ id: 'a', target: '验证', cwd: '../bad' }])
  assert.equal(second.kind, 'correct')
  assert.equal(second.refusals, 1)
  await h.run({ action: 'next' })
  const third = await report([{ id: 'a', target: '验证回归', cwd: '../bad' }])
  assert.equal(third.reason, 'refusal_limit')
  assert.match(third.repeatedIssues.join(' '), /cwd/)
})

test('2.5 超过十二个文件仍可派发且验证目标必须有效', async t => {
  const h = await harness(t)
  await h.begin('/feature 服务迁移')
  const plan = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const step = await h.run({ action: 'next' })
  const unit = { id: 'U1', assignment: '迁移', paths: Array.from({ length: 17 }, (_, i) => 'src/' + i + '.go') }
  await projectFile(h, join(step.artifactDirectory, 'unit-execution-plan.json'), JSON.stringify({ units: [unit] }))
  for (const doc of fixtureDocuments(plan.stage)) await projectFile(h, join(step.artifactDirectory, doc.name), doc.content)
  const call = { ...step.nextCall, summary: '迁移服务', implementation: { scope: '', checks: [] } }
  const invalid = await h.run(call)
  assert.match(invalid.issues.join(' '), /scope.*验证目标/)
  h.answers.push('确认并继续')
  const result = await h.run({ ...call, implementation: { ...testGaps, scope: 'src/', checks: fixtureImplementation(plan).checks } })
  assert.equal(result.stage, '2.6')
  assert.equal(result.implementation.paths.length, 17)
  assert.equal(result.preferredCall.action, 'dispatch_units')
})

test('只加载第 4 版任务，旧版本不参与占用、恢复、隔离或审计补写', async t => {
  const h = await harness(t)
  await h.begin('/feature 同名任务')
  const task = (await h.run({ action: 'status' })).active
  const folder = join(h.workspace, 'aidlc/intents', task.intentDirectory)
  const current = await readFile(join(folder, 'aidlc-state.md'), 'utf8')
  assert.match(current, /^<!-- td-aidlc-state:4$/m)
  const files = new Map()
  for (const version of [1, 2, 3]) {
    const directory = version === 3 ? folder : folder + '-' + version
    const text = version === 3 ? current.replace('td-aidlc-state:4', 'td-aidlc-state:3')
      : '# 研发任务状态\n<!-- td-aidlc-state:' + version + '\n{旧格式，无需解析'
    const path = join(directory, 'aidlc-state.md')
    await mkdir(directory, { recursive: true })
    await writeFile(path, text)
    files.set(path, text)
  }
  h.restart()
  const status = await h.run({ action: 'status' })
  assert.deepEqual(status.tasks, [])
  assert.equal(status.isolatedTasks?.length ?? 0, 0)
  assert.equal((await h.run({ action: 'next' })).kind, 'start')
  assert.match((await h.run({ action: 'resume', taskId: task.id })).error, /没有对应的待恢复任务/)
  await h.begin('/feature 同名任务')
  const next = (await h.run({ action: 'status' })).active
  assert.notEqual(next.id, task.id)
  assert.notEqual(next.intentDirectory, task.intentDirectory)
  for (const [path, before] of files) assert.equal(await readFile(path, 'utf8'), before)
})

test('第 4 版任务缺少执行方式时隔离，不按路线猜测实施权限', async t => {
  const h = await harness(t)
  await h.begin('/express 修改菜单')
  const task = (await h.run({ action: 'status' })).active
  const path = join(h.workspace, 'aidlc/intents', task.intentDirectory, 'aidlc-state.md')
  const state = await readFile(path, 'utf8')
  assert.equal(task.plan.lightExecution, true)
  await writeFile(path, state.replace('"lightExecution":true,', ''))
  const status = await h.run({ action: 'status' })
  assert.equal(status.active, null)
  assert.match(status.isolatedTasks[0].reason, /缺少执行方式/)
})

test('同批次大范围迁移单元保留完整派发范围', async t => {
  const h = await harness(t)
  git(h, 'init', '-q')
  git(h, 'commit', '--allow-empty', '-qm', '初始版本')
  await h.begin('/feature 拆分服务')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.6')
  const artifacts = sliceDocuments(task.stage, [fixtureUnit('U1'), fixtureUnit('U2'), fixtureUnit('U3')])
  task = await advanceTo(h, await submit(h, task, { artifacts }), '2.5')
  const units = [
    { id: 'U1', assignment: '批量迁移', paths: Array.from({ length: 17 }, (_, i) => 'src/' + i + '.go') },
    { id: 'U2', assignment: '接口', paths: ['api.go'] },
    { id: 'U3', assignment: '测试', paths: ['api_test.go'] },
  ]
  h.answers.push('确认并继续')
  const coding = await submit(h, task, {
    implementation: { ...testGaps, scope: '迁移服务', checks: fixtureImplementation(task).checks },
    artifacts: [...fixtureDocuments(task.stage), { name: 'unit-execution-plan.json', content: JSON.stringify({ units }) }],
  })
  assert.deepEqual(coding.unitScopes.map(unit => unit.id), ['U1', 'U2', 'U3'])
  assert.equal(coding.implementation.serialUnits, undefined)
  assert.equal(coding.stageCalls.dispatch_units.action, 'dispatch_units')
})

test('文件门禁拒绝未决题、空白分析、无依据的免访谈和重复编号', async t => {
  const h = await harness(t)
  await h.begin('/feature 调整订单取消规则')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const docs = fixtureDocuments(task.stage)
  const file = docs.find(doc => doc.name.endsWith('-questions.md'))
  const original = file.content
  const write = content => submit(h, task, { artifacts: docs.map(doc => doc === file ? { ...doc, content } : doc) })
  const question = '### Q1 允许部分取消吗？\n轮次：1\n依赖：无\n[Answer]: 需要再看看。\n状态：待确认'
  const open = original.replace(/^\[Answer\]:.*$/m, question)
  for (const [text, issue] of [
    [open, /Q1 仍未解决/],
    [open.replace('状态：待确认', '状态：已失效'), /Q1 仍未解决/],
    [open.replace('状态：待确认', '### Q1 需要重问吗？\n[Answer]: 是。'), /编号重复/],
    [original.replace(/^按原始需求.*$/m, ''), /需求分析中说明/],
    [original.replace(/^\[Answer\]:.*$/m, '[Answer]: 无待澄清问题。'), /说明依据/],
    [original.replace('未决事项：无', '未决事项：Q2 退款条件'), /处理未决事项/],
    [original.replace(/^已对照.*$/m, ''), /完整性检查需说明/],
  ]) {
    assert.match((await write(text)).error, issue)
  }
  assert.equal(h.questions.length, 0)
  const resolved = original.replace(/^\[Answer\]:.*$/m, [
    '### Q1 允许部分取消吗？', '轮次：1', '依赖：无', '[Answer]: 只允许整单取消。', '状态：已确认',
    '### Q2 怎么分摊优惠？', '轮次：2', '依赖：Q1', '状态：已失效', '失效依据：Q1 明确只允许整单取消。',
  ].join('\n'))
  h.answers.push('确认并继续')
  await projectFile(h, task.artifactDirectory + '/' + file.name, resolved)
  const { interview } = await h.run({ action: 'next' })
  assert.deepEqual(interview.recheck, ['Q2'])
  assert.match((await write(resolved)).error, /前置指纹/)
  assert.equal((await write(resolved.replace('依赖：Q1', '依赖：Q1\n前置指纹：' + interview.basis.Q2))).stage.id, '1.4')
})

test('审批退回后仍可直接改写澄清文件，重新确认前拒绝旧的未决结论', async t => {
  const h = await harness(t)
  await h.begin('/feature 调整订单取消规则')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  h.answers.push({ choice: '要求修改', comment: '改为允许部分取消。' })
  await submit(h, task)
  h.restart()
  const step = await h.run({ action: 'next' })
  assert.equal(step.requirementsFeedback, '改为允许部分取消。')
  const path = join(h.workspace, step.interviewFile)
  const before = await readFile(path, 'utf8')
  await writeFile(path, before.replace('未决事项：无', '未决事项：核对分摊规则'))
  const failed = await h.run({ ...step.nextCall, summary: '重开取消范围。' })
  assert.match(failed.issues.join(), /处理未决事项/)
  assert.equal(h.questions.length, 1)
})

test('已启用的独立需求评审失败时不发起审批', async t => {
  const h = await harness(t, {
    getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation: withPractices(async () => ({ result: Promise.resolve({ stopReason: 'failed' }) })),
  })
  await h.begin('/feature 调整订单取消规则')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  assert.match((await submit(h, task)).error, /独立评审未取得有效结果/)
  assert.equal(h.questions.length, 1)
  assert.match(h.questions[0].question, /独立评审未完成/)
  assert.ok(h.logs.some(stack => stack.includes('独立评审没有返回符合格式的结论') && stack.includes('at ')))
})

test('缺少轮次和依赖的访谈文件不得绕过原生问答与提交校验', async t => {
  const h = await harness(t)
  await h.begin('/feature 取消订单')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const step = await h.run({ action: 'next' })
  const docs = fixtureDocuments(task.stage)
  const file = docs.find(doc => doc.name.endsWith('-questions.md'))
  file.content = file.content.replace(/^\[Answer\]:.*$/m, '### Q1 如何取消？\n[Answer]: 整单取消。')
  await projectFile(h, step.interviewFile, file.content)
  assert.match(h.guard({ name: 'ask_user_question', arguments: { questions: [{ id: 'Q1' }] } }), /轮次/)
  assert.match((await h.run({ ...step.nextCall, artifacts: docs, summary: '核对。' })).issues.join(), /轮次/)
})

test('自定义访谈模板保留文件检查章节，超长材料仍交付独立需求评审', async t => {
  let promptText
  const h = await harness(t, {
    getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation: withPractices(async ({ prompt }) => {
      promptText = prompt[0].text
      return { result: Promise.resolve({ stopReason: 'completed', structured: { findings: [] } }) }
    }),
  })
  await h.begin('/feature 修改查询')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const name = 'requirements-analysis-questions.md'
  await projectFile(h, 'aidlc/templates/' + name, '## 渠道约束\n')
  const step = await h.run({ action: 'next' })
  const template = step.templates.find(file => file.name === name)
  assert.match(template.content, /渠道约束[\s\S]*需求分析[\s\S]*澄清记录[\s\S]*完整性检查/)
  const docs = fixtureDocuments(task.stage)
  docs.find(file => file.name === name).content += '\n## 渠道约束\n' + '渠道'.repeat(46000)
  const result = await submit(h, task, { artifacts: docs })
  assert.ok(result.pending)
  assert.ok(promptText.includes(step.interviewFile))
  assert.match(promptText, /分页读完/)
})

test('混合并行直接写入原工作区和独立工作树，保留暂存区并三方合并大文件', async t => {
  const calls = []
  const evidence = new Map()
  let h
  const large = '第一行\n' + '旧内容\n'.repeat(12500) + '末行\n'
  const runtime = {
    getProvider: () => true, resolveMaxDepth: () => 1, capacityOf: () => ({ running: 0, limit: 3 }),
    async startActivation({ label, childId, cwd, prompt }) {
      calls.push(label)
      evidence.set(label, prompt[0].text)
      if (!label.startsWith('编码')) return fixtureAgent({ label })
      const input = JSON.parse(prompt[0].text.split('\n').at(-1))
      if (input.unit === 'U1') {
        assert.equal(cwd, h.workspace)
        assert.equal(h.guard({ agent: h.agent(childId), name: 'bash', arguments: { command: 'npm test' } }), undefined)
        await projectFile(h, 'new-service/main.go', '新建服务')
      } else {
        assert.notEqual(cwd, h.workspace)
        assert.deepEqual(input.files, [{ path: '.' }])
        await writeFile(join(cwd, 'code.txt'), large.replace('末行', '单元修改'))
      }
      assert.ok(h.guard({ agent: h.agent(childId), name: 'write', arguments: { file_path: join(h.workspace, orderGlossary) } }))
      return { result: Promise.resolve({ stopReason: 'completed', structured: {
        outcome: 'completed', summary: '完成拆分', domainSuggestions: input.unit + ' 的领域建议' } }) }
    },
  }
  h = await harness(t, runtime)
  const file = await projectFile(h, 'old-service/code.txt', large)
  const repo = { workspace: dirname(file) }
  git(repo, 'init', '-q')
  git(repo, 'add', 'code.txt')
  git(repo, 'commit', '-qm', '测试基线')
  const head = git(repo, 'rev-parse', 'HEAD')
  await projectFile(h, mapPath, domainMap('ordering', 'refund'))
  await projectFile(h, 'aidlc/knowledge/domains/ordering/adr/0001-a.md', '# 仅订单可见的约束')
  await projectFile(h, 'aidlc/knowledge/domains/refund/adr/0001-a.md', '# 仅退款可见的约束')
  await projectFile(h, 'aidlc/knowledge/adr/0001-a.md', '# 全局约束正文')
  await h.begin('/feature 拆分项目')
  let task = await advanceTo(h, await triage(h, 'full'), '1.6')
  assert.deepEqual(calls.slice(0, 7), ['逆向开发扫描', '逆向架构综合', '发布工程实践发现', '质量实践核查', '开发实践核查', '安全实践核查', '发布工程实践综合'])
  const artifacts = sliceDocuments(task.stage, [fixtureUnit('U1', [], ['ordering']), fixtureUnit('U2', [], ['refund'])])
  task = await advanceTo(h, await submit(h, task, { artifacts }), '2.5')
  const units = [{ id: 'U1', assignment: '创建服务', paths: ['new-service'], reads: ['old-service/code.txt'] },
    { id: 'U2', assignment: '更新旧项目', paths: ['old-service'] }]
  h.answers.push('确认并继续')
  task = await submit(h, task, { implementation: { ...testGaps, scope: '拆分服务', checks: fixtureImplementation(task).checks },
    artifacts: [...fixtureDocuments(task.stage), { name: 'unit-execution-plan.json', content: JSON.stringify({ units }) }] })
  assert.equal(task.error, undefined)
  task = await h.run((await h.run({ action: 'next' })).preferredCall)
  assert.equal(task.mode, 'parallel', JSON.stringify(h.logs))
  assert.deepEqual(task.unitWave.results.map(item => item.domainSuggestions), ['U1 的领域建议', 'U2 的领域建议'])
  const glossary = orderGlossary
  assert.equal((await h.fileTool('write', { file_path: glossary, content: '**订单行**：单件商品的履约条目。' })).path, glossary)
  task = (await h.full(await h.run({ action: 'status' }))).active
  assert.equal(task.unitWave.results[1].domainSuggestions, 'U2 的领域建议')
  await writeFile(file, large.replace('第一行', '用户修改'))
  git(repo, 'add', 'code.txt')
  const staged = git(repo, 'write-tree')
  task = await h.run(task.stageCalls.integrate_units)
  assert.equal(task.error, undefined)
  assert.deepEqual(task.readyUnits, [])
  assert.equal(await readFile(file, 'utf8'), large.replace('第一行', '用户修改').replace('末行', '单元修改'))
  assert.equal(git(repo, 'rev-parse', 'HEAD'), head)
  assert.equal(git(repo, 'write-tree'), staged)
  assert.equal((await submit(h, task)).stage.id, '2.7')
  for (const prefix of ['编码 ', '评审 2.6 ']) {
    assert.match(evidence.get(prefix + 'U1'), /全局约束正文/)
    assert.match(evidence.get(prefix + 'U1'), /仅订单可见的约束/)
    assert.doesNotMatch(evidence.get(prefix + 'U1'), /仅退款可见的约束/)
    assert.match(evidence.get(prefix + 'U2'), /仅退款可见的约束/)
    assert.doesNotMatch(evidence.get(prefix + 'U2'), /仅订单可见的约束/)
  }
  assert.equal(evidence.has('评审 2.6 代码生成'), false)
  assert.deepEqual(calls.filter(label => label.startsWith('评审 2.6')), ['评审 2.6 U1', '评审 2.6 U2'])
})

test('子代理调用失败只重试一次，真人授权接管后才开放写入，登记后撤销授权', async t => {
  let attempts = 0
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1, startActivation(args) {
    if (!args.label.startsWith('编码')) return fixtureAgent(args)
    attempts++
    throw new Error('模拟调用故障')
  } })
  await h.begin('/feature 修复入口')
  let task = await advanceTo(h, await toRequirements(h, (await h.run({ action: 'status' })).active), '2.6')
  const edit = { name: 'write', arguments: { file_path: 'entry.js' } }
  assert.match(h.guard(edit), /接管授权/)
  h.answers.push('授权主代理接管')
  task = await h.run(task.stageCalls.dispatch_units)
  assert.equal(attempts, 2)
  for (const action of ['integrate_units', 'discard_unit_wave']) {
    assert.match((await h.run({ action, revision: task.revision })).error, /先调用 complete_unit/)
  }
  assert.equal(h.guard(edit), undefined)
  await h.send('/pause')
  h.answers.push('恢复')
  task = await h.run({ action: 'resume', taskId: task.id })
  assert.equal(task.takeover, null)
  assert.match(h.guard(edit), /接管授权/)
  h.answers.push('授权主代理接管')
  task = await h.run(task.stageCalls.integrate_units)
  assert.equal(h.guard(edit), undefined)
  assert.match((await h.run({ ...task.stageCalls.complete_unit, unitId: '其他' })).error, /授权接管/)
  task = await h.run({ ...task.stageCalls.complete_unit, summary: '修复完成' })
  assert.match(h.guard(edit), /接管授权/)
  task = await h.run(task.stageCalls.integrate_units)
  assert.equal(task.stageCalls.dispatch_units, undefined)
  assert.equal((await submit(h, task)).stage.id, '2.7')
})

test('未完成评审保留版本与接受风险记录，发布评审能从源码指出清单之外的键', async t => {
  let attempts = 0
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1, startActivation(args) {
    if (args.label.startsWith('评审 1.3')) {
      attempts++
      throw new Error('评审超时')
    }
    if (args.label.startsWith('评审 3.1')) {
      assert.match(args.prompt[0].text, /config.go/)
      assert.equal(h.guard({ agent: h.agent(args.childId), name: 'read' }), undefined)
      return { result: Promise.resolve({ stopReason: 'completed', structured: {
        findings: [{ severity: 'blocking', artifact: 'config.go', finding: '遗漏 EXAMPLE_REPORT_TOKEN', remedy: '补充新服务密钥引用' }],
      } }) }
    }
    return fixtureAgent(args)
  } })
  await h.begin('/feature 迁移配置')
  h.answers.push('接受未评审风险继续')
  let task = await h.full(await advanceTo(h, await toRequirements(h, (await h.run({ action: 'status' })).active), '2.6'))
  assert.equal(attempts, 2)
  const review = task.artifacts['1.3'].find(file => file.path.endsWith('阶段评审记录.md'))
  assert.match(await readFile(join(h.workspace, review.path), 'utf8'), /未评审风险[\s\S]+评审版本 [a-f0-9]{64}/)
  await projectFile(h, 'config.go', 'getenv("EXAMPLE_REPORT_TOKEN")')
  task = await submit(h, task)
  task = await h.verify(task)
  h.answers.push('确认并继续')
  task = await submit(h, task, { test: { outcome: 'passed' } })
  const result = await submit(h, task, { artifacts: [] })
  assert.match(result.error, /遗漏 EXAMPLE_REPORT_TOKEN/)
  assert.equal((await h.run({ action: 'status' })).active.stage.id, '3.1')
})

test('明确的编码失败等待用户决定，选择重试后保留原工作区并重新派发', async t => {
  const starts = []
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1, async startActivation(args) {
    if (!args.label.startsWith('编码')) return fixtureAgent(args)
    starts.push(args.childId)
    if (starts.length === 1) {
      await projectFile(h, 'partial.txt', '已经完成的部分')
      return { result: Promise.resolve({ stopReason: 'completed', structured: { outcome: 'failed', summary: '缺少输入' } }) }
    }
    assert.equal(await readFile(join(args.cwd, 'partial.txt'), 'utf8'), '已经完成的部分')
    return fixtureAgent(args)
  } })
  await h.begin('/feature 重试编码')
  let task = await advanceTo(h, await toRequirements(h, (await h.run({ action: 'status' })).active), '2.6')
  task = await h.run(task.stageCalls.dispatch_units)
  assert.equal(task.kind, 'waiting')
  assert.equal(starts.length, 1)
  h.answers.push('重试')
  task = await h.run(task.stageCalls.integrate_units)
  assert.equal(new Set(starts).size, 2)
  assert.equal(task.unitWave, null)
  assert.equal((await submit(h, task)).stage.id, '2.7')
})

test('批次验证失败时重复合入不会重新评审或重跑，恢复成功后才放行', async t => {
  let commands = 0
  const h = await harness(t, undefined, async ({ calls }) => {
    const args = JSON.parse(calls[0].arguments)
    return { results: [{ result: { isError: false, value: { kind: 'foreground', cwd: args.workdir,
      exitCode: ++commands === 1 ? 1 : 0 } } }] }
  })
  await h.begin('/feature 验证批次恢复')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.6')
  task = await h.run(task.stageCalls.dispatch_units)
  task = await h.run(task.stageCalls.integrate_units)
  assert.equal(task.unitWave.landed, true)
  assert.equal((await h.run({ action: 'next' })).preferredCall.action, 'read_verification_output')
  task = await h.run(task.stageCalls.integrate_units)
  assert.equal(commands, 1)
  const retry = task.nextActions[0].recover
  retry.test.failure = { category: 'environment', diagnosis: '依赖服务暂时不可用' }
  task = await h.run({ ...retry, reason: '已确认依赖恢复' })
  task = await h.run(task.stageCalls.integrate_units)
  assert.equal(commands, 2)
  assert.equal(task.unitWave, null)
  assert.ok(task.units[0].completion)
})

test('超长发布计划交付可读快照，独立评审暂停时不会生成最终计划', async t => {
  const attempts = []
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1, async startActivation(args) {
    if (!args.label.startsWith('评审 3.1')) return fixtureAgent(args)
    const path = args.prompt[0].text.split('\n').at(-1)
    attempts.push(path)
    throw new Error('发布评审服务不可用')
  } })
  await h.begin('/feature 核对长发布计划')
  let task = await advanceTo(h, await toRequirements(h, (await h.run({ action: 'status' })).active), '2.7')
  task = await h.verify(task)
  h.answers.push('确认并继续')
  task = await submit(h, task, { test: { outcome: 'passed' } })
  h.answers.push('暂停')
  const result = await submit(h, task, { artifacts: [], release: {
    applications: [['订单', '更新', '功能', '', '']], configReview: [['订单', 'config.go', '无', '无']],
    steps: Array.from({ length: 33 }, (_, index) => ['', '发布' + index, '核对依赖'.repeat(800), '', '']),
  } })
  assert.match(result.error, /未获准继续/)
  assert.equal(attempts.length, 2)
  assert.equal(attempts[0], attempts[1])
  assert.match(attempts[0], /^aidlc\/intents\/.+\/评审输入-[a-f0-9]{64}\.md$/)
  const path = join(h.workspace, attempts[0])
  assert.match(await readFile(path, 'utf8'), /发布计划\.md[\s\S]*发布32/)
  await assert.rejects(stat(join(dirname(path), '发布计划.md')), { code: 'ENOENT' })
  assert.equal((await h.run({ action: 'status' })).active, null)
})

test('会话回归：需求提交修复旧问题后出现新问题不暂停', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复登录')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.3')
  await h.confirmFixture(task)
  const step = await h.run({ action: 'next' })
  const report = artifacts => h.run({ ...step.nextCall, artifacts, summary: '确认需求' })
  const first = await report([])
  assert.equal(first.refusals, 1)
  const second = await report(fixtureDocuments(task.stage).map(doc =>
    doc.name === 'requirements.md' ? { ...doc, content: '缺少章节' } : doc))
  assert.equal(second.committed, false)
  assert.deepEqual(second.repeatedIssues ?? [], [])
  assert.equal(second.kind, 'correct')
  assert.equal(second.refusals, 1)
})

test('会话回归：真人继续提交一次解除暂停，保留校验', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复登录')
  await triage(h, 'full')
  const step = await h.run({ action: 'next' })
  const bad = { ...step.nextCall, artifacts: [], summary: '缺少产物' }
  await h.run(bad)
  assert.equal((await h.run(bad)).reason, 'refusal_limit')
  await h.send('继续提交', { source: 'skill-invocation' })
  assert.equal((await h.run(bad)).reason, 'refusal_limit')
  await h.send('继续提交')
  assert.deepEqual((await h.run({ action: 'next' })).nextCall, step.nextCall)
  assert.equal((await h.run(bad)).refusals, 1)
})

test('会话回归：写入范围报错指出目录及验证入口', async () => {
  const { implementationPlan } = await import('../engine/verification.js')
  const issues = []
  implementationPlan({ paths: ['internal/oper/auth.go'], checks: [{ id: 'test', target: '测试', command: 'go test ./...' }],
    writeCommands: [{ id: 'verify', command: 'go test ./...', paths: ['internal/oper'] }] }, {}, [], issues)
  assert.match(issues[0].message, /internal\/oper.*implementation\.checks/)
})

test('会话回归：只读搜索允许引号内的正则分支，原地改产物指向文件工具', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复登录')
  await triage(h, 'full')
  const step = await h.run({ action: 'next' })
  const guard = command => h.guard({ name: 'bash', token: Symbol(), arguments: { command } })
  assert.equal(guard(String.raw`grep -rn "权限\|permission\|auth" td-oper-mcp --include="*.java" -il | head -20`), undefined)
  for (const command of [String.raw`grep a\|touch file`, String.raw`grep 'a\|b' file && touch file`, String.raw`grep "a\"; touch file"`]) {
    assert.match(guard(command), /未授权/)
  }
  assert.match(guard(`cd "${step.artifactDirectory}" && perl -pi -e 's/a/b/g' requirements.md`), /edit/)
})

test('计划预检提供可重报的参数，保留原验证和审批，禁止改动非重复命令', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复查询')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const step = await h.run({ action: 'next' })
  const checks = [{ id: 'build', command: 'go build ./...', target: '构建' }, { id: 'test', unitId: 'U1', acceptance: observable, command: 'go test ./...', target: '测试' }]
  const implementation = { ...testGaps, scope: '查询模块', checks, unitPaths: [{ id: 'U1', paths: [] }],
    writeCommands: [{ id: 'verify', command: 'go build ./... && go test ./...', paths: ['internal/oper'] }] }
  const issue = await h.run({ ...step.nextCall, summary: '修复查询', implementation, artifacts: fixtureDocuments(task.stage) })
  assert.equal(issue.recovery.interaction, 'agent')
  assert.equal(issue.recovery.readyToRetry, true)
  assert.deepEqual(issue.nextCall.implementation, { ...testGaps, scope: implementation.scope, checks, unitPaths: implementation.unitPaths })
  assert.equal(issue.recovery.remedies[0].target, 'implementation.writeCommands.0.paths.scope')
  const before = h.questions.length
  const waiting = await h.run(issue.nextCall)
  assert.equal(waiting.reason, 'approval')
  assert.equal(h.questions.length, before + 1)
  assert.match(h.guard({ name: 'bash', token: Symbol(), arguments: {
    command: "sed -i 's/a/b/g' code-generation-plan.md", workdir: step.artifactDirectory,
  } }), /待确认/)
})

test('相同文档问题按内容识别，换摘要和改无关文档不重置，重启保留暂停', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复查询')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.3')
  await h.confirmFixture(task)
  const step = await h.run({ action: 'next' })
  const docs = fixtureDocuments(task.stage)
  const report = (content, summary) => h.run({ ...step.nextCall, summary,
    artifacts: docs.map(doc => doc.name === 'requirements.md' ? { ...doc, content } : doc) })
  const first = await report('草稿一', '申请校验')
  assert.equal(first.recovery.remedies[0].code, 'artifact_invalid')
  assert.ok(first.recovery.templates.some(template => template.name === 'requirements.md'))
  assert.equal((await report('草稿二', '再次校验')).kind, 'correct')
  const trace = docs.find(doc => doc.name === 'traceability.json')
  trace.content = JSON.stringify(JSON.parse(trace.content), null, 2)
  h.restart()
  const held = await report('草稿二', '再次核对')
  assert.equal(held.reason, 'refusal_limit')
  assert.equal(held.recovery.interaction, 'agent')
  assert.equal(held.recheckable, true)
  h.restart()
  assert.equal((await h.run({ action: 'next' })).reason, 'refusal_limit')
  await h.send('继续提交')
  assert.equal((await h.run({ action: 'next' })).kind, 'run_stage')
})

test('阶段命令拒绝越界、链接、提权及复合脚本，允许字面量文件替换', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复查询')
  await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const { artifactDirectory: workdir } = await h.run({ action: 'next' })
  const name = 'code-generation-plan.md'
  const cmd = "perl -pi -e 's/a/b/g' " + name
  const guard = (command, extra) => h.guard({ name: 'bash', token: Symbol(), arguments: { command, workdir, ...extra } })
  for (const command of [cmd, "sed -i '' 's/a/b/' " + name, 'cp ' + name + ' unit-test-instructions.md',
    'printf "%s" "测试" > ' + name, 'grep -E "a|b" *.md | cut -c 1-12', 'rg -g "*.md" \'a$\' .']) {
    assert.equal(guard(command), undefined, command)
  }
  for (const command of [cmd + ' ../a', cmd + ' && touch file', cmd + ' | sh', cmd + ' && grep foo ../a',
    cmd.replace('s/a/b/g', 's/a/b/e'), cmd.replace('s/a/b/g', 's/a/b/; print 1'), cmd.replace(name, '*.md'),
    'printf x > ../../src.go', 'cat file > project.go', 'rg --pre=cmd foo', 'find . -exec foo', 'sort -oout file']) {
    assert.ok(guard(command), command)
  }
  assert.ok(guard(cmd, { sandbox_permissions: 'require_escalated' }))
  assert.ok(guard(cmd, { run_in_background: true }))
  await mkdir(join(h.workspace, workdir), { recursive: true })
  await symlink(join(h.workspace, 'outside'), join(h.workspace, workdir, name))
  assert.match(guard(cmd), /链接/)
})

test('非重复写入命令不被自动移除，不同工作目录中的同名检查也不能替代它', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复查询')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const step = await h.run({ action: 'next' })
  const implementation = { ...fixtureImplementation(task), scope: '查询模块', checks: [{ id: 'test', unitId: 'U1', acceptance: observable, command: 'go test ./...', target: '测试' }],
    writeCommands: [{ id: 'generate', cwd: 'other', command: 'go test ./...', paths: ['internal/oper'] }] }
  const issue = await h.run({ ...step.nextCall, summary: '核对计划', implementation, artifacts: fixtureDocuments(task.stage) })
  assert.equal(issue.kind, 'correct')
  assert.equal(issue.recovery.readyToRetry, undefined)
  assert.equal(issue.nextCall.implementation, undefined)
  assert.equal((await h.run({ action: 'next' })).recovery.remedies[0].target, 'implementation.writeCommands.0.paths.scope')
})

test('预检暂时挡住评审时仍保留同一目标计数，评审措辞变化不重置', async t => {
  let reviews = 0
  const h = await harness(t, {
    getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation: withPractices(() => ({ result: Promise.resolve({ stopReason: 'completed', structured: { findings: [
      { severity: 'blocking', artifact: 'requirements.md', finding: '验收条件不完整，第' + ++reviews + '次', remedy: '补齐验收条件' },
    ] } }) })),
  })
  await h.begin('/feature 修复查询')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  await h.confirmFixture(task)
  const step = await h.run({ action: 'next' })
  const call = { ...step.nextCall, summary: '核对需求', artifacts: fixtureDocuments(task.stage) }
  const first = await h.run(call)
  assert.equal(first.recovery.remedies[0].code, 'review_finding')
  assert.equal((await h.run({ ...call, summary: '' })).kind, 'correct')
  assert.equal(reviews, 1)
  const second = await h.run(call)
  assert.equal(reviews, 2)
  assert.equal(second.reason, 'refusal_limit')
  assert.deepEqual(second.recovery.codes, ['review_finding'])
  assert.match(second.notice, /独立评审/)
})

test('发布计划缺少阶段和修订时保留内容并返回可直接重报的入口，禁止手工写入', async t => {
  const h = await harness(t)
  await h.begin('/feature 修复订单查询')
  const testing = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.7')
  const verified = await h.verify(testing)
  h.answers.push('确认并继续')
  const task = await submit(h, verified, { test: { outcome: 'passed' } })
  assert.equal(task.stage.id, '3.1')
  const release = { applications: [['订单', '更新', '功能', '', '']], configReview: [['订单', 'src/config.js', '无', '无']] }
  const original = { action: 'submit', taskId: task.id, summary: '准备发布', release }
  const corrected = await h.run(original)
  assert.equal(corrected.errorCode, 'missing_submission_coordinates')
  assert.deepEqual(corrected.missingFields, ['stage', 'revision'])
  assert.equal(corrected.committed, false)
  const step = await h.run({ action: 'next' })
  assert.deepEqual(corrected.nextCall, { ...step.nextCall, summary: original.summary, release })
  assert.equal(step.nextCall.action, 'report')
  assert.deepEqual(task.stageCalls.report, step.nextCall)
  assert.equal((await h.run({ ...original, stage: '3.1', revision: task.revision - 1 })).errorCode, 'stale_revision')
  assert.deepEqual((await h.run({ ...original, revision: task.revision })).missingFields, ['stage'])
  const file_path = join('aidlc/intents', task.intentDirectory, task.stage.directory, '发布计划.md')
  for (const [name, args] of [['write', { file_path }], ['edit', { file_path }], ['bash', { command: 'echo x > ' + file_path }],
    ['apply_patch', { input: '*** Begin Patch\n*** Add File: ' + file_path + '\n+发布\n*** End Patch' }]]) {
    const message = h.guard({ name, arguments: args })
    assert.match(message, /自动生成/)
    assert.ok(message.includes(step.nextCall.reportId))
  }
  assert.equal((await h.run({ ...original, taskId: '其他任务' })).nextCall, undefined)
  assert.equal((await h.run(corrected.nextCall)).kind, 'done')
  assert.equal((await h.run(corrected.nextCall)).replayed, true)
})

test('全部阶段和子代理只消费共享词表与 ADR，重试和独立评审保留依据', async t => {
  const prompts = []
  let retry = true
  const h = await harness(t, {
    getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation(args) {
      prompts.push([args.label, args.prompt[0].text])
      if (retry && args.label.startsWith('编码')) {
        retry = false
        throw new Error('模拟首次调用失败')
      }
      return fixtureAgent(args)
    },
  })
  await projectFile(h, 'docs/adr/0001-other.md', '不应带入的仓库约定')
  await projectFile(h, 'GLOSSARY.md', '不应带入的仓库词表')
  await projectFile(h, mapPath, domainMap('ordering'))
  await projectFile(h, orderGlossary, '**订单行**：一次购买中的单种商品。')
  await projectFile(h, 'aidlc/knowledge/adr/0001-row.md', '# 订单行独立履约')
  await h.begin('/feature 查询订单')
  let task = await triage(h, 'full')
  for (const stage of routes.feature) {
    assert.equal(task.stage.id, stage.id)
    let step = await h.run({ action: 'next' })
    if (step.kind === 'construction_mode') {
      h.answers.push('逐阶段确认')
      task = await h.run(step.nextCall)
      step = await h.run({ action: 'next' })
    }
    if (step.kind === 'continue') {
      let text = step.text
      while (step.nextCall) {
        step = await h.run(step.nextCall)
        text += step.text
      }
      step = JSON.parse(text)
    }
    assert.match(step.playbook.domain, /原文路径/)
    assert.equal(step.projectKnowledge.domains[0].glossary, orderGlossary)
    assert.deepEqual(step.projectKnowledge.adrs, ['aidlc/knowledge/adr/0001-row.md'])
    assert.match(JSON.stringify(step.domainEvidence), /独立履约/)
    assert.equal(h.tools.has('td_aidlc_record_requirement_doc'), false)
    assert.match(step.playbook.domain, /主对话直接维护/)
    const guard = (name, file_path) => h.guard({ name, arguments: { file_path }, token: Symbol() })
    assert.equal(guard('edit', orderGlossary), undefined)
    assert.equal(guard('write', 'aidlc/knowledge/adr/0002-new.md'), undefined)
    if (stage.id === '1.3') assert.equal(step.tools.research_requirements, undefined)
    if (stage.gate) h.answers.push('确认并继续')
    if (stage.id === '2.6') {
      task = await h.run(task.stageCalls.dispatch_units)
      task = await h.run(task.stageCalls.integrate_units)
    }
    if (stage.id === '2.7') task = await h.verify(task)
    task = await h.full(await submit(h, task, stage.id === '2.7' ? { test: { outcome: 'passed' } } : stage.id === '3.1' ? { artifacts: [] } : {}))
    assert.equal(task.error, undefined)
  }
  assert.equal(task.status, 'completed')
  assert.equal(prompts.filter(([label]) => label.startsWith('编码')).length, 2)
  assert.ok(!prompts.some(([label]) => label === '查证需求事实'))
  assert.ok(prompts.some(([label]) => label.startsWith('评审 3.1')))
  for (const [stage, rules] of Object.entries(reviewRules)) {
    if (!rules) continue
    const review = prompts.find(([label]) => label.startsWith('评审 ' + stage))
    assert.ok(review?.[1].includes(rules), stage + ' 的独立评审应收到当前阶段的评审要求')
  }
  for (const [label, prompt] of prompts) {
    assert.match(prompt, /单种商品/, label)
    assert.match(prompt, /订单行独立履约/, label)
    assert.doesNotMatch(prompt, /不应带入/, label)
    if (label.startsWith('评审')) assert.match(prompt, /违反有效 ADR.*blocking/)
    if (label.startsWith('编码')) assert.match(prompt, /code-generation-plan\.md/)
  }
})

test('主对话直接创建 ADR 须批准，拒绝或审批中资料变化不落盘，替代关系重启可追溯', async t => {
  const h = await harness(t)
  const old = 'aidlc/knowledge/adr/0001-cache.md'
  const path = 'aidlc/knowledge/adr/0002-live.md'
  const source = await projectFile(h, old, '# 使用权限快照')
  await h.begin('/feature 修改鉴权策略')
  const design = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.5')
  const decisions = await projectFile(h, join(design.artifactDirectory, 'decisions.md'), '实时鉴权')
  const record = (file_path = path, prior = old) => h.fileTool('write', {
    file_path, content: '# 实时鉴权\n为立即响应撤权，接受额外开销。\n替代决定：' + prior })
  assert.match((await record('docs/adr/0002-live.md')).error, /未授权/)
  assert.match((await record(path, 'aidlc/knowledge/adr/0000-unknown.md')).error, /仍有效/)
  assert.match((await record('aidlc/knowledge/adr/0001-duplicate.md')).error, /编号已使用/)
  h.answers.push('暂不写入')
  assert.match((await record()).error, /未写入/)
  assert.match(h.questions.at(-1).detail, /使用权限快照/)
  await assert.rejects(readFile(join(h.workspace, path)), { code: 'ENOENT' })
  h.answers.push(({ id }) => { appendFileSync(source, '\n重新讨论。'); return { id, selected: ['确认写入'] } })
  assert.match((await record()).error, /领域资料已变化/)
  await assert.rejects(readFile(join(h.workspace, path)), { code: 'ENOENT' })
  await writeFile(source, '# 使用权限快照')
  h.answers.push(({ id }) => { appendFileSync(decisions, '\n仍待讨论。'); return { id, selected: ['确认写入'] } })
  assert.match((await record()).error, /决定依据/)
  await assert.rejects(readFile(join(h.workspace, path)), { code: 'ENOENT' })
  await writeFile(decisions, '实时鉴权')
  h.answers.push('确认写入')
  assert.equal((await record()).path, path)
  assert.equal(await readFile(source, 'utf8'), '# 使用权限快照')
  assert.ok((await readFile(join(h.workspace, path), 'utf8')).includes('替代决定：' + old))
  h.restart()
  const current = await h.run({ action: 'next' })
  assert.equal(current.projectKnowledge.supersededBy[old], path)
  assert.match((await record('aidlc/knowledge/adr/0003-other.md')).error, /仍有效/)
  assert.match((await record(old)).error, /只能新建/)
  assert.match((await h.fileTool('edit', { file_path: path, old_string: '鉴权', new_string: '其他' })).error, /只能用 write/)
})

test('领域知识在审批时改变会撤销旧审批，评审证实的 ADR 冲突阻断推进', async t => {
  let block = false
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation(args) {
      if (!block) return fixtureAgent(args)
      return { result: Promise.resolve({ stopReason: 'completed', structured: { findings: [{
        severity: 'blocking', artifact: 'requirements.md', finding: '违反 ADR-0001 禁止双写', remedy: '撤销双写或重议决定',
      }] } }) }
    } })
  await h.begin('/feature 变更订单存储')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const path = await projectFile(h, 'aidlc/knowledge/adr/0001-store.md', '# 存储策略')
  h.answers.push(({ id }) => { appendFileSync(path, '\n禁止双写'); return { id, selected: ['确认并继续'] } })
  const changed = await submit(h, task)
  assert.match(changed.notice, /词表或 ADR 已变化/)
  assert.equal(changed.stage.id, '1.3')
  block = true
  assert.match((await submit(h, changed)).error, /违反 ADR-0001/)
  assert.equal(h.questions.length, 1)
})

test('编码冲突暂停恢复后仍须裁决，重试将旧冲突与真人意见交给开发代理', async t => {
  const prompts = []
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation(args) {
      if (args.label.startsWith('编码')) {
        prompts.push(args.prompt[0].text)
        if (prompts.length === 1) return { result: Promise.resolve({ stopReason: 'completed', structured: {
          outcome: 'conflict', summary: '实时查询违反 ADR-0001 的本地快照约定。',
        } }) }
      }
      return fixtureAgent(args)
    } })
  await projectFile(h, 'aidlc/knowledge/adr/0001-cache.md', '# 保留本地快照')
  await h.begin('/feature 优化权限查询')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.6')
  h.answers.push('暂停')
  const paused = await h.run(task.stageCalls.dispatch_units)
  assert.equal(paused.status, 'paused')
  assert.match(h.questions.at(-1).detail, /违反 ADR-0001/)
  h.restart()
  h.answers.push('恢复')
  const resumed = await h.run({ action: 'resume', taskId: task.id })
  assert.equal(resumed.unitWave.results[0].outcome, 'conflict')
  h.answers.push({ choice: '重试', comment: '继续沿用本地快照' })
  const retried = await h.run(resumed.stageCalls.integrate_units)
  assert.equal(retried.error, undefined)
  assert.deepEqual(h.questions.at(-1).options.map(option => option.label), ['暂停', '重试'])
  assert.match(prompts[1], /违反 ADR-0001.*继续沿用本地快照/)
})

test('原生访谈一次问齐就绪题，拒绝提前追问、重复题号和缺少建议', async t => {
  const h = await harness(t)
  await h.begin('/feature 确认取消规则')
  await toRequirements(h, (await h.run({ action: 'status' })).active)
  const step = await h.run({ action: 'next' })
  const ask = (...ids) => h.guard({ name: 'ask_user_question', arguments: { questions: ids.map(id => ({ id })) } })
  assert.match(ask('Q1'), /先写入/)
  const draft = ['## 澄清记录', '### Q1 允许部分取消吗？', '轮次：1', '依赖：无', '状态：待确认', '建议及理由：支持拆单。',
    '### Q2 允许退券吗？', '轮次：1', '依赖：无', '状态：待确认', '建议及理由：保护权益。',
    '### Q3 分摊方式？', '轮次：2', '依赖：Q1、Q2', '状态：待确认'].join('\n')
  await projectFile(h, step.interviewFile, draft)
  assert.match(ask('Q1'), /一次问齐/)
  assert.match(ask('Q1', 'Q2', 'Q3'), /一次问齐/)
  assert.match(ask('Q1', 'Q1'), /一次问齐/)
  assert.equal(ask('Q1', 'Q2'), undefined)
  await projectFile(h, step.interviewFile, draft.replace('建议及理由：保护权益。', ''))
  assert.match(ask('Q1', 'Q2'), /建议及理由/)
})

test('访谈中词表自动写入和复核，改口重启后拒绝保留 ADR 不解除阻断', async t => {
  const h = await harness(t)
  await h.begin('/feature 订单支持部分取消')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const next = () => h.run({ action: 'next' })
  let step = await next()
  const docs = fixtureDocuments(task.stage)
  const file = docs.find(doc => doc.name.endsWith('-questions.md'))
  const draft = file.content.replace(/^\[Answer\]:.*$/m, [
    '### Q1 允许部分取消吗？', '轮次：1', '依赖：无', '状态：已确认', '关联词表：ordering::部分取消', '关联决策：global::ADR-0001', '[Answer]: 允许部分取消。',
    '### Q2 谁能操作？', '轮次：1', '依赖：无', '状态：待确认', '[Answer]:',
  ].join('\n')).replace('未决事项：无', '未决事项：Q2')
  await projectFile(h, step.interviewFile, draft)
  await projectFile(h, mapPath, domainMap('ordering'))
  const glossary = orderGlossary
  const adr = 'aidlc/knowledge/adr/0001-partial.md'
  const term = '## 订单上下文\n\n**部分取消**：仅取消订单中的部分商品。\n避免使用：部分作废。'
  const record = async (path, content, extra = {}) => {
    const result = extra.retain
      ? await h.run({ ...step.tools.retain_requirement_doc, decisionId: 'Q1', key: path === glossary ? 'ordering::部分取消' : 'global::ADR-0001', reason: content })
      : await h.fileTool('write', { file_path: path, content })
    step = await next()
    return result
  }
  const count = h.questions.length
  assert.equal((await record(glossary, term)).path, glossary)
  assert.equal(h.questions.length, count)
  h.answers.push('确认写入')
  assert.match((await h.fileTool('edit', { file_path: glossary, old_string: term, new_string: term + '\n**部分作废**：另一含义。' })).error, /ordering.*部分作废.*部分取消/)
  assert.equal((await record(adr, '# 取消粒度\n\n按商品记录取消，支持部分履约。')).path, adr)
  assert.deepEqual(step.interview.ready, ['Q2'])
  assert.deepEqual(step.interview.knowledgeActions, [])
  assert.ok(step.domainEvidence.some(item => item.content.includes('部分作废')))
  file.content = draft.replace('待确认', '已确认').replace('[Answer]:\n', '[Answer]: 订单所有人。\n').replace('未决事项：Q2', '未决事项：无')
  await projectFile(h, step.interviewFile, file.content)
  assert.deepEqual((await next()).interview.knowledgeActions, [])
  file.content = file.content.replace('允许部分取消。', '只允许整单取消。').replace('global::ADR-0001', 'global::ADR-0001、global::ADR-0002')
  await projectFile(h, step.interviewFile, file.content)
  h.restart()
  step = await next()
  assert.deepEqual(step.interview.knowledgeActions.filter(item => item.action.startsWith('review')).map(item => item.path), [glossary, adr])
  await h.confirmFixture((await h.run({ action: 'status' })).active, h.first, docs)
  step = await next()
  const report = () => h.run({ ...step.nextCall, summary: '仅整单取消。', artifacts: docs })
  assert.match((await report()).issues.join(), /关联文档待复核/)
  assert.match((await record(glossary, '另一条定义')).error, /edit/)
  h.answers.push('暂不保留')
  assert.match((await record(adr, '其他渠道仍有部分取消。', { retain: true })).notice, /仍待复核/)
  assert.equal(step.interview.knowledgeActions.length, 3)
  const beforeRetain = h.questions.length
  assert.equal((await record(glossary, '其他渠道仍有部分取消。', { retain: true })).retained, true)
  assert.equal(h.questions.length, beforeRetain)
  assert.equal(await readFile(join(h.workspace, glossary), 'utf8'), term)
  assert.deepEqual(step.interview.knowledgeActions.filter(item => item.action.startsWith('review')).map(item => item.path), [adr])
  h.answers.push('确认写入')
  const replacement = 'aidlc/knowledge/adr/0002-whole.md'
  assert.equal((await record(replacement, '# 仅整单取消\n\n避免拆单账务不一致。\n替代决定：' + adr)).path, replacement)
  assert.equal(step.projectKnowledge.supersededBy[adr], replacement)
  assert.deepEqual(step.interview.knowledgeActions, [])
  h.answers.push('确认并继续')
  assert.equal((await report()).stage, '1.4')
})

test('编码计划阶段用原生文件工具维护词表，失败不审计，新增、修订和删除不额外审批', async t => {
  const h = await harness(t)
  await h.begin('/feature 明确订单状态含义')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  await projectFile(h, mapPath, domainMap('ordering'))
  const file_path = orderGlossary
  const count = h.questions.length
  const content = '## 订单上下文\n\n**订单状态**：订单的履约阶段。'
  const edit = (old_string, new_string) => h.fileTool('edit', { file_path, old_string, new_string })
  assert.equal((await h.fileTool('write', { file_path, content }, '宿主拒绝')).error, '宿主拒绝')
  assert.equal((await h.run({ action: 'next' })).revision, task.revision)
  assert.equal((await h.fileTool('write', { file_path, content })).path, file_path)
  assert.match((await edit('原文不存在', '内容')).error, /唯一匹配/)
  const revised = content + '\n避免使用：状态。'
  assert.equal((await edit(content, revised)).path, file_path)
  assert.equal((await edit('\n避免使用：状态。', '')).path, file_path)
  assert.equal(await readFile(join(h.workspace, file_path), 'utf8'), content)
  assert.equal(h.questions.length, count)
  assert.equal((await h.run({ action: 'next' })).revision, task.revision + 3)
})

test('当轮登记地图与同名词，逐词复核，失效题可撤回原词但不能删除其他题仍引用的词', async t => {
  const h = await harness(t)
  await h.begin('/feature 核对订单和退款状态')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const next = () => h.run({ action: 'next' })
  const step = await next()
  const question = ['### Q1 订单如何处理？', '轮次：1', '依赖：无', '状态：已确认', '关联需求：FR1',
    '关联词表：ordering::状态、ordering::订单行', '[Answer]: 按订单行管理。'].join('\n')
  const second = ['### Q2 退款状态呢？', '轮次：1', '依赖：无', '状态：待确认', '关联词表：refund::状态'].join('\n')
  const save = (a, b) => projectFile(h, step.interviewFile, '## 澄清记录\n' + a + '\n' + b)
  await save(question, second)
  assert.deepEqual((await next()).interview.knowledgeActions.map(row => row.action), ['register_domain', 'register_domain'])
  const write = (file_path, content) => h.fileTool('write', { file_path, content })
  assert.match((await write(orderGlossary, '**状态**：履约阶段。')).error, /登记领域/)
  assert.match((await write('aidlc/knowledge/GLOSSARY.md', '**状态**：履约阶段。')).error, /精确路径/)
  assert.equal((await write(mapPath, domainMap('ordering', 'refund'))).path, mapPath)
  const term = '**状态**：履约阶段。'
  const row = '**订单行**：一种商品对应的明细。'
  assert.equal((await write(orderGlossary, '# 订单\n' + term + '\n' + row)).path, orderGlossary)
  assert.deepEqual((await next()).interview.knowledgeActions, [])
  const confirmed = second.replace('待确认', '已确认') + '\n[Answer]: 以款项到账为准。'
  await save(question, confirmed)
  assert.deepEqual((await next()).interview.knowledgeActions.map(row => row.key), ['refund::状态'])
  const refund = 'aidlc/knowledge/domains/refund/GLOSSARY.md'
  assert.equal((await write(refund, '**状态**：资金退回阶段。')).path, refund)
  const changed = question.replace('按订单行管理。', '不再单独管理。')
  await save(changed, confirmed)
  h.restart()
  const pending = await next()
  assert.deepEqual(pending.interview.knowledgeActions.map(row => row.key), ['ordering::状态', 'ordering::订单行'])
  assert.equal((await h.run({ ...pending.tools.retain_requirement_doc, decisionId: 'Q1', key: 'ordering::状态', reason: '名称仍适用' })).retained, true)
  assert.deepEqual((await next()).interview.knowledgeActions.map(row => row.key), ['ordering::订单行'])
  const obsolete = changed.replace('已确认', '已失效\n失效依据：不再涉及订单')
  await save(obsolete, confirmed.replace('refund::状态', 'refund::状态、ordering::订单行'))
  const remove = old_string => h.fileTool('edit', { file_path: orderGlossary, old_string, new_string: '' })
  assert.match((await remove(row)).error, /仍有有效/)
  assert.equal((await remove(term)).path, orderGlossary)
  assert.deepEqual((await next()).interview.knowledgeActions.map(row => row.key), ['ordering::订单行'])
  assert.match(await readFile(join(h.workspace, refund), 'utf8'), /资金退回/)
  const audit = (await h.full(await h.run({ action: 'status' }))).active.decisions.at(-1)
  assert.equal(audit.key, 'ordering::状态')
  assert.equal(audit.previous, digest(term))
  assert.equal(audit.hash, null)
  assert.equal(audit.operation, 'remove')
  assert.equal(task.stage.id, '1.3')
})

test('免提问时使用原始请求，首次漏写阻断提交，拒绝 ADR 留痕并在重启后结清', async t => {
  const h = await harness(t)
  await h.begin('/feature 订单状态指履约进度')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const docs = fixtureDocuments(task.stage)
  const transcript = docs.find(doc => doc.name.endsWith('-questions.md'))
  transcript.content = transcript.content.replace('## 需求分析', '## 需求分析\n关联需求：FR1\n关联词表：ordering::状态\n关联决策：ordering::ADR-0001')
  await projectFile(h, mapPath, domainMap('ordering'))
  const next = () => h.run({ action: 'next' })
  await h.confirmFixture(task, h.first, docs)
  const report = async () => h.run({ ...(await next()).nextCall, artifacts: docs, summary: '按已明确的要求处理。' })
  const failed = await report()
  assert.match(failed.issues.join(), /ordering::状态/)
  assert.match(failed.issues.join(), /ordering::ADR-0001/)
  assert.equal((await h.fileTool('write', { file_path: orderGlossary, content: '**状态**：履约进度。' })).path, orderGlossary)
  const path = 'aidlc/knowledge/domains/ordering/adr/0001-state.md'
  h.answers.push('暂不写入')
  assert.match((await h.fileTool('write', { file_path: path, content: '# 以履约系统为准' })).error, /拒绝/)
  h.restart()
  assert.deepEqual((await next()).interview.knowledgeActions, [])
  const count = h.questions.length
  assert.match((await h.fileTool('write', { file_path: path, content: '# 以履约系统为准' })).error, /重复申请/)
  assert.equal(h.questions.length, count)
  await assert.rejects(readFile(join(h.workspace, path)), { code: 'ENOENT' })
  h.answers.push('确认并继续')
  assert.equal((await report()).stage, '1.4')
  const active = createIntentStore(h.profileDir, { warn() {} }).load(h.workspace).tasks[task.id]
  assert.deepEqual(active.domainBindings, [{ id: 'FR1', domains: [], terms: ['ordering::状态'], adrs: [] }])
})

test('地图校验领域和路径，独立编号，禁止跨域替代，识别未引用资料在审批期间发生的变化', async t => {
  const h = await harness(t)
  await h.begin('/feature 只处理订单')
  await toRequirements(h, (await h.run({ action: 'status' })).active)
  const write = (file_path, content) => h.fileTool('write', { file_path, content })
  for (const map of [domainMap('global'), domainMap('ordering', 'ordering'), domainMap('../invalid'),
    domainMap('ordering').replace('"name":', '"paths":["../outside"],"name":')]) {
    assert.match((await write(mapPath, map)).error, /领域须有/)
  }
  const map = domainMap('ordering', 'refund')
  assert.equal((await write(mapPath, map)).path, mapPath)
  assert.match((await h.fileTool('edit', { file_path: mapPath, old_string: map, new_string: domainMap('ordering') })).error, /稳定领域标识/)
  const paths = ['aidlc/knowledge/adr/0001-shared.md', 'aidlc/knowledge/domains/ordering/adr/0001-x.md', 'aidlc/knowledge/domains/refund/adr/0001-y.md']
  for (const path of paths) await projectFile(h, path, '# 当前决定')
  const step = await h.run({ action: 'next' })
  assert.equal(step.projectKnowledge.adrPaths['global::ADR-0001'], paths[0])
  assert.equal(step.projectKnowledge.adrPaths['ordering::ADR-0001'], paths[1])
  assert.equal(step.projectKnowledge.adrPaths['refund::ADR-0001'], paths[2])
  assert.deepEqual(step.domainEvidence.map(row => row.path), paths.slice(0, 2))
  assert.match((await write(paths[1].replace('0001', '0002'), '# 新决定\n替代决定：' + paths[2])).error, /同一领域/)
  const task = (await h.run({ action: 'status' })).active
  h.answers.push(({ id }) => {
    appendFileSync(join(h.workspace, paths[2]), '\n外部修改')
    return { id, selected: ['确认并继续'] }
  })
  assert.match((await submit(h, task)).notice, /词表或 ADR 已变化/)
})

test('需求、访谈与单元提交拒绝无效领域引用', async t => {
  const h = await harness(t)
  await h.begin('/feature 管理订单')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.3')
  const docs = fixtureDocuments(task.stage)
  const trace = docs.find(doc => doc.name === 'traceability.json')
  trace.content = JSON.stringify({ ids: [{ id: 'FR1', kind: 'functional', terms: ['ordering::未知词条'] }] })
  assert.match((await submit(h, task, { artifacts: docs })).error, /缺失词条/)
  const file = docs.find(doc => doc.name.endsWith('-questions.md'))
  file.content = file.content.replace('## 需求分析', '## 需求分析\n关联词表：状态')
  assert.match((await submit(h, task, { artifacts: docs })).error, /限定标识/)
  task = await advanceTo(h, task, '1.6')
  const graphDocs = fixtureDocuments(task.stage)
  const graph = graphDocs.find(doc => doc.name === 'unit-of-work-dependency.md')
  graph.content = graph.content.replace('"domains":[]', '"domains":["unknown"]')
  assert.match((await submit(h, task, { artifacts: graphDocs })).error, /已登记的 domains/)
})

test('跳过前置单元只阻塞依赖链，重启后仍阻塞，回退重做可解锁', async t => {
  const started = []
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation(args) {
      if (args.label.startsWith('编码 ')) {
        started.push(JSON.parse(args.prompt[0].text.split('\n').at(-1)).unit)
        if (started.length === 1) return { result: Promise.resolve({ stopReason: 'completed',
          structured: { outcome: 'failed', summary: '无法生成凭据。' } }) }
      }
      return fixtureAgent(args)
    } })
  await h.begin('/feature 生成和使用凭据')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.6')
  const artifacts = fixtureDocuments(task.stage)
  const graph = artifacts.find(file => file.name === 'unit-of-work-dependency.md')
  const units = [[], ['U1'], ['U2'], []].map((depends_on, i) =>
    fixtureUnit('U' + (i + 1), depends_on))
  graph.content = graph.content.replace(/^\{"units":.*$/m, JSON.stringify({ units }))
  task = await advanceTo(h, await submit(h, task, { artifacts }), '2.5')
  const scopes = units.map(({ id }) => ({ id, assignment: '实施 ' + id, paths: [] }))
  h.answers.push('确认并继续')
  task = await submit(h, task, { artifacts: [...fixtureDocuments(task.stage),
    { name: 'unit-execution-plan.json', content: JSON.stringify({ units: scopes }) }] })
  h.answers.push({ choice: '跳过', comment: '凭据暂不可用' })
  task = await h.run(task.stageCalls.dispatch_units)
  assert.equal(task.error, undefined)
  assert.deepEqual(task.readyUnits, ['U4'])
  h.restart()
  task = await h.run((await h.run({ action: 'next' })).preferredCall)
  task = await h.run(task.stageCalls.integrate_units)
  assert.deepEqual(started, ['U1', 'U4'])
  assert.deepEqual(task.readyUnits, [])
  const blocked = await h.run({ action: 'next' })
  assert.equal(blocked.kind, 'waiting')
  assert.match(blocked.notice, /U1.*U2/)
  assert.equal(blocked.nextCall, undefined)
  assert.match((await h.run({ action: 'dispatch_unit', revision: task.revision })).error, /U1.*U2/)
  assert.match((await submit(h, task)).error, /U1.*U2/)
  h.answers.push('回退')
  task = await h.run(blocked.rewindCall)
  assert.deepEqual(task.readyUnits, ['U1', 'U4'])
  task = await h.run(task.stageCalls.dispatch_units)
  task = await h.run(task.stageCalls.integrate_units)
  assert.deepEqual(task.readyUnits, ['U2', 'U4'])
  assert.equal(task.units[0].skipped, undefined)
})

function beginFix(h, task) {
  return h.run({ action: 'begin_fix', taskId: task.id, revision: task.revision,
    reason: task.diagnosis?.rootCause ?? '已核对回放和现场日志，重复事件未去重。' })
}

test('缺陷修复先运行指定的复现检查，拒绝直接修复、无关检查和过期证据', async t => {
  const h = await harness(t)
  await h.begin('/bugfix 重复取消导致重复返券')
  const plan = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const implementation = fixtureImplementation(plan)
  implementation.checks.unshift({ id: 'build', target: '构建', command: 'npm run build' })
  implementation.reproductionCheckId = 'regression'
  let task = await submit(h, plan, { implementation })
  const step = await h.run({ action: 'next' })
  assert.deepEqual(step.preferredCall, { action: 'run_verification', revision: task.revision, checkId: 'regression' })
  assert.match((await beginFix(h, task)).error, /复现.*regression/)
  task = await h.verify(task, 0, 'build')
  assert.equal((await h.run({ action: 'next' })).preferredCall.checkId, 'regression')
  task = await h.verify(task, 1, 'regression')
  await projectFile(h, 'order.js', '修改了原始源码')
  assert.match((await beginFix(h, task)).error, /复现.*regression/)
  assert.equal((await h.run({ action: 'next' })).preferredCall.checkId, 'regression')
  task = await h.verify(task, 1, 'regression')
  const before = task.verification[0].callId
  h.restart()
  const ready = await h.run({ action: 'next' })
  assert.equal(ready.preferredCall.action, 'begin_fix')
  assert.equal(ready.reproduction.callId, before)
  assert.equal(ready.nextActions, undefined)
  const recovery = await h.run({ action: 'recover_verification', revision: task.revision, checkId: 'regression',
    callId: before, test: { failure: { category: 'code', diagnosis: '重复返券。', fix: '修复返券。', impact: '取消订单。' } } })
  assert.match(recovery.error, /首次派发前/)
  task = await beginFix(h, task)
  assert.equal(task.fixEvidence.runs[0].callId, before)
  task = await submit(h, task)
  assert.equal(task.stage.id, '2.7')
  assert.ok(!(await h.run({ action: 'status' })).active.testEvidence.some(run => run.callId === before))
  task = await h.verify(task, 0, 'regression')
  assert.notEqual(task.verification[0].callId, before)
  assert.equal(task.verification[0].outcome, 'passed')
})

test('修复前遇到环境阻塞须先恢复，首个可执行检查通过也不能抵扣修复后验收', async t => {
  let blocked = true
  const h = await harness(t, undefined, async ({ calls: [call] }) => {
    const { workdir } = JSON.parse(call.arguments)
    return { results: [{ result: { isError: false, value: { kind: 'foreground', cwd: workdir,
      exitCode: blocked ? 1 : 0, stderr: { text: blocked ? 'No compiler is provided in this environment' : '' } } } }] }
  })
  await h.begin('/bugfix 修复订单查询超时')
  const plan = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const implementation = fixtureImplementation(plan)
  implementation.checks.unshift({ id: 'manual', acceptance: observable, target: '人工联调' })
  const task = await advanceTo(h, plan, '2.6', { '2.5': { implementation } })
  assert.equal(task.stageCalls.run_verification.checkId, 'regression')
  const failed = await h.run(task.stageCalls.run_verification)
  assert.equal(failed.reproduction.outcome, 'unverified')
  assert.match((await beginFix(h, failed)).error, /复现检查/)
  const step = await h.run({ action: 'next' })
  assert.equal(step.preferredCall.action, 'read_verification_output')
  assert.equal(step.preferredCall.callId, failed.reproduction.callId)
  blocked = false
  const retry = step.nextActions[0].recover
  retry.test.failure.diagnosis = '缺少编译器。'
  const ready = await h.run({ ...retry, reason: '已安装编译器。' })
  assert.equal(ready.reproduction.outcome, 'passed')
  assert.ok(ready.stageCalls.begin_fix)
  const testing = await submit(h, await beginFix(h, ready))
  assert.equal(testing.stage.id, '2.7')
  assert.ok((await h.run({ action: 'status' })).active.testEvidence.every(run => !run.callId && run.outcome === 'unverified'))
})

test('复现目录不可用时停止自动修复和重复尝试，目录恢复后可复验', async t => {
  const h = await harness(t)
  await h.begin('/bugfix 修复订单导出')
  const plan = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const implementation = fixtureImplementation(plan)
  implementation.checks[0].cwd = 'orders'
  const task = await advanceTo(h, plan, '2.6', { '2.5': { implementation } })
  const failed = await h.run(task.stageCalls.run_verification)
  assert.equal(failed.reproduction.callId, null)
  const step = await h.run({ action: 'next' })
  assert.equal(step.kind, 'waiting')
  assert.equal(step.reason, 'reproduction_unavailable')
  assert.equal(step.preferredCall, undefined)
  assert.match(step.notice, /orders/)
  await mkdir(join(h.workspace, 'orders'))
  const ready = await h.run(step.tools.run_verification)
  assert.ok(ready.stageCalls.begin_fix)
})

test('缺陷复现编号必须指向可执行检查，仅人工验证的计划仍可登记现场证据', async t => {
  const h = await harness(t)
  await h.begin('/bugfix 修复需要现场核对的显示异常')
  const plan = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const implementation = { ...testGaps, scope: '现场显示', paths: ['orders.js'], checks: [{ id: 'manual', acceptance: observable, target: '现场复核' }] }
  const invalid = await submit(h, plan, { implementation: { ...implementation, reproductionCheckId: 'manual' } })
  assert.match(JSON.stringify(invalid.issues ?? invalid.error), /reproductionCheckId/)
  const task = await advanceTo(h, plan, '2.6', { '2.5': { implementation } })
  assert.equal(task.reproduction, undefined)
  assert.equal(task.stageCalls.run_verification, undefined)
  assert.equal((await h.run({ action: 'next' })).preferredCall.action, 'begin_fix')
})

async function diagnosticTask(h, kind = 'functional') {
  await h.begin('/bugfix 排查重复取消导致重复返券')
  const plan = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const implementation = fixtureImplementation(plan)
  implementation.checks.push({ id: 'original', target: '双端取消后只能返一张券', command: 'npm run replay' })
  implementation.reproductionCheckId = 'regression'
  implementation.diagnosis = { kind, originalCheckId: 'original',
    ...(kind === 'performance' && { workload: '并发 20，订单一万笔', metric: 'P95 毫秒' }) }
  return advanceTo(h, plan, '2.6', { '2.5': { implementation } })
}

const hypotheses = {
  phase: 'hypotheses', original: '双端同时取消已付款订单', minimal: '同一订单重复发送取消事件',
  expected: '仅返券一次', observed: '两条返券流水', symptomMatched: true,
  hypotheses: [
    { cause: '缺少幂等键', prediction: '固定事件编号重放仍会返两次' },
    { cause: '并发写冲突', prediction: '串行重放只返一次' },
    { cause: '客户端重复展示', prediction: '数据库只有一条流水' },
  ],
}
const observations = { phase: 'observations', observations: [
  { probe: '复用同一编号', result: '流水表新增两条', verdict: 'confirmed' },
  { probe: '串行重放', result: '仍有两条', verdict: 'excluded' },
  { probe: '直接查询流水表', result: '两条真实记录', verdict: 'excluded' },
], rootCause: '返券处理未校验事件编号' }
const closure = { cleanup: '已删除临时回放脚本并检索探针标记', regression: '订单消费者重复事件用例先失败后通过', prevention: '保留双端重放回归测试' }

test('系统诊断先核对原场景和最小复现，按预测验证后才修复，两个场景都需重新验证', async t => {
  const h = await harness(t)
  let task = await diagnosticTask(h)
  const next = () => h.run({ action: 'next' })
  assert.equal((await next()).preferredCall.checkId, 'original')
  task = await h.verify(task, 0, 'original')
  assert.equal((await next()).reason, 'symptom_not_reproduced')
  assert.match((await beginFix(h, task)).error, /未复现/)
  task = await h.verify(task, 1, 'original')
  const original = task.verification[0].callId
  assert.equal((await next()).preferredCall.checkId, 'regression')
  task = await h.verify(task, 1, 'regression')
  const minimal = task.verification[0].callId
  const first = (await next()).preferredCall
  assert.equal(first.action, 'record_diagnosis')
  assert.equal(first.diagnosis.phase, 'hypotheses')
  assert.match((await h.run({ ...first, diagnosis: { ...hypotheses, symptomMatched: false } })).error, /症状/)
  assert.match((await h.run({ ...first, diagnosis: { ...hypotheses, hypotheses: hypotheses.hypotheses.slice(0, 1) } })).error, /3.*5/)
  task = await h.run({ ...first, diagnosis: hypotheses })
  h.restart()
  const probes = (await next()).preferredCall
  assert.equal(probes.diagnosis.phase, 'observations')
  assert.match((await beginFix(h, task)).error, /诊断/)
  assert.match((await h.run({ ...probes, diagnosis: { ...observations, observations: [] } })).error, /逐项/)
  task = await h.run({ ...probes, diagnosis: observations })
  assert.equal(task.diagnosis.rootCause, observations.rootCause)
  const tag = task.diagnosis.probeTag
  task = await beginFix(h, task)
  assert.equal(task.fixEvidence.reason, observations.rootCause)
  await projectFile(h, 'orders.js', 'console.log("' + tag + '")')
  assert.match((await submit(h, task)).error, /探针/)
  await projectFile(h, 'orders.js', '处理订单')
  task = await submit(h, task)
  assert.equal(task.stage.id, '2.7')
  assert.equal((await next()).preferredCall.checkId, 'regression')
  task = await h.verify(task, 0, 'regression')
  assert.equal((await next()).preferredCall.checkId, 'original')
  assert.match((await submit(h, task, { test: { outcome: 'passed', diagnosis: closure } })).error, /run_verification/)
  task = await h.verify(task, 0, 'original')
  assert.match((await submit(h, task)).error, /清理/)
  task = await submit(h, task, { test: { diagnosis: closure } })
  assert.equal(task.status, 'completed')
  const report = await readFile(join(h.workspace, task.artifacts['2.7'].find(file => file.path.endsWith('/test-results.md')).path), 'utf8')
  for (const value of [original, minimal, hypotheses.minimal, observations.rootCause, closure.prevention, '串行重放']) assert.ok(report.includes(value), value)
})

test('系统诊断重跑复现或改变源码后，旧预测不能授权修复', async t => {
  const h = await harness(t)
  let task = await diagnosticTask(h)
  task = await h.verify(task, 1)
  task = await h.run({ ...task.stageCalls.record_diagnosis, diagnosis: hypotheses })
  task = await h.verify(task, 1, 'original')
  assert.equal(task.stageCalls.record_diagnosis.diagnosis.phase, 'hypotheses')
  task = await h.run({ ...task.stageCalls.record_diagnosis, diagnosis: hypotheses })
  task = await h.run({ ...task.stageCalls.record_diagnosis, diagnosis: observations })
  await projectFile(h, 'orders.js', '修改实现')
  assert.match((await beginFix(h, task)).error, /复现/)
  assert.equal((await h.run({ action: 'next' })).preferredCall.checkId, 'original')
})

test('系统诊断证据不足时继续观察，全部排除后重新提出假设', async t => {
  const h = await harness(t)
  let task = await diagnosticTask(h)
  task = await h.verify(task, 1)
  task = await h.run({ ...task.stageCalls.record_diagnosis, diagnosis: hypotheses })
  for (const verdict of ['inconclusive', 'excluded']) {
    const input = { phase: 'observations', observations: observations.observations.map(item => ({ ...item, verdict })) }
    const record = task.stageCalls.record_diagnosis
    assert.match((await h.run({ ...record, diagnosis: { ...input, rootCause: '猜测' } })).error, /尚无假设/)
    task = await h.run({ ...record, diagnosis: input })
    assert.equal(task.stageCalls.begin_fix, undefined)
    assert.equal(task.stageCalls.record_diagnosis.diagnosis.phase, verdict === 'excluded' ? 'hypotheses' : 'observations')
  }
})

test('系统诊断保留偶发失败率并拒绝不同负载的性能复测', async t => {
  for (const kind of ['intermittent', 'performance']) await t.test(kind, async t => {
    const h = await harness(t)
    let task = await diagnosticTask(h, kind)
    task = await h.verify(task, 1)
    const flaky = kind === 'intermittent'
    const sample = flaky ? { attempts: 100, failures: 12 } : { workload: '并发 20，订单一万笔', metric: 'P95 毫秒', value: 600 }
    const after = flaky ? { attempts: 100, failures: 0 } : { ...sample, value: 85 }
    const badData = flaky ? { ...sample, failures: 101 } : { ...sample, workload: '单用户' }
    const expected = flaky ? /失败次数/ : /负载/
    const start = task.stageCalls.record_diagnosis
    assert.match((await h.run({ ...start, diagnosis: { ...hypotheses, ...badData } })).error, expected)
    task = await h.run({ ...start, diagnosis: { ...hypotheses, ...sample } })
    task = await h.run({ ...task.stageCalls.record_diagnosis, diagnosis: observations })
    task = await submit(h, await beginFix(h, task))
    task = await h.verify(task, 0)
    assert.match((await submit(h, task, { test: { diagnosis: { ...closure, ...badData } } })).error, expected)
    task = await submit(h, task, { test: { diagnosis: { ...closure, ...after } } })
    assert.equal(task.status, 'completed')
    const path = task.artifacts['2.7'].find(file => file.path.endsWith('/test-results.md')).path
    const report = await readFile(join(h.workspace, path), 'utf8')
    assert.match(report, flaky ? /12\/100 次失败，失败率 12\.00%/ : /并发 20，订单一万笔，P95 毫秒 600/)
    assert.match(report, flaky ? /0\/100 次失败，失败率 0\.00%/ : /并发 20，订单一万笔，P95 毫秒 85/)
  })
})

test('只读分流沿用领域证据，不建任务，明确启动时复用分流结论', async t => {
  const h = await harness(t)
  await projectFile(h, mapPath, domainMap('ordering'))
  await projectFile(h, orderGlossary, '**订单行**：单种商品。避免使用：明细。')
  await projectFile(h, 'aidlc/knowledge/adr/0001-order.md', '# 按订单行履约')
  assert.equal((await h.send('/aidlc 订单行查询')).messages.at(-1).source.name, 'td-aidlc')
  const start = await h.run({ action: 'next' })
  const preview = await h.run({ ...start.triageCall, request: '订单行查询' })
  assert.equal(preview.kind, 'triage')
  assert.equal(preview.preview, true)
  assert.match(JSON.stringify(preview.domainEvidence), /按订单行履约/)
  assert.match(preview.playbook.check, /别名/)
  assert.deepEqual((await h.run({ action: 'status' })).tasks, [])
  await assert.rejects(stat(join(h.workspace, 'aidlc/intents')), { code: 'ENOENT' })
  const call = { ...preview.proposeCall, title: '订单行查询', route: 'feature' }
  const blocked = await h.run({ ...call, action: 'start' })
  assert.match(blocked.error, /推荐路线/)
  assert.equal(h.questions.length, 0)
  h.answers.push('开始')
  const proposal = await h.run(triageInput(call, 'light', { category: 'enhancement' }))
  const task = await h.run(proposal.nextCall)
  assert.equal(task.stage.id, '1.2')
  assert.equal(task.triage.mode, 'light')
  const other = await h.run({ action: 'next', request: '另一个需求' })
  assert.equal(other.preview, true)
  assert.equal(other.nextCall, undefined)
  assert.equal((await h.run({ action: 'next' })).revision, task.revision)
  assert.equal(task.artifacts['1.1'], undefined)
  assert.equal(h.questions.length, 1)
  const requirements = await submit(h, task)
  assert.equal(requirements.stage.id, '1.3')
  assert.equal((await h.run({ action: 'next' })).triage.existing, task.triage.existing)
})

test('分流补问在重启后保留，拒绝跨任务、过期和跳过分流，轻量路线不创建逆向目录', async t => {
  const h = await harness(t)
  await h.begin('/bugfix 修复登录超时')
  const step = await h.run({ action: 'next' })
  assert.equal(step.kind, 'triage')
  assert.equal(step.nextCall.triage.category, 'bug')
  assert.equal(step.templates, undefined)
  const call = triageInput(step.nextCall)
  for (const bad of [
    { ...call, taskId: '其他任务' }, { ...call, triage: { ...call.triage, existing: '' } },
    { ...call, triage: { ...call.triage, mode: 'other' } },
    { action: 'report', outcome: 'skip', stage: '1.1', reason: '直接进入' },
    { action: 'analyze_reverse', revision: step.revision, scan: { reposPath: '.', paths: ['.'] } },
  ]) assert.equal((await h.run(bad)).committed, false)
  const question = '超时发生在登录还是刷新？'
  const waiting = await h.run(triageInput(step.nextCall, 'light', { state: 'needs-info', question }))
  assert.equal(waiting.kind, 'waiting')
  h.restart()
  const resumed = await h.run({ action: 'next' })
  assert.equal(resumed.previous.question, question)
  assert.equal((await h.run(call)).errorCode, 'stale_revision')
  const task = await h.run(triageInput(resumed.nextCall, 'light', { summary: '用户确认仅登录超时。' }))
  assert.equal(task.stage.id, '2.5')
  assert.equal(task.triage.summary, '用户确认仅登录超时。')
  assert.equal(h.questions.length, 0)
  assert.equal(task.decisions.filter(item => item.type === '需求分流').length, 2)
  await assert.rejects(stat(join(h.workspace, 'aidlc/intents', task.intentDirectory, 'inception/reverse-engineering')), { code: 'ENOENT' })
  assert.equal((await h.run(triageInput(resumed.nextCall))).committed, false)
  h.answers.push('回退')
  await h.run({ action: 'rewind', stage: '1.1', reason: '改为重新调查。' })
  const reopened = await h.run({ action: 'next' })
  assert.equal(reopened.kind, 'triage')
  assert.equal(reopened.previous, undefined)
})

test('已有实现、明确否决和需人工实施分别留痕并释放工作区，恢复时可重议', async t => {
  const h = await harness(t)
  for (const extra of [{ state: 'wontfix', disposition: 'implemented' }, { state: 'wontfix', disposition: 'rejected' },
    { state: 'ready-for-human' }]) {
    await h.begin('/express 支持订单行筛选')
    const step = await h.run({ action: 'next' })
    assert.equal((await h.run(triageInput(step.nextCall, 'light', { state: 'wontfix' }))).committed, false)
    const result = await h.run(triageInput(step.nextCall, 'light', extra))
    assert.equal(result.kind, 'parked')
    assert.equal(result.triage.disposition, extra.disposition)
    assert.equal((await h.run({ action: 'status' })).active, null)
  }
  const snapshot = await h.run({ action: 'status' })
  assert.equal(snapshot.tasks.length, 3)
  h.answers.push('恢复')
  await h.run({ action: 'resume', taskId: snapshot.tasks[0].id })
  assert.equal((await h.run({ action: 'next' })).previous.state, 'wontfix')
  assert.equal((await triage(h)).stage.id, '2.5')
})

test('专项逆向只生成一份报告，后续补查不改写上游或强制建立知识库', async t => {
  const h = await harness(t)
  await h.begin('/feature 调整订单筛选')
  const task = await triage(h, 'focused')
  assert.deepEqual(task.stage.files, ['reverse-engineering.md'])
  const step = await h.run({ action: 'next' })
  assert.equal(step.templates.length, 1)
  assert.equal(step.tools.analyze_reverse.collaborators, false)
  const scan = { reposPath: '.', paths: ['.'] }
  const checked = await h.run({ ...step.tools.check_codekb, scan })
  assert.equal(checked.matched, false)
  assert.equal(checked.revision, task.revision)
  const analyzed = await h.run({ ...step.tools.analyze_reverse, scan })
  const submitted = await h.run({ ...analyzed.stageCalls.report, summary: '定位筛选链路。' })
  assert.equal(submitted.stage, '1.2')
  const paths = submitted.upstream[0].files
  assert.equal(paths.length, 1)
  assert.match(paths[0], /reverse-engineering\.md$/)
  const before = await readFile(join(h.workspace, paths[0]), 'utf8')
  await advanceTo(h, (await h.run({ action: 'status' })).active, '1.3')
  const interview = await h.run({ action: 'next' })
  const evidence = await h.run({ ...interview.tools.analyze_reverse, fact: '查询是否校验权限？', scan })
  assert.ok(evidence.evidence)
  assert.equal((await h.run({ action: 'next' })).revision, interview.revision)
  assert.equal(await readFile(join(h.workspace, paths[0]), 'utf8'), before)
  await assert.rejects(stat(join(h.workspace, 'aidlc/codekb')), { code: 'ENOENT' })
})

test('轻量分流后可在需求、领域设计和编码计划补做专项逆向，随当前阶段校验和冻结', async t => {
  for (const id of ['1.3', '1.5', '2.5']) await t.test(id, async t => {
    const h = await harness(t)
    await h.begin('/feature 调整订单链路')
    const task = await advanceTo(h, (await h.run({ action: 'status' })).active, id)
    const call = { ...task.stageCalls.analyze_reverse, scan: { reposPath: '.', paths: ['.'] } }
    assert.match((await h.run(call)).error, /专项逆向问题/)
    const result = await h.run({ ...call, fact: '订单是否跨仓库？' })
    assert.equal(result.stage.id, id)
    assert.equal(Boolean(result.leadDelivered), false)
    if (result.stageCalls.confirm_summary) await h.confirmFixture(result)
    h.restart()
    const step = await h.run({ action: 'next' })
    assert.equal(step.reverseReport.fact, '订单是否跨仓库？')
    assert.ok(step.templates.some(file => file.name === 'reverse-engineering.md'))
    const path = join(h.workspace, step.reverseReport.path)
    const content = await readFile(path, 'utf8')
    await writeFile(path, '# 未核对')
    const args = { ...step.nextCall, summary: '已核对证据。', artifacts: fixtureDocuments(task.stage),
      ...(id === '2.5' && { implementation: fixtureImplementation(task) }) }
    assert.match((await h.run(args)).issues.join(' '), /reverse-engineering\.md.*分析范围/)
    await writeFile(path, content)
    const submitted = await h.run(args)
    if (task.stage.gate) {
      assert.equal(submitted.kind, 'waiting')
      assert.equal((await h.run({ ...call, revision: submitted.revision, fact: '继续查证' })).committed, false)
      h.answers.push('确认并继续')
      await h.run(submitted.reviewCall)
    }
    const next = await h.run({ action: 'next' })
    assert.ok(next.upstream.some(entry => entry.stage === id && entry.files.includes(step.reverseReport.path)))
  })
})

test('长请求分流预览分页保留原始问题，不产生任务', async t => {
  const h = await harness(t)
  const request = '订单行的查询范围。'.repeat(1800)
  let page = await h.run({ action: 'next', request })
  assert.equal(page.kind, 'continue')
  let text = page.text
  while (page.nextCall) {
    assert.ok(page.nextCall.requestId)
    assert.equal(page.nextCall.request, undefined)
    page = await h.run(page.nextCall)
    text += page.text
  }
  assert.equal(JSON.parse(text).request, request)
  assert.equal((await h.run({ action: 'status' })).tasks.length, 0)
})

test('完整逆向改换已检查范围后不会以旧范围发布快照', async t => {
  const h = await harness(t)
  git(h, 'init', '-q')
  await projectFile(h, 'orders/list.js', 'export const orders = []')
  await projectFile(h, 'auth/check.js', 'export const check = true')
  git(h, 'add', 'orders', 'auth')
  git(h, 'commit', '-qm', '添加源码')
  await h.begin('/feature 系统盘点')
  const task = await triage(h, 'full')
  const scope = { reposPath: '.', paths: ['orders'] }
  const checked = await h.run({ ...task.stageCalls.check_codekb, scan: scope })
  assert.deepEqual(checked.stageCalls.analyze_reverse.scan, scope)
  const analyzed = await h.run({ ...checked.stageCalls.analyze_reverse, scan: { reposPath: '.', paths: ['auth'] } })
  const result = await submit(h, analyzed)
  assert.equal(result.stage.id, '1.2')
  assert.equal(result.artifacts['1.1'].some(file => file.path.startsWith('aidlc/codekb/')), false)
  await assert.rejects(stat(join(h.workspace, 'aidlc/codekb')), { code: 'ENOENT' })
})

test('新任务逐阶段校验测试入口、模块深度、单元交付和计划，审批后传到开发及评审', async t => {
  const prompts = new Map()
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation(args) {
      prompts.set(args.label, args.prompt[0].text)
      return fixtureAgent(args)
    } })
  await projectFile(h, 'aidlc/knowledge/code-reviewer/租户.md', '代码评审专用的租户隔离基线')
  await h.begin('/feature 运营按订单编号查询，核对租户权限和历史数据兼容性')
  let task = (await h.run({ action: 'status' })).active
  const cases = [
    ['1.3', 'requirements.md', '测试入口：订单查询接口', '测试入口：待定', /测试入口/],
    ['1.5', 'components.md', '删除推演：各调用方需自行鉴权', '', /删除推演/],
    ['1.6', 'unit-of-work-dependency.md', '"slice":"behavior"', '"slice":"database"', /slice/],
    ['1.7', 'contract-summary.md', '行为验证：从查询入口检查无权限响应', '', /行为验证/],
    ['2.5', 'code-generation-plan.md', '入口与验收映射：订单查询接口核对有权和无权场景', '', /入口与验收映射/],
  ]
  for (const [id, name, original, replacement, issue] of cases) {
    task = await advanceTo(h, task, id)
    const step = await h.run({ action: 'next' })
    const template = step.templates.find(file => file.name === name)
    assert.match(template.content, issue)
    const artifacts = fixtureDocuments(task.stage)
    const doc = artifacts.find(file => file.name === name)
    doc.content = doc.content.replace(original, replacement)
    if (id === '1.3') doc.content += '\n```text\n测试入口：代码示例无效\n```'
    const questions = h.questions.length
    assert.match((await submit(h, task, { artifacts })).error, issue)
    assert.equal(h.questions.length, questions)
    if (task.stage.gate) h.answers.push('确认并继续')
    task = await submit(h, task)
    assert.equal(task.error, undefined)
    if (id === '1.3') assert.match(h.questions.at(-1).detail, /测试入口：订单查询接口[\s\S]*测试先例：已有订单查询权限用例/)
    if (id === '2.5') assert.match(h.questions.at(-1).detail, /单元粒度[\s\S]*U1 按编号查询订单[\s\S]*前置：无[\s\S]*无权拒绝查询/)
  }
  assert.equal(h.questions.length, 3)
  assert.match(h.questions[1].question, /构建设计如何确认/)
  h.restart()
  task = await h.run((await h.run({ action: 'next' })).preferredCall)
  const brief = JSON.parse(prompts.get('编码 U1').split('\n').at(-1))
  assert.equal(brief.testDecisions.测试入口, '订单查询接口')
  assert.deepEqual(brief.acceptance, fixtureUnit('U1').acceptance)
  assert.deepEqual(brief.requirements, ['FR1'])
  task = await h.run(task.stageCalls.integrate_units)
  task = await submit(h, task)
  assert.equal(task.stage.id, '2.7')
  const review = id => [...prompts].find(([label]) => label.startsWith('评审 ' + id))[1]
  assert.match(review('1.5'), /删除推演.*适配器/)
  assert.match(review('1.6'), /按层分票/)
  assert.match(review('2.5'), /^# 架构评审/)
  assert.match(review('2.6'), /^# 代码评审者/)
  assert.match(review('2.6'), /必查关联材料：traceability.json.*实际源码及调用方/)
  assert.match(review('2.6'), /代码评审专用的租户隔离基线/)
  assert.doesNotMatch(prompts.get('编码 U1'), /代码评审专用的租户隔离基线/)
  for (const prompt of [prompts.get('编码 U1'), review('2.6')]) {
    assert.match(prompt, /安全风险必查项[\s\S]*兼容性风险必查项/)
  }
  assert.match(review('2.6'), /公开入口[\s\S]*无权拒绝查询/)
})

function sliceDocuments(stage, units) {
  const docs = fixtureDocuments(stage)
  const graph = docs.find(doc => doc.name === 'unit-of-work-dependency.md')
  graph.content = graph.content.replace(/^\{"units":.*$/m, JSON.stringify({ units }))
  return docs
}

test('工作单元拒绝缺少验收或阻塞依据的拆分，合并拆分意见可回退修订', async t => {
  const h = await harness(t)
  await h.begin('/feature 订单查询与导出')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.6')
  const propose = units => submit(h, task, { artifacts: sliceDocuments(task.stage, units) })
  const base = { ...fixtureUnit('U1'), slice: 'prefactor', delivery: '提取共用鉴权逻辑' }
  const query = fixtureUnit('U2', ['U1'])
  assert.match((await propose([base])).error, /直接依赖|声明依赖/)
  assert.match((await propose([base, { ...query, acceptance: [] }])).error, /acceptance/)
  assert.match((await propose([base, { ...query, blockedReason: '' }])).error, /blockedReason/)
  const layers = ['library', 'service', 'ui'].map((kind, i) => ({ id: 'U' + (i + 1), kind,
    depends_on: i ? ['U' + i] : [], requirements: ['FR1'], domains: [] }))
  assert.match((await propose(layers)).error, /delivery/)
  const plan = await advanceTo(h, await propose([base, query]), '2.5')
  const comment = '请合并鉴权和查询'
  h.answers.push({ choice: '要求修改', comment })
  await submit(h, plan)
  assert.match(h.questions.at(-1).detail, /前置：U1，需要已交付的订单查询能力/)
  h.restart()
  const step = await h.run({ action: 'next' })
  assert.equal(step.revisionFeedback, comment)
  h.answers.push('回退')
  assert.equal((await h.run({ ...step.tools.rewind_units, reason: comment })).stage.id, '1.6')
  const reopened = await h.run({ action: 'next' })
  assert.equal(reopened.revisionFeedback, comment)
  assert.deepEqual(reopened.units, [])
})

test('兼容迁移组必须先扩展再迁移，清理单元直接依赖所有批次', async t => {
  const h = await harness(t)
  await h.begin('/feature 迁移订单字段')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.6')
  const unit = (id, slice, deps) => ({ ...fixtureUnit(id, deps), slice, migration: '订单字段' })
  const propose = units => submit(h, task, { artifacts: sliceDocuments(task.stage, units) })
  const grow = unit('U1', 'expand')
  const first = unit('U2', 'migrate', ['U1'])
  const last = unit('U3', 'migrate', ['U1'])
  const drop = unit('U4', 'contract', ['U2', 'U3'])
  assert.match((await propose([grow, first])).error, /contract/)
  assert.match((await propose([grow, first, { ...last, depends_on: [] }, drop])).error, /须依赖兼容单元 U1/)
  assert.match((await propose([grow, first, last, { ...drop, depends_on: ['U2'] }])).error, /缺少 U3/)
  const result = await propose([grow, first, last, drop])
  assert.equal(result.stage.id, '1.7')
  assert.deepEqual(result.units.at(-1).dependsOn, ['U2', 'U3'])
})

test('接口探索并行使用三个独立只读视角，部分失败保留有效方案且不推进阶段', async t => {
  const ids = new Set()
  const prompts = []
  let h
  let available = true
  h = await harness(t, { getProvider: () => available, resolveMaxDepth: () => 1,
    startActivation(args) {
      if (!args.label.startsWith('接口方案')) return fixtureAgent(args)
      ids.add(args.childId)
      prompts.push(args.prompt[0].text)
      assert.match(h.guard({ agent: h.agent(args.childId), name: 'write' }), /只能读取/)
      return { result: Promise.resolve().then(() => {
        assert.equal(ids.size, 3)
        if (args.label.endsWith('2')) throw new Error('模拟接口探索失败')
        return { stopReason: 'completed', structured: { evidence: args.label + ' 已核对' } }
      }) }
    } })
  await h.begin('/feature 设计查询接口')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.5')
  const call = { ...(await h.run({ action: 'next' })).tools.explore_interfaces, fact: '订单查询调用方需保留权限检查' }
  assert.match((await h.run({ ...call, revision: task.revision - 1 })).error, /当前 1.5/)
  const result = await h.run(call)
  assert.equal(new Set(prompts).size, 3)
  assert.ok(prompts.every(text => text.includes(call.fact) && text.includes('projectKnowledge')))
  assert.equal(result.designs.filter(item => item.evidence).length, 2)
  assert.ok(result.designs[1].notice)
  assert.ok(h.logs.some(stack => stack.includes('模拟接口探索失败') && stack.includes('at ')))
  available = false
  assert.ok((await h.run(call)).designs.every(item => item.notice))
  assert.equal((await h.run({ action: 'next' })).revision, task.revision)
  available = true
  await submit(h, task)
  assert.match((await h.run(call)).error, /当前 1.5/)
})

test('声明行为类型仍需经过独立评审，按技术层拆单的阻断意见会退回原阶段', async t => {
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation(args) {
      if (!args.label.startsWith('评审 1.6') || !args.prompt[0].text.includes('仅新增数据库表')) return fixtureAgent(args)
      return { result: Promise.resolve({ stopReason: 'completed', structured: { findings: [
        { artifact: 'unit-of-work-dependency.md', severity: 'blocking', finding: '仅建表无法独立查询订单', remedy: '先贯通最小查询路径' },
      ] } }) }
    } })
  await h.begin('/feature 增加订单查询')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.6')
  const artifacts = sliceDocuments(task.stage, [{ ...fixtureUnit('U1'), delivery: '仅新增数据库表', acceptance: ['表存在'] },
    { ...fixtureUnit('U2', ['U1']), delivery: '仅新增接口' }, { ...fixtureUnit('U3', ['U2']), delivery: '仅新增页面' }])
  const result = await submit(h, task, { artifacts })
  assert.match(result.error, /仅建表无法独立查询订单/)
  assert.equal((await h.run({ action: 'next' })).stage, '1.6')
  assert.equal((await submit(h, task)).stage.id, '1.7')
})

function behaviorPlan(task) {
  const checks = fixtureUnit('U1').acceptance.map((target, i) => ({
    id: 'case' + i, unitId: 'U1', target, acceptance: [target], seam: '订单查询接口',
    testPath: 'orders.test.js', mockSource: '真实进程内依赖', expected: i ? '规格规定拒绝访问' : '规格规定返回指定订单',
    redSignal: '订单断言失败' + i, command: 'node orders.test.js ' + i,
  }))
  return { scope: '查询订单', tdd: true, checks: [...checks,
    { id: 'types', kind: 'typecheck', target: '检查类型', command: 'npm run typecheck' },
    { id: 'suite', kind: 'suite', target: '全量回归', command: 'npm test' }] }
}

test('计划要求 TDD 时，遗漏验收、混用入口或缺失独立预期均不能进入审批', async t => {
  const h = await harness(t)
  await h.begin('/feature 按 TDD 实现查询')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const count = h.questions.length
  const reject = async (change, pattern) => {
    const implementation = behaviorPlan(task)
    change(implementation)
    assert.match((await submit(h, task, { implementation })).error ?? '', pattern)
    assert.equal(h.questions.length, count)
  }
  await reject(plan => plan.checks.splice(1, 1), /无权拒绝查询/)
  await reject(plan => { plan.checks[0].seam = '私有方法' }, /入口/)
  await reject(plan => { delete plan.checks[0].expected }, /独立预期/)
  await reject(plan => { delete plan.checks[0].mockSource }, /替身契约/)
  await reject(plan => { plan.tdd = false }, /TDD/)
  await reject(plan => plan.checks.pop(), /全量/)
  await reject(plan => plan.checks.splice(2, 1), /类型检查/)
  await reject(plan => { plan.checks[1].command = plan.checks[0].command }, /定向/)
})

async function redGreenHarness(t, events = []) {
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    async startActivation(args) {
      if (!args.label.startsWith('编码')) return fixtureAgent(args)
      const { cycle } = JSON.parse(args.prompt[0].text.split('\n').at(-1))
      if (!cycle) return fixtureAgent(args)
      const { phase, check } = cycle
      events.push(phase + check.id)
      const write = path => h.guard({ agent: h.agent(args.childId), name: 'write', arguments: { file_path: join(args.cwd, path) } })
      if (phase === 'red') {
        assert.match(write('orders.js'), /测试文件/)
        assert.equal(write(check.testPath), undefined)
        appendFileSync(join(args.cwd, check.testPath), 'if(process.argv[2]==="' + check.id.at(-1) +
          '")require("node:assert").equal(require("./orders")(' + check.id.at(-1) + '),true,"' + check.redSignal + '")\n')
      } else {
        assert.match(write(check.testPath), /测试文件/)
        assert.equal(write('orders.js'), undefined)
        await writeFile(join(args.cwd, 'orders.js'), 'module.exports = i => i <= ' + check.id.at(-1))
      }
      return fixtureAgent(args)
    } }, async ({ calls }) => {
    const { command, workdir } = JSON.parse(calls[0].arguments)
    events.push(command)
    const { spawnSync } = await import('node:child_process')
    const result = command.startsWith('node ') ? spawnSync(process.execPath, command.split(' ').slice(1),
      { cwd: workdir, encoding: 'utf8' }) : { status: 0, stderr: '' }
    return { results: [{ result: { value: { kind: 'foreground', cwd: workdir, exitCode: result.status, stderr: { text: result.stderr } } } }] }
  })
  await projectFile(h, 'orders.js', 'module.exports = () => false')
  return h
}

test('TDD 逐项先红后绿，保持测试不变，按项检查类型，最终单独跑全量回归', async t => {
  const events = []
  const h = await redGreenHarness(t, events)
  await h.begin('/feature 按 TDD 实现订单查询')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  h.answers.push('确认并继续')
  task = await submit(h, task, { implementation: behaviorPlan(task) })
  assert.equal(task.error, undefined)
  task = await h.run(task.stageCalls.dispatch_units)
  assert.deepEqual(events, [0, 1].flatMap(i => ['redcase' + i, 'node orders.test.js ' + i, 'greencase' + i,
    'node orders.test.js ' + i, 'npm run typecheck']))
  h.restart()
  task = await h.run(task.stageCalls.integrate_units)
  assert.equal(task.error, undefined)
  task = await submit(h, task)
  assert.equal(task.stage.id, '2.7')
  assert.equal(events.includes('npm test'), false)
  assert.equal((await h.run({ action: 'next' })).preferredCall?.action, 'run_verification')
  assert.match((await submit(h, task, { test: { outcome: 'passed' } })).error, /未验证|全量/)
  task = await h.verify(task)
  assert.equal(events.at(-1), 'npm test')
  h.answers.push('确认并继续')
  task = await submit(h, task, { test: { outcome: 'passed' } })
  assert.equal(task.stage.id, '3.1')
  const report = await readFile(join(h.workspace, task.artifacts['2.7'].find(f => f.path.endsWith('test-results.md')).path), 'utf8')
  for (const item of fixtureUnit('U1').acceptance) assert.match(report, new RegExp(item + '.*红.*绿'))
})

for (const fail of [false, true]) test(fail ? '提前合入验证失败不会派发后继，重启仍须修复失败'
  : '滚动调度仅在前置评审合入且验证通过后启动后继，不等待独立慢单元', async t => {
  const events = []
  const slow = Promise.withResolvers()
  const notified = Promise.withResolvers()
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    capacityOf: () => ({ limit: 2, running: 0 }),
    async startActivation(args) {
      if (args.label.startsWith('评审 2.6')) events.push(args.label)
      if (!args.label.startsWith('编码 ')) return fixtureAgent(args)
      const { unit } = JSON.parse(args.prompt[0].text.split('\n').at(-1))
      events.push(unit)
      if (unit === 'U2') await slow.promise
      if (unit === 'U3') {
        assert.equal(await readFile(join(args.cwd, 'U1.txt'), 'utf8'), 'U1')
        notified.resolve()
      }
      await writeFile(join(args.cwd, unit + '.txt'), unit)
      return fixtureAgent(args)
    } }, async ({ calls }) => {
    const { command, workdir } = JSON.parse(calls[0].arguments)
    events.push(command)
    const failed = fail && command === 'npm test -- U1'
    if (failed) notified.resolve()
    return { results: [{ result: { value: { kind: 'foreground', cwd: workdir, exitCode: failed ? 1 : 0 } } }] }
  })
  git(h, 'init', '-q')
  git(h, 'commit', '--allow-empty', '-qm', '初始基线')
  await h.begin('/feature 订单查询和导出')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.6')
  const units = [fixtureUnit('U1'), fixtureUnit('U2'), fixtureUnit('U3', ['U1'])]
  task = await advanceTo(h, await submit(h, task, { artifacts: sliceDocuments(task.stage, units) }), '2.5')
  const scopes = units.map(({ id }) => ({ id, paths: [id + '.txt'], assignment: '实施 ' + id }))
  h.answers.push('确认并继续')
  task = await submit(h, task, { implementation: { ...fixtureImplementation(task), unitPaths: scopes }, artifacts: [...fixtureDocuments(task.stage),
    { name: 'unit-execution-plan.json', content: JSON.stringify({ units: scopes }) }] })
  assert.equal(task.error, undefined, JSON.stringify(task.issues ?? task.notice ?? task.pending))
  const pending = h.run(task.stageCalls.dispatch_units)
  let timer
  try {
    await Promise.race([notified.promise, new Promise(resolve => { timer = setTimeout(resolve, 8000) })])
    assert.deepEqual(events.slice(2), ['评审 2.6 U1', 'npm test -- U1', ...(fail ? [] : ['U3'])])
  } finally {
    clearTimeout(timer)
    slow.resolve()
    task = await pending
  }
  assert.deepEqual(task.unitWave.units.toSorted(), fail ? ['U1', 'U2'] : ['U2', 'U3'])
  h.restart()
  task = await h.run(task.stageCalls.integrate_units)
  assert.equal(task.error, undefined)
  assert.equal(events.filter(item => item === 'npm test -- U1').length, 1)
  if (fail) {
    assert.equal(task.kind, 'waiting')
    assert.ok(!events.includes('U3'))
    assert.equal(task.nextActions[0].checkId, 'U1')
    assert.equal(task.stageCalls.dispatch_units, undefined)
    return
  }
  assert.equal((await submit(h, task)).stage.id, '2.7')
  assert.equal(git(h, 'worktree', 'list', '--porcelain').match(/^worktree /gm).length, 1)
})

test('非 TDD 也须覆盖每条验收，计划正文指定 TDD 时不能省略循环', async t => {
  const h = await harness(t)
  await h.begin('/feature 按编号查询订单')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const implementation = fixtureImplementation(task)
  implementation.checks[1].acceptance.pop()
  assert.match((await submit(h, task, { implementation })).error, /无权拒绝查询/)
  const artifacts = fixtureDocuments(task.stage)
  artifacts.find(doc => doc.name === 'code-generation-plan.md').content += '\n本次采用 TDD，逐条先红后绿。'
  assert.match((await submit(h, task, { artifacts })).error, /TDD/)
})

test('TDD 零退出、非断言故障和错误标记均不能进入绿灯，拒绝通过改断言做绿', async t => {
  for (const [exitCode, text, expected] of [[0, '', 1], [1, 'SyntaxError: 订单断言失败0', 1],
    [1, 'AssertionError: 其他行为失败', 1], [1, '订单断言失败0\n数据库无法连接', 1],
    [1, 'AssertionError: 订单断言失败0', 2]]) {
    await t.test(text || '用例已经通过', async t => {
      const phases = []
      const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
        async startActivation(args) {
          if (args.label.startsWith('编码')) {
            const { cycle } = JSON.parse(args.prompt[0].text.split('\n').at(-1))
            phases.push(cycle.phase)
            if (cycle.phase !== 'diagnose') await writeFile(join(args.cwd, cycle.check.testPath), cycle.phase)
          }
          return fixtureAgent(args)
        } }, async ({ calls }) => ({ results: [{ result: { value: { kind: 'foreground',
          cwd: JSON.parse(calls[0].arguments).workdir, exitCode, stderr: { text } } } }] }))
      await h.begin('/feature 使用 TDD 查询')
      let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
      h.answers.push('确认并继续')
      task = await submit(h, task, { implementation: behaviorPlan(task) })
      task = await h.run(task.stageCalls.dispatch_units)
      assert.equal((await h.full(task)).kind, 'waiting')
      assert.deepEqual(phases, expected === 2 ? ['red', 'green'] : exitCode === 0 ? ['red', 'diagnose'] : ['red', 'red', 'diagnose'])
      assert.match(h.questions.at(-1).detail, expected === 1 ? /首次通过|断言标记不匹配|非断言失败/ : /改动了测试文件/)
      assert.match((await submit(h, task)).error, /派发|批次/)
    })
  }
})

test('需求确认的每项可观察结果必须有单元承接，快速路线需要明确验收目标', async t => {
  const h = await harness(t)
  await h.begin('/feature 订单查询')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '1.6')
  const unit = fixtureUnit('U1')
  unit.acceptance.pop()
  const incomplete = await submit(h, task, { artifacts: sliceDocuments(task.stage, [unit]) })
  assert.match(incomplete.error ?? '', /无权拒绝查询/)
  const quick = await harness(t)
  await quick.begin('/express 订单查询')
  const plan = await advanceTo(quick, (await quick.run({ action: 'status' })).active, '2.5')
  const implementation = fixtureImplementation(plan)
  implementation.checks[0].acceptance = []
  assert.match((await submit(quick, plan, { implementation })).error ?? '', /验收目标/)
})

test('绿灯失败重启后只重做当前实现，类型检查通过前不启动下一行为', async t => {
  const phases = []
  const outcomes = [1, 1, 0, 1, 0, 0, 1, 0, 0]
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    async startActivation(args) {
      if (args.label.startsWith('编码')) {
        const { cycle } = JSON.parse(args.prompt[0].text.split('\n').at(-1))
        phases.push(cycle.phase + cycle.check.id)
        appendFileSync(join(args.cwd, cycle.phase === 'red' ? cycle.check.testPath : 'query.js'), phases.at(-1))
      }
      return fixtureAgent(args)
    } }, async ({ calls }) => {
    const { workdir, command } = JSON.parse(calls[0].arguments)
    const exitCode = outcomes.shift() ?? 0
    return { results: [{ result: { value: { kind: 'foreground', cwd: workdir, exitCode,
      stderr: { text: exitCode ? 'AssertionError: 订单断言失败' + command.at(-1) : '' } } } }] }
  })
  await h.begin('/feature 使用 TDD 做订单查询')
  let task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  h.answers.push('确认并继续')
  task = await submit(h, task, { implementation: behaviorPlan(task) })
  h.answers.push('恢复逐次确认')
  task = await h.run({ action: 'set_repair_mode', revision: task.revision, automatic: false })
  task = await h.run(task.stageCalls.dispatch_units)
  assert.match(h.questions.at(-1).detail, /验证未通过/)
  assert.deepEqual(phases, ['redcase0', 'greencase0'])
  h.restart()
  h.answers.push('重试')
  task = await h.run(task.stageCalls.integrate_units)
  assert.deepEqual(phases, ['redcase0', 'greencase0', 'greencase0'])
  h.restart()
  h.answers.push('重试')
  task = await h.run(task.stageCalls.integrate_units)
  assert.equal(task.error, undefined)
  assert.deepEqual(phases, ['redcase0', 'greencase0', 'greencase0', 'greencase0', 'redcase1', 'greencase1'])
  assert.equal((await submit(h, task)).stage.id, '2.7')
})

test('滚动调度遇到在途读取、写入冲突或未知范围时保留原批次', async () => {
  const { rollingSuccessor } = await import('../engine/unit-execution.js')
  const item = { id: 'U1', summary: '已实现', outcome: 'completed', scope: { paths: ['a'], reads: [] } }
  const other = { id: 'U2', outcome: 'interrupted', tree: {}, scope: { paths: ['b'], reads: [] } }
  const task = { unitWave: { mode: 'parallel', units: ['U1', 'U2'], items: [item, other] },
    units: [{ id: 'U1', dependsOn: [] }, { id: 'U2', dependsOn: [] }, { id: 'U3', dependsOn: ['U1'] }],
    unitScopes: [{ id: 'U3', paths: ['c'], reads: ['a'] }], implementation: { unitPaths: [] } }
  assert.equal(rollingSuccessor(task, item).id, 'U3')
  for (const reads of [['a/sub'], ['c']]) {
    other.scope.reads = reads
    assert.equal(rollingSuccessor(task, item), undefined)
  }
  other.scope.reads = []
  task.unitScopes[0].reads = ['b']
  assert.equal(rollingSuccessor(task, item), undefined)
  task.unitScopes[0].reads = []
  task.unitScopes[0].paths = []
  assert.equal(rollingSuccessor(task, item), undefined)
  task.unitScopes[0].paths = ['c']
  delete other.tree
  assert.equal(rollingSuccessor(task, item), undefined)
})

test('选择 TDD 的工作单元不得将测试放在另一个单元的写入范围内', async t => {
  const h = await harness(t)
  await h.begin('/feature 按 TDD 开发查询')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const implementation = behaviorPlan(task)
  implementation.unitPaths = [{ id: 'U1', paths: ['src'] }]
  assert.match((await submit(h, task, { implementation })).error ?? '', /测试文件.*范围/)
})

function architectureItem(extra = {}) {
  return { title: '集中订单定价', problem: '删除转发后两处重复计算仍存在', change: '在定价模块集中规则',
    benefit: '两处调用只需传订单', risk: '旧调用需兼容', verification: '通过订单查询校验优惠金额',
    impact: 'high', cost: 'medium', evidence: [{ path: '订单 查询.js', line: 1 }], adrs: [], ...extra }
}

test('架构体检从近期提交找出热点和共同变更，限定主对话与查证子代理只读', async t => {
  let h
  h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1, startActivation(args) {
    assert.equal(args.label, '架构体检')
    assert.match(args.prompt[0].text, /订单 查询.js/)
    assert.match(h.guard({ agent: h.agent(args.childId), name: 'write' }), /只能读取/)
    return { result: Promise.resolve({ stopReason: 'completed', structured: { evidence: '对照价格计算的两个调用点' } }) }
  } })
  git(h, 'init', '-q')
  for (let i = 0; i < 3; i++) {
    for (const name of ['订单 查询.js', 'price.js', 'package-lock.json']) await projectFile(h, name, String(i))
    if (!i) await projectFile(h, 'once.js', '1')
    git(h, 'add', '.')
    git(h, 'commit', '-qm', '价格调整' + i)
  }
  const step = await h.send('/architecture')
  assert.match(step.messages.at(-1).content[0].text, /本轮只执行 \/architecture/)
  for (const name of ['write', 'bash', 'subagent', 'apply_patch']) assert.match(h.guard({ name }), /架构体检/)
  assert.match(h.guard({ name: 'td_aidlc', arguments: { action: 'start' } }), /架构体检/)
  for (const name of ['read', 'grep', 'glob', 'readonly_bash']) assert.equal(h.guard({ name }), undefined)
  const result = await h.run({ action: 'architecture' })
  assert.equal(result.evidence, '对照价格计算的两个调用点')
  assert.equal(result.histories[0].commits, 3)
  assert.deepEqual(result.histories[0].hotspots.map(row => row.count), [3, 3])
  assert.deepEqual(result.histories[0].pairs[0].paths.toSorted(), ['price.js', '订单 查询.js'])
  assert.equal(result.histories[0].pairs[0].count, 3)
  assert.deepEqual((await h.run(result.nextCall)).candidates, [])
  assert.equal(git(h, 'status', '--porcelain'), '')
  await assert.rejects(stat(join(h.workspace, 'aidlc')), { code: 'ENOENT' })
  assert.equal(h.questions.length, 0)
  await consult(h, '讨论定价')
  assert.equal(h.guard({ name: 'write' }), undefined)
})

test('架构体检按收益和成本排序，选中后只带入对应证据并沿用原生启动确认', async t => {
  const h = await harness(t, null)
  await projectFile(h, '订单 查询.js', 'price()')
  await h.send('/architecture 定价')
  const preview = await h.run({ action: 'architecture', request: '定价' })
  assert.deepEqual(preview.histories, [])
  assert.match(preview.notice, /主对话/)
  const report = await h.run({ ...preview.nextCall, candidates: [
    architectureItem({ title: '缺少测试依据', gap: '找不到对应入口' }),
    architectureItem({ title: '替换适配器', cost: 'high' }),
    architectureItem({ title: '整理别名', impact: 'low', cost: 'low' }),
    architectureItem(),
  ] })
  assert.deepEqual(report.candidates.map(row => row.title), ['集中订单定价', '替换适配器', '整理别名', '缺少测试依据'])
  assert.deepEqual(report.candidates.map(row => row.route), ['refactor', 'refactor', 'refactor', undefined])
  assert.equal(report.recommendation, 'A1')
  assert.equal(report.candidates[3].startCall, undefined)
  const call = { ...report.candidates[0].startCall, assessment: assessment('refactor') }
  assert.match((await h.run(call, h.agent('other'))).error, /不属于当前对话/)
  assert.match((await h.run({ ...call, candidateId: 'A4' })).error, /证据充分/)
  await h.send('实施 A1')
  h.answers.push('先聊聊', '开始')
  assert.match((await h.run(call)).notice, /尚未启动/)
  assert.equal((await h.run({ action: 'status' })).active, null)
  const task = await h.run({ ...call, route: 'express', request: '错误描述', title: '错误标题' })
  assert.equal(task.route, 'refactor')
  assert.equal(task.title, '集中订单定价')
  assert.match(task.request, /订单 查询.js:1/)
  assert.match(task.request, /优惠金额/)
  assert.doesNotMatch(task.request, /整理别名|错误描述/)
  assert.equal((await h.run({ action: 'next' })).kind, 'triage')
  assert.equal((await triage(h)).stage.id, '1.1')
  assert.equal(h.questions.length, 2)
})

test('架构体检按最新实施范围分流，高收益的低成本局部重构确认后进入重构路线', async t => {
  const h = await harness(t, null)
  await projectFile(h, '订单 查询.js', 'price()')
  await h.send('/architecture 定价')
  const preview = await h.run({ action: 'architecture', request: '定价' })
  const initial = await h.run({ ...preview.nextCall, candidates: [architectureItem({ cost: 'high' })] })
  assert.equal(initial.candidates[0].route, 'refactor')
  await h.send('只提取模块内部的重复计算，保持接口不变，实施 A1')
  const report = await h.run({ ...preview.nextCall, candidates: [
    architectureItem({ cost: 'low', change: '只提取模块内部的重复计算', risk: '保持接口不变' }),
  ] })
  const [item] = (await h.run(report.refreshCall)).candidates
  assert.equal(item.route, 'refactor')
  assert.equal(item.strength, '强烈推荐')
  h.answers.push('开始')
  const task = await h.run({ ...item.startCall, assessment: assessment('refactor'), route: 'feature', cost: 'high' })
  assert.match(h.questions[0].question, /代码重构/)
  assert.equal(task.route, 'refactor')
  assert.match(task.request, /只提取模块内部的重复计算/)
  assert.equal((await h.run({ action: 'next' })).kind, 'triage')
  const plan = await triage(h)
  assert.equal(plan.stage.id, '1.1')
  assert.equal(plan.plan.depth, 'minimal')
  assert.ok(plan.stageCalls.analyze_reverse)
  assert.equal(h.questions.length, 1)
})

test('架构体检校验领域及全局有效 ADR，冲突降级且仅允许显式重议', async t => {
  const h = await harness(t, null)
  const old = 'aidlc/knowledge/adr/0001-old.md'
  const current = 'aidlc/knowledge/adr/0002-current.md'
  const local = 'aidlc/knowledge/domains/ordering/adr/0001-local.md'
  await projectFile(h, '订单 查询.js', 'price()')
  await projectFile(h, mapPath, domainMap('ordering', 'login'))
  await projectFile(h, old, '允许拆分')
  await projectFile(h, current, '替代决定：' + old + '\n禁止拆分')
  await projectFile(h, local, '定价属于订单')
  const preview = await h.run({ action: 'architecture', request: '订单' })
  assert.deepEqual(preview.applicableAdrs, [current, local])
  const rank = adrs => h.run({ ...preview.nextCall, candidates: [architectureItem({ adrs, cost: 'low' })] })
  const conflict = { path: current, conflict: true, reason: '新渠道已出现互斥规则，需重议拆分' }
  const related = { path: local, conflict: false, reason: '仍归属订单' }
  assert.match((await rank([{ ...conflict, path: old }])).error, /仍有效/)
  assert.match((await rank([conflict])).error, /0001-local/)
  assert.match((await rank([{ ...conflict, reason: '' }, related])).error, /重议理由/)
  const report = await rank([conflict, related])
  assert.equal(report.recommendation, undefined)
  assert.equal(report.candidates[0].strength, '值得探索')
  h.answers.push('开始', '重议并开始')
  assert.match((await h.run({ ...report.candidates[0].startCall, assessment: assessment('refactor') })).notice, /尚未启动/)
  assert.match(h.questions[0].detail, /互斥规则/)
  const task = await h.run({ ...report.candidates[0].startCall, assessment: assessment('refactor') })
  assert.equal(task.route, 'refactor')
  assert.match(task.request, /原决定仍有效/)
  assert.equal(await readFile(join(h.workspace, current), 'utf8'), '替代决定：' + old + '\n禁止拆分')
})

test('架构体检拒绝越界、失效和变更的证据，确认期间再次核验', async t => {
  const h = await harness(t, null)
  await projectFile(h, 'src/a.js', 'one\ntwo')
  await projectFile(h, '订单 查询.js', 'price()')
  await symlink(join(h.workspace, 'src'), join(h.workspace, 'alias'))
  const preview = scan => h.run({ action: 'architecture', scan: { reposPath: '.', paths: [scan] } })
  assert.match((await preview('../')).error, /相对路径/)
  assert.match((await preview('alias')).error, /符号链接/)
  const scoped = await preview('src')
  const rank = (path, line = 1) => h.run({ ...scoped.nextCall, candidates: [architectureItem({ evidence: [{ path, line }] })] })
  assert.match((await rank('订单 查询.js')).error, /范围内/)
  assert.match((await rank('src/a.js', 3)).error, /行号/)
  const report = await rank('src/a.js')
  const call = { ...report.candidates[0].startCall, assessment: assessment('refactor') }
  await projectFile(h, 'src/a.js', 'new')
  assert.match((await h.run(call)).error, /证据已变化/)
  assert.equal(h.questions.length, 0)
  await projectFile(h, 'src/a.js', 'one\ntwo')
  h.answers.push(question => {
    appendFileSync(join(h.workspace, 'src/a.js'), 'changed')
    return { id: question.id, selected: ['开始'] }
  })
  assert.match((await h.run(call)).error, /证据已变化/)
  await projectFile(h, 'aidlc/knowledge/adr/0001-new.md', '新增约束')
  assert.match((await h.run(call)).error, /ADR 已变化/)
  assert.match((await rank('src/a.js')).error, /ADR 已变化/)
  assert.equal((await h.run({ action: 'status' })).active, null)
})

test('架构体检在非 Git 工作区可降级，已有任务不推进也不提供启动调用', async t => {
  const h = await harness(t, null)
  await h.begin('/bugfix 修复登录')
  const before = (await h.run({ action: 'status' })).active
  await h.send('/architecture')
  await projectFile(h, '订单 查询.js', 'price()')
  const preview = await h.run({ action: 'architecture' })
  assert.match(preview.histories[0].notice, /源码/)
  const report = await h.run({ ...preview.nextCall, candidates: [architectureItem()] })
  assert.equal(report.occupied, true)
  assert.equal(report.candidates[0].startCall, undefined)
  assert.equal(h.questions.length, 0)
  const after = (await h.run({ action: 'status' })).active
  assert.equal(after.id, before.id)
  assert.equal(after.revision, before.revision)
  assert.equal(after.stage.id, before.stage.id)
  await h.send('/pause')
  const available = await h.run(report.refreshCall)
  assert.equal(available.candidates[0].startCall.candidateId, 'A1')
  assert.equal((await h.run({ action: 'status' })).active, null)
})

test('架构体检按子仓库统计热点，回执过长可分页且只对当前对话可见', async t => {
  const h = await harness(t, null)
  for (const repo of ['backend', 'web']) {
    await mkdir(join(h.workspace, repo))
    git(h, '-C', repo, 'init', '-q')
    for (const version of ['一', '二']) {
      await projectFile(h, repo + '/order.js', version)
      git(h, '-C', repo, 'add', '.')
      git(h, '-C', repo, 'commit', '-qm', version)
    }
  }
  for (let i = 1; i <= 4; i++) await projectFile(h, 'aidlc/knowledge/adr/000' + i + '-scope.md', '约束'.repeat(2000))
  const result = await h.run({ action: 'architecture' })
  assert.equal(result.details.section, 'receipt')
  assert.match((await h.run(result.details, h.agent('another'))).error, /过期/)
  const preview = await h.full(result)
  assert.deepEqual(preview.histories.map(row => row.hotspots[0]), [
    { path: 'backend/order.js', count: 2 }, { path: 'web/order.js', count: 2 },
  ])
  assert.deepEqual(preview.applicableAdrs, preview.projectKnowledge.requiredReads.map(row => row.path))
  const adrs = preview.applicableAdrs.map(path => ({ path, reason: '原规则保持', conflict: false }))
  const report = await h.run({ ...preview.nextCall, candidates: Array.from({ length: 5 }, (_, i) =>
    architectureItem({ title: '订单' + i, problem: '问题'.repeat(400), change: '改进'.repeat(400), adrs,
      evidence: [{ path: 'backend/order.js', line: 1 }] })) })
  assert.equal(report.kind, 'architecture_report')
  assert.equal((await h.full(report)).candidates.length, 5)
})

test('架构体检只读复用与范围和源码吻合的 CodeKB', async t => {
  const h = await harness(t)
  git(h, 'init', '-q')
  await projectFile(h, 'orders/list.js', 'list()')
  git(h, 'add', '.')
  git(h, 'commit', '-qm', '订单列表')
  await h.begin('/feature 增加筛选')
  const task = await triage(h, 'full')
  const scan = { reposPath: '.', paths: ['orders'] }
  const scanned = await submit(h, await h.run({ ...task.stageCalls.check_codekb, scan }))
  const preview = await h.run({ action: 'architecture', scan })
  assert.equal(preview.cache[0].files.length, 9)
  assert.deepEqual(preview.cache[0].files, scanned.artifacts['1.1'].map(file => file.path).filter(path => path.startsWith('aidlc/codekb/')))
  assert.deepEqual(preview.histories, [])
  await projectFile(h, 'orders/list.js', 'newList()')
  assert.deepEqual((await h.run({ action: 'architecture', scan })).cache, [])
  assert.equal((await h.run({ action: 'status' })).active.revision, scanned.revision)
})

const lightweightRelease = {
  applications: [['订单服务', '处理状态筛选', '功能', '订单查询', '保留原有查询方式']],
  configReview: [['订单服务', 'orders.js', '无', '无']],
}
async function prepareChange(h, route, override = {}) {
  await projectFile(h, 'orders.js', '旧实现')
  const decision = await h.begin(route === 'express' ? '/express 整理订单状态筛选实现，保持行为不变' : '/bugfix 订单状态筛选')
  const instructions = decision.messages.at(-1).content[0].text
  assert.doesNotMatch(instructions, /主对话用文件工具/)
  assert.doesNotMatch(instructions, /其余情况禁止主代理直接编码/)
  const intake = await h.run({ action: 'next' })
  assert.equal(intake.lightweight, true)
  await h.run(triageInput(intake.nextCall, 'focused'))
  const step = await h.run({ action: 'next' })
  assert.equal(step.stage, '2.5')
  assert.deepEqual(step.templates, [])
  assert.ok(step.tools.check_codekb)
  assert.equal(step.tools.analyze_reverse, undefined)
  const coding = await h.run({ ...step.nextCall, summary: '仅在有筛选条件时限制结果。', implementation: {
    ...(route === 'express' && { tdd: false, nonBehaviorReason: '仅整理现有筛选实现，查询结果保持不变。' }),
    scope: '复用订单查询入口', paths: ['orders.js'], checks: [{ id: 'filter', target: '只返回匹配的订单', command: 'npm test' }],
    ...override,
  } })
  assert.equal(coding.stage, '2.6', JSON.stringify(coding))
  assert.equal(coding.tools.dispatch_units, undefined)
  const follow = await h.hooks.get('agent/pre-step')({ agent: h.first, messages: [], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }))
  assert.match(follow.messages.at(-1).content[0].text, /主对话用文件工具/)
  return coding
}

for (const route of ['express', 'bugfix']) test('非 TDD 轻量交付主对话实施，缺陷修复启用建议评审 ' + route, async t => {
  const labels = []
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1, startActivation(args) {
    labels.push(args.label)
    assert.match(args.prompt[0].text, /代码评审者/)
    return { result: Promise.resolve({ stopReason: 'completed', structured: { findings: [
      { artifact: 'orders.js', severity: 'blocking', finding: '兼容性待复核', remedy: '核对旧参数' },
    ] } }) }
  } })
  const write = file_path => h.guard({ name: 'write', arguments: { file_path } })
  let coding = await prepareChange(h, route)
  let baseline
  if (route === 'bugfix') {
    assert.match(write('orders.js'), /复现/)
    assert.equal(coding.preferredCall.action, 'run_verification')
    const red = await h.verify(coding, 1)
    baseline = red.verification[0].callId
    const start = red.stageCalls.begin_fix
    assert.match((await h.run({ ...start, reason: '' })).error, /根因/)
    await h.run({ ...start, reason: '过滤条件未传递，空结果集断言失败。' })
    h.restart()
    coding = await h.run({ action: 'next' })
    assert.equal(coding.fixEvidence.runs[0].callId, baseline)
  }
  assert.equal(write('orders.js'), undefined)
  assert.match(write('elsewhere.js'), /登记/)
  assert.match(write('aidlc/intents/other/file.md'), /产物|登记/)
  await projectFile(h, 'orders.js', '按状态筛选')
  const verify = await h.run({ ...coding.nextCall, summary: '传入状态参数，自检未发现其他影响。' })
  assert.equal(verify.stage, '2.7', JSON.stringify(verify))
  assert.ok(write('orders.js'))
  assert.equal(verify.preferredCall.action, 'run_verification')
  assert.equal(verify.testEvidence[0].outcome, 'unverified')
  const skipped = await h.run({ ...verify.nextCall, summary: '没有运行', release: lightweightRelease, test: { outcome: 'passed' } })
  assert.equal(skipped.committed, false)
  const green = await h.verify(verify)
  const callId = green.verification[0].callId
  const end = await h.run({ action: 'next' })
  const call = { ...end.nextCall, summary: '筛选行为已经验证。', release: lightweightRelease }
  const done = await h.run(call)
  assert.equal(done.kind, 'done', JSON.stringify(done))
  assert.equal(done.outcome, 'passed')
  assert.equal((await h.run(call)).replayed, true)
  assert.equal((await h.run({ action: 'status' })).active, null)
  assert.equal(h.questions.length, 0)
  const files = Object.fromEntries(await Promise.all(done.artifacts.map(async file =>
    [file.path.split('/').at(-1), await readFile(join(h.workspace, file.path), 'utf8')])))
  const expected = route === 'express' ? ['requirements.md', 'change-summary.md'] : ['bugfix-report.md']
  assert.deepEqual(labels, route === 'express' ? [] : ['评审 2.6 task'])
  if (route === 'bugfix') {
    assert.match(files['阶段评审记录.md'], /R-1 建议/)
    expected.unshift('阶段评审记录.md')
  }
  assert.deepEqual(Object.keys(files).sort(), [...expected, 'test-results.md', '发布计划.md'].sort())
  assert.ok(files['test-results.md'].includes(callId))
  assert.match(files['test-results.md'], /只返回匹配的订单/)
  assert.match(files['发布计划.md'], /test-results.md/)
  assert.ok(files['发布计划.md'].includes(expected.find(name => name !== '阶段评审记录.md')))
  assert.match(files[expected.at(-1)], /修改 orders.js/)
  if (route === 'express') assert.match(files['requirements.md'], /只返回匹配的订单/)
  else {
    assert.ok(files['bugfix-report.md'].includes(baseline))
    assert.ok(!files['test-results.md'].includes(baseline))
    assert.match(files['bugfix-report.md'], /过滤条件未传递/)
  }
})

test('轻量验证未通过时不能直接交付，自动修复后保留失败记录并重新验证', async t => {
  const h = await harness(t, null)
  const step = await prepareChange(h, 'express')
  await projectFile(h, 'orders.js', '错误实现')
  const verify = await h.run({ ...step.nextCall, summary: '已实现。' })
  const failed = await h.verify(verify, 1)
  const failedId = failed.verification[0].callId
  const reopened = await h.run({ ...failed.stageCalls.report, summary: '筛选失败。', test: {
    failure: { category: 'code', diagnosis: '过滤条件反向', fix: '修正比较方向', impact: '仅查询', callId: failedId } } })
  assert.equal(reopened.stage, '2.6', JSON.stringify(reopened))
  await projectFile(h, 'orders.js', '正确实现')
  const retry = await h.run({ ...reopened.nextCall, summary: '已修复。' })
  const checked = await h.verify(retry)
  const done = await h.run({ ...checked.stageCalls.report, summary: '复测通过。', release: lightweightRelease })
  assert.equal(done.kind, 'done', JSON.stringify(done))
  const path = done.artifacts.find(item => item.path.endsWith('/test-results.md')).path
  assert.ok((await readFile(join(h.workspace, path), 'utf8')).includes(failedId))
  assert.equal(h.questions.length, 0)
})

test('轻量人工补验项须明确风险，独立发布计划不能声称已接受或已通过', async t => {
  const h = await harness(t, null)
  const step = await prepareChange(h, 'express', { checks: [{ id: 'manual', target: '现场联调' }] })
  const verify = await h.run({ ...step.nextCall, summary: '现场环境不可用。' })
  const call = { ...verify.nextCall, summary: '现场未验证。', release: lightweightRelease }
  assert.equal((await h.run(call)).kind, 'correct')
  h.answers.push('接受未验证风险并继续')
  const done = await h.run({ ...call, test: { followUp: '发布前用预发订单核对状态' } })
  assert.equal(done.kind, 'done', JSON.stringify(done))
  assert.equal(done.outcome, 'unverified')
  for (const item of done.artifacts.filter(item => /发布计划|test-results/.test(item.path))) {
    const content = await readFile(join(h.workspace, item.path), 'utf8')
    assert.match(content, /未验证/)
    assert.match(content, /发布前用预发订单核对状态/)
    assert.doesNotMatch(content, /已接受的未验证/)
  }
  assert.equal(h.questions.length, 1)
})

test('快速路线即使填写风险也关闭评审，源码变化仍使交付失效', async t => {
  const labels = []
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1, startActivation(args) {
    labels.push(args.label)
    return fixtureAgent(args)
  } })
  const coding = await prepareChange(h, 'express', { risk: '检查订单访问权限' })
  await projectFile(h, 'orders.js', '增加权限判断')
  const verify = await h.run({ ...coding.nextCall, summary: '限制订单访问。' })
  const checked = await h.verify(verify)
  await projectFile(h, 'orders.js', '审批外变动')
  const blocked = await h.run({ ...checked.stageCalls.report, summary: '核对权限', release: lightweightRelease })
  assert.equal(blocked.committed, false)
  assert.match(JSON.stringify(blocked.issues), /源码已变化/)
  assert.deepEqual(labels, [])
  assert.equal(h.questions.length, 0)
})

test('轻量自然语言请求即使完整复述真人原文仍须确认一次', async t => {
  const h = await harness(t, null)
  const request = '给订单列表新增状态筛选'
  await h.send(request)
  const preview = await h.run({ action: 'next', request })
  const call = triageInput({ ...preview.nextCall, route: 'express', title: '订单筛选' }, 'light', { category: 'enhancement' })
  h.answers.push('开始')
  const task = await h.run(call)
  assert.equal(task.stage.id, '2.5')
  assert.equal(task.decisions[0].source, '对话确认')
  assert.equal(h.questions.length, 1)
  await h.send('/pause')
  await h.send('/aidlc 只评估，' + request)
  assert.equal((await h.run(call)).replayed, true)
  assert.equal((await h.run({ action: 'status' })).active, null)
  assert.equal(h.questions.length, 1)
})

test('轻量修复拒绝过期的基线，修复前后不能混用检查', async t => {
  const h = await harness(t, null)
  const coding = await prepareChange(h, 'bugfix')
  const red = await h.verify(coding, 1)
  await projectFile(h, 'orders.js', '外部修订')
  const refused = await h.run({ ...red.stageCalls.begin_fix, reason: '旧实现缺少过滤' })
  assert.match(refused.error, /复现检查/)
  assert.equal((await h.run({ action: 'next' })).preferredCall.action, 'run_verification')
  assert.match(h.guard({ name: 'write', arguments: { file_path: 'orders.js' } }), /复现/)
})

test('轻量交付必须核对发布配置和独立需求文件，重启后仍能识别篡改', async t => {
  const h = await harness(t, null)
  const coding = await prepareChange(h, 'express')
  const verify = await h.run({ ...coding.nextCall, summary: '核对变更。' })
  const checked = await h.verify(verify)
  const call = { ...checked.stageCalls.report, summary: '已核对验证。' }
  const rejected = await h.run(call)
  assert.match(JSON.stringify(rejected.issues), /applications/)
  const requirement = coding.upstream.flatMap(entry => entry.files).find(file => file.endsWith('requirements.md'))
  await projectFile(h, requirement, '外部改动')
  h.restart()
  const changed = await h.run({ ...call, release: lightweightRelease })
  assert.match(JSON.stringify(changed.issues), /已变更/)
  assert.equal((await h.run({ action: 'status' })).active.stage.id, '2.7')
  await assert.rejects(stat(join(h.workspace, dirname(requirement), '发布计划.md')), { code: 'ENOENT' })
})

test('轻量各阶段的质量检查互不覆盖，交付检查能读取独立发布计划', async t => {
  const h = await harness(t, null)
  for (const [stage, artifact] of [['2.5', 'requirements.md'], ['2.6', 'change-summary.md'], ['2.7', '发布计划.md']]) {
    const id = 'check-' + stage.replace('.', '')
    await projectFile(h, 'aidlc/stages/lightweight/' + stage + '.md', '---\nsensors: [' + id + ']\n---\n')
    await projectFile(h, 'aidlc/sensors/aidlc-' + id + '.md', [
      '---', 'id: ' + id, 'kind: deterministic', 'check: artifact', 'artifact: ' + artifact,
      'fire_on: gate', 'default_severity: blocking', '---', '',
    ].join('\n'))
  }
  const coding = await prepareChange(h, 'express')
  await projectFile(h, 'orders.js', '订单查询')
  const verify = await h.run({ ...coding.nextCall, summary: '完成实现。' })
  const checked = await h.verify(verify)
  const done = await h.run({ ...checked.stageCalls.report, summary: '验证完成。', release: lightweightRelease })
  assert.equal(done.kind, 'done', JSON.stringify(done))
  assert.equal(new Set(done.artifacts.filter(file => file.path.endsWith('阶段质量检查.md')).map(file => file.path)).size, 3)
  assert.equal(h.questions.length, 0)
})

async function expressPlanning(h, request = '订单导出') {
  await h.begin('/express ' + request)
  await triage(h)
  return h.run({ action: 'next' })
}

function expressPlan() {
  const plan = behaviorPlan()
  delete plan.tdd
  for (const check of plan.checks) delete check.unitId
  return plan
}

const exportQuestions = [
  { id: 'Q1', question: '导出全部结果吗？', recommendation: '是，沿用已有筛选条件。' },
  { id: 'Q2', question: '手机号脱敏吗？', recommendation: '是，与列表一致。', domainConflict: '订单词表要求脱敏，示例保留原文。' },
  { id: 'Q3', question: '大批量异步导出吗？', recommendation: '是，避免超时。', dependsOn: ['Q1'], condition: '导出全部结果' },
]
const recordDecisions = async (h, step, ...decisions) => {
  const result = await h.run({ ...step.tools.record_decisions, decisions })
  assert.equal(result.error, undefined)
  return h.run({ action: 'next' })
}

test('快速路线按依赖一次问齐，重启保留原答，改口仅重开相关分支，需求自动归档', async t => {
  const h = await harness(t)
  const start = await expressPlanning(h)
  assert.deepEqual(start.interview.ready, [])
  const ask = (...ids) => h.guard({ name: 'ask_user_question', arguments: { questions: ids.map(id => ({ id })) } })
  let step = await recordDecisions(h, start, ...exportQuestions)
  assert.deepEqual(step.interview.ready, ['Q1', 'Q2'])
  assert.deepEqual(step.interview.blocked, ['Q3'])
  assert.match(ask('Q1'), /一次问齐/)
  assert.match(ask('Q1', 'Q2', 'Q3'), /一次问齐/)
  assert.equal(ask('Q1', 'Q2'), undefined)
  const reply = (call, id, answer) => h.run({ ...call, decisions: [{ id, answer }] })
  assert.match((await reply(start.tools.record_decisions, 'Q1', '全部')).error, /修订/)
  assert.match((await reply(step.tools.record_decisions, 'Q3', '异步')).error, /前置/)
  step = await recordDecisions(h, step, { id: 'Q1', answer: '全部' })
  const plan = expressPlan()
  const submitPlan = () => h.run({ ...step.nextCall, summary: '导出订单', implementation: plan })
  const refused = await submitPlan()
  assert.equal(refused.committed, false)
  assert.match(JSON.stringify(refused.issues), /Q2/)
  assert.match(JSON.stringify(refused.issues), /Q3/)
  h.restart()
  step = await h.run({ action: 'next' })
  assert.equal(step.interview.questions[0].answer, '全部')
  assert.deepEqual(step.interview.ready, ['Q2', 'Q3'])
  step = await recordDecisions(h, step, { id: 'Q2', answer: '保持脱敏' }, { id: 'Q3', answer: '异步' })
  assert.deepEqual(step.interview.ready, [])
  step = await recordDecisions(h, step, { id: 'Q1', answer: '改为当前页' })
  assert.deepEqual(step.interview.confirmed, ['Q1', 'Q2'])
  assert.deepEqual(step.interview.ready, ['Q3'])
  step = await recordDecisions(h, step, { id: 'Q3', obsolete: '当前页不触发大批量导出' })
  const coding = await submitPlan()
  assert.equal(coding.stage, '2.6', JSON.stringify(coding.issues))
  assert.equal(coding.tools.record_decisions, undefined)
  const file = coding.upstream.flatMap(item => item.files).find(path => path.endsWith('requirements.md'))
  const doc = await readFile(join(h.workspace, file), 'utf8')
  assert.match(doc, /改为当前页/)
  assert.match(doc, /保持脱敏/)
  assert.match(doc, /当前页不触发大批量导出/)
  assert.doesNotMatch(doc, /原答：异步/)
  assert.equal(h.questions.length, 0)
})

test('快速路线无歧义时直接提交，未指定 TDD 仍逐项派发，禁止无理由关闭和绕过派发', async t => {
  const h = await harness(t)
  const step = await expressPlanning(h, '增加订单查询')
  const plan = expressPlan()
  const report = implementation => h.run({ ...step.nextCall, summary: '核对查询结果。', implementation })
  const disabled = await report({ ...plan, paths: ['orders.js'], tdd: false })
  assert.equal(disabled.committed, false)
  assert.match(JSON.stringify(disabled.issues), /非行为/)
  const coding = await report(plan)
  assert.equal(coding.stage, '2.6', JSON.stringify(coding.issues))
  assert.equal(coding.implementation.tdd, true)
  assert.equal(coding.preferredCall.action, 'dispatch_units')
  assert.ok(h.guard({ name: 'write', arguments: { file_path: 'orders.js' } }))
  const skipped = await h.run({ action: 'submit', stage: '2.6', revision: coding.revision, summary: '没有执行测试' })
  assert.match(skipped.error, /派发/)
  assert.equal(h.questions.length, 0)
})

test('快速路线仅有明确非行为理由才可豁免，不能覆盖原始 TDD 要求', async t => {
  for (const explicit of [true, false]) {
    const h = await harness(t, null)
    const step = await expressPlanning(h, (explicit ? '使用 TDD ' : '') + '修订订单说明')
    const plan = { scope: '仅补充说明', paths: ['README.md'], tdd: false, nonBehaviorReason: '只修改文档，不改变运行行为',
      checks: [{ id: 'docs', target: '检查链接', command: 'npm test' }] }
    const result = await h.run({ ...step.nextCall, summary: '补充示例', implementation: plan })
    if (explicit) {
      assert.equal(result.committed, false)
      assert.match(JSON.stringify(result.issues), /TDD/)
    } else {
      assert.equal(result.stage, '2.6')
      assert.equal(result.implementation.nonBehaviorReason, plan.nonBehaviorReason)
      assert.equal(result.tools.dispatch_units, undefined)
      assert.equal(h.guard({ name: 'write', arguments: { file_path: 'README.md' } }), undefined)
      const path = result.upstream.flatMap(row => row.files).find(file => file.endsWith('requirements.md'))
      assert.match(await readFile(join(h.workspace, path), 'utf8'), /只修改文档/)
    }
  }
})

test('快速路线拒绝循环、缺建议和跳过领域冲突，补答后按新增术语查证词表', async t => {
  const h = await harness(t)
  await projectFile(h, mapPath, domainMap('ordering', 'refund'))
  await projectFile(h, orderGlossary, '**履约进度**：订单从确认到交付的业务阶段。')
  const start = await expressPlanning(h, '新增导出')
  const update = (...decisions) => h.run({ ...start.tools.record_decisions, decisions })
  assert.match((await update({ ...exportQuestions[0], dependsOn: ['Q3'] }, exportQuestions[2])).error, /循环/)
  assert.match((await update({ ...exportQuestions[0], recommendation: '' })).error, /建议/)
  assert.match((await update({ ...exportQuestions[0], dependsOn: ['Q9'] })).error, /不存在/)
  const step = await recordDecisions(h, start, { ...exportQuestions[1], question: '是否使用业务定义？', domainConflict: '原字段和词表定义不同。' })
  assert.match((await h.run({ ...step.tools.record_decisions, decisions: [{ id: 'Q2', obsolete: '不再询问' }] })).error, /用户裁决/)
  const next = await recordDecisions(h, step, { id: 'Q2', answer: '按履约进度导出' })
  assert.match(JSON.stringify(next.domainEvidence ?? []), /订单从确认到交付/)
})

test('快速路线未答题等待补充，重启不重复提问，依赖变更后不能沿用旧答', async t => {
  const h = await harness(t)
  let step = await recordDecisions(h, await expressPlanning(h), ...exportQuestions)
  step = await recordDecisions(h, step, { id: 'Q1', answer: '全部' }, { id: 'Q2', waiting: true })
  h.restart()
  step = await h.run({ action: 'next' })
  assert.deepEqual(step.interview.waiting, ['Q2'])
  assert.deepEqual(step.interview.ready, ['Q3'])
  assert.equal((await h.run({ ...step.tools.record_decisions, decisions: [
    { id: 'Q1', answer: '当前页' }, { id: 'Q3', answer: '仍然异步' },
  ] })).committed, false)
  step = await recordDecisions(h, step, { id: 'Q2', answer: '保持脱敏' }, { id: 'Q3', answer: '异步' })
  assert.deepEqual(step.interview.confirmed, ['Q1', 'Q2', 'Q3'])
})

test('快速路线按条件关闭不适用的领域分支，改口后恢复多层依赖', async t => {
  const h = await harness(t)
  const [scope, , batch] = exportQuestions
  const storage = { id: 'Q4', question: '结果存放一天吗？', dependsOn: ['Q3'], recommendation: '是，限制保留期限。' }
  let step = await recordDecisions(h, await expressPlanning(h), scope, { ...batch, domainConflict: '批量定义存在差异。' }, storage)
  step = await recordDecisions(h, step, { id: 'Q1', answer: '只要当前页' })
  step = await recordDecisions(h, step, { id: 'Q3', obsolete: '用户选择当前页，批量规则不生效。' })
  assert.deepEqual(step.interview.ready, [])
  assert.deepEqual(step.interview.recheck, ['Q4'])
  step = await recordDecisions(h, step, { id: 'Q4', obsolete: '没有异步结果' })
  assert.deepEqual(step.interview.obsolete, ['Q3', 'Q4'])
  step = await recordDecisions(h, step, { id: 'Q1', answer: '改为全部' })
  assert.deepEqual(step.interview.ready, ['Q3'])
  assert.deepEqual(step.interview.blocked, ['Q4'])
  assert.deepEqual(step.interview.obsolete, [])
  step = await recordDecisions(h, step, { id: 'Q3', answer: '需要异步导出' })
  assert.deepEqual(step.interview.ready, ['Q4'])
})

test('原地升级只确认一次，保留分流和原答，拒绝、过期及重复调用不改变进度', async t => {
  const h = await harness(t)
  const start = await expressPlanning(h)
  const reason = '订单导出需要新增跨系统契约'
  const pending = await recordDecisions(h, start, exportQuestions[0])
  const step = await recordDecisions(h, pending, { id: 'Q1', answer: '导出全部结果' })
  const call = { ...step.tools.upgrade_route, reason }
  assert.match((await h.run({ ...start.tools.upgrade_route, reason })).error, /修订/)
  assert.match((await h.run({ ...call, taskId: '其他任务' })).error, /修订/)
  assert.match((await h.run(step.tools.upgrade_route)).error, /升级原因/)
  assert.equal(h.questions.length, 0)
  h.answers.push('保留快速路线')
  const declined = await h.run(call)
  assert.equal(declined.route, 'express')
  assert.equal(declined.revision, step.revision)
  assert.equal(declined.committed, false)
  h.answers.push('升级')
  const result = await h.full(await h.run(call))
  assert.equal(result.id, step.taskId)
  assert.equal(result.intentDirectory, declined.intentDirectory)
  assert.equal(result.route, 'feature')
  assert.equal(result.stage.id, '1.2')
  assert.equal(h.questions.length, 2)
  assert.ok(h.questions.at(-1).detail.includes(reason))
  assert.match((await h.run(call)).error, /express/)
  assert.equal(h.questions.length, 2)
  h.restart()
  const next = await h.run({ action: 'next' })
  assert.equal(next.stage, '1.2')
  assert.deepEqual(next.triage, step.triage)
  assert.equal(next.expressContext.questions[0].answer, '导出全部结果')
  assert.equal(next.tools.upgrade_route, undefined)
  assert.ok(next.tools.discover_practices)
  const status = await h.full(await h.run({ action: 'status' }))
  assert.equal(status.tasks.length, 1)
  assert.equal(status.active.decisions.at(-1).reason, reason)
  assert.equal(status.active.decisions.at(-1).stageName, '准备变更')
  const requirements = await submit(h, status.active)
  assert.equal(requirements.stage.id, '1.3')
  assert.equal(requirements.expressContext.questions[0].answer, '导出全部结果')
})

for (const stage of ['2.6', '2.7']) test('从 ' + stage + ' 升级保留代码、文档和审计，清除旧授权并进入专项逆向', async t => {
  const h = await harness(t)
  const coding = await prepareChange(h, 'express')
  await projectFile(h, 'orders.js', '保留改动')
  if (stage === '2.7') {
    const verify = await h.run({ ...coding.nextCall, summary: '完成筛选改动' })
    await h.verify(verify)
  }
  const before = (await h.full(await h.run({ action: 'status' }))).active
  const files = Object.values(before.artifacts).flat().map(file => file.path)
  assert.ok(files.some(path => path.endsWith('/requirements.md')))
  const read = path => readFile(join(h.workspace, path), 'utf8')
  const originals = await Promise.all(files.map(read))
  const audit = join('aidlc/intents', before.intentDirectory, 'audit')
  const shard = join(audit, (await readdir(join(h.workspace, audit)))[0])
  const prefix = await read(shard)
  h.answers.push('升级')
  const result = await h.full(await h.run({ ...before.stageCalls.upgrade_route, reason: '跨模块契约需要专项分析' }))
  assert.equal(result.stage.id, '1.1')
  assert.equal(result.stage.name, '专项逆向分析')
  assert.equal(result.id, before.id)
  assert.equal(result.intentDirectory, before.intentDirectory)
  assert.equal(h.questions.length, 1)
  assert.equal(await read('orders.js'), '保留改动')
  assert.deepEqual(await Promise.all(files.map(read)), originals)
  assert.ok((await read(shard)).startsWith(prefix))
  assert.match((await read(shard)).slice(prefix.length), /路线升级[\s\S]*跨模块契约需要专项分析/)
  h.restart()
  const next = await h.run({ action: 'next' })
  assert.deepEqual(next.expressContext.files, files)
  assert.deepEqual(next.upstream, [])
  assert.ok(!next.implementation)
  assert.ok(!next.testEvidence)
  assert.ok(h.guard({ name: 'write', arguments: { file_path: 'orders.js' } }))
  assert.ok(next.tools.analyze_reverse)
})

test('未分流和缺陷任务不能升级', async t => {
  const h = await harness(t)
  await h.begin('/bugfix 修复订单')
  const call = { action: 'upgrade_route', reason: '需要扩大范围' }
  for (const task of [(await h.run({ action: 'status' })).active, await triage(h)]) {
    assert.equal(task.stageCalls.upgrade_route, undefined)
    assert.match((await h.run({ ...call, taskId: task.id, revision: task.revision })).error, /express/)
  }
  assert.equal(h.questions.length, 0)
})

test('完整盘点升级取消时不提交，确认后进入完整逆向', async t => {
  const h = await harness(t)
  await h.begin('/express 核对订单导出')
  const intake = await h.run({ action: 'next' })
  const reason = '接手陌生系统，需要完整盘点'
  const premature = await h.run({ action: 'upgrade_route', taskId: intake.taskId, revision: intake.revision, reason })
  assert.match(premature.error, /已分流/)
  assert.equal(h.questions.length, 0)
  const task = await triage(h, 'full')
  const call = { ...task.stageCalls.upgrade_route, reason }
  const cancelled = await h.run(call)
  assert.equal(cancelled.committed, false)
  assert.equal(cancelled.revision, task.revision)
  assert.equal(cancelled.route, 'express')
  h.answers.push('升级')
  const result = await h.full(await h.run(call))
  assert.equal(result.stage.id, '1.1')
  assert.equal(result.stage.name, '逆向理解存量系统')
  assert.deepEqual(result.stage.files, routes.feature[0].files)
  assert.equal(result.triage.mode, 'full')
})

const mixedRequest = '修复筛选异常，新增依赖筛选的导出功能，调整样式'
const mixedQueue = [
  { title: '修复筛选', request: '修复筛选异常', route: 'bugfix', dependsOn: [] },
  { title: '新增导出', request: '导出当前筛选结果', route: 'feature', dependsOn: [1] },
  { title: '调整样式', request: '调整列表样式', route: 'express', dependsOn: [] },
].map(row => ({ ...row, assessment: assessment(row.route) }))

async function startMixed(h, queue = mixedQueue) {
  await h.send(mixedRequest)
  const preview = await h.run({ action: 'next', request: mixedRequest })
  assert.equal(preview.queueCall.request, mixedRequest)
  h.answers.push('确认队列')
  const first = await h.run({ ...preview.queueCall, queue })
  assert.equal(first.queueId, first.id, JSON.stringify(first))
  assert.equal(first.title, queue[0].title)
  assert.equal(first.request, queue[0].request)
  return first
}

test('混合需求拒绝无效依赖，预览和拒绝确认都不留任务', async t => {
  const h = await harness(t)
  const start = { action: 'start', request: mixedRequest, queue: mixedQueue }
  for (const dependsOn of [[0], [2], [1, 1], ['1'], [3]]) {
    const result = await h.run({ ...start, queue: [mixedQueue[0], { ...mixedQueue[1], dependsOn }] })
    assert.match(result.error, /前置任务/)
  }
  assert.match((await h.run({ ...start, queue: [mixedQueue[0]] })).error, /至少/)
  assert.match((await h.run({ ...start, queue: [mixedQueue[0], mixedQueue[0]] })).error, /标题/)
  assert.equal(h.questions.length, 0)
  h.answers.push('调整拆分')
  assert.equal((await h.run(start)).kind, 'waiting')
  assert.match(h.questions[0].detail, /新增导出.*前置任务 1/)
  await h.send('/aidlc 只评估，' + mixedRequest)
  const preview = await h.run((await h.run({ action: 'next' })).triageCall)
  assert.equal(preview.queueCall, undefined)
  assert.match((await h.run({ ...start, request: preview.request })).error, /只读/)
  assert.deepEqual((await h.run({ action: 'status' })).tasks, [])
})

test('混合需求斜杠命令复用首项，阻塞跳过依赖，暂停后跨会话恢复', async t => {
  const h = await harness(t)
  await h.begin('/bugfix ' + mixedRequest)
  const initial = await h.run({ action: 'next' })
  const call = { ...initial.queueCall, queue: mixedQueue }
  assert.match((await h.run({ ...call, queue: [mixedQueue[2], mixedQueue[0]] })).error, /首项/)
  h.answers.push('确认队列')
  const first = await h.run(call)
  assert.equal(first.id, initial.taskId)
  assert.match((await h.run(call)).error, /分流/)
  const intake = await h.run({ action: 'next' })
  assert.equal(intake.queueCall, undefined)
  const result = await h.run(triageInput(intake.nextCall, 'light', { state: 'needs-info', question: '缺少复现样本' }))
  assert.equal(result.kind, 'queue_next', JSON.stringify(result))
  assert.deepEqual(result.queue.items.map(x => x.status), ['blocked', 'waiting', 'active'])
  assert.equal(h.questions.length, 1)
  h.restart()
  const third = await h.run(result.nextCall)
  assert.equal(third.position, 3)
  assert.equal(third.route, 'express')
  await h.send('/pause')
  const idle = await h.run({ action: 'next' })
  assert.equal(idle.kind, 'start')
  assert.equal(idle.queues[0].status, 'paused')
  assert.match((await h.run({ action: 'resume', taskId: first.id })).error, /主动暂停/)
  h.answers.push('恢复')
  const owner = h.agent('chat-2')
  const resumed = await h.run(idle.queues[0].resumeCall, owner)
  assert.equal(resumed.id, third.taskId)
  assert.equal((await h.run({ action: 'next' })).kind, 'occupied')
  const parked = await h.run({ ...third.blockCall, revision: resumed.revision, reason: '等待样式稿' }, owner)
  assert.equal(parked.kind, 'parked')
  assert.equal(parked.queue.status, 'blocked')
  h.answers.push('恢复')
  assert.equal((await h.run(parked.queue.resumeCall)).id, first.id)
  assert.equal((await h.run({ action: 'next' })).previous.question, '缺少复现样本')
})

async function mixedCoding(h) {
  await projectFile(h, 'orders.js', '用户已有内容')
  await startMixed(h)
  await triage(h)
  const step = await h.run({ action: 'next' })
  return h.run({ ...step.nextCall, summary: '修复筛选。', implementation: {
    scope: '复用订单查询入口', paths: ['orders.js'], checks: [{ id: 'filter', target: '只返回匹配的订单', command: 'npm test' }],
  } })
}

test('混合需求按实施基线判断切换风险，保留未完成改动，拒绝过期阻塞', async t => {
  const h = await harness(t, null)
  const coding = await mixedCoding(h)
  const call = { ...coding.blockCall, reason: '等待环境恢复' }
  assert.equal(coding.stage, '2.6')
  await projectFile(h, 'orders.js', '未完成的修复')
  h.answers.push('留在当前任务')
  assert.equal((await h.run(call)).kind, 'waiting')
  assert.match(h.questions.at(-1).detail, /orders.js/)
  assert.equal((await h.run({ action: 'next' })).taskId, coding.taskId)
  h.answers.push('切换')
  assert.equal((await h.run(call)).kind, 'queue_next')
  assert.match((await h.run(call)).error, /最新修订/)
  assert.equal(await readFile(join(h.workspace, 'orders.js'), 'utf8'), '未完成的修复')
  assert.equal(h.questions.length, 3)
})

test('混合需求已有源码未变化自动切换，无法核验基线时必须先询问', async t => {
  for (const broken of [false, true]) {
    const h = await harness(t, null)
    const coding = await mixedCoding(h)
    if (broken) {
      const task = (await h.run({ action: 'status' })).active
      const file = task.artifacts['2.5'].find(item => item.path.endsWith('source-baseline.json'))
      await projectFile(h, file.path, '损坏')
      h.answers.push('切换')
    }
    const result = await h.run({ ...coding.blockCall, reason: '等待环境' })
    assert.equal(result.kind, 'queue_next', JSON.stringify(result))
    assert.equal(h.questions.length, broken ? 2 : 1)
    if (broken) assert.match(h.questions.at(-1).detail, /无法核验/)
  }
})

test('混合需求交付自动解锁功能开发，重复报告不再起单', async t => {
  const h = await harness(t)
  const coding = await mixedCoding(h)
  const red = await h.verify(coding, 1)
  await h.run({ ...red.stageCalls.begin_fix, reason: '筛选条件未传递' })
  await projectFile(h, 'orders.js', '按状态筛选')
  const verify = await h.run({ ...(await h.run({ action: 'next' })).nextCall, summary: '已传递筛选条件。' })
  await h.verify(verify)
  const call = { ...(await h.run({ action: 'next' })).nextCall, summary: '筛选行为已经验证。', release: lightweightRelease }
  const result = await h.run(call)
  assert.equal(result.kind, 'queue_next', JSON.stringify(result))
  assert.equal((await h.run(call)).replayed, true)
  h.restart()
  const second = await h.run(result.nextCall)
  assert.equal(second.position, 2)
  assert.equal(second.route, 'feature')
  assert.equal((await triage(h)).stage.id, '1.2')
  assert.equal((await h.run({ action: 'status' })).tasks.length, 2)
  assert.equal(h.questions.length, 1)
})

test('混合需求多前置和间接依赖均等待，切换中断后按原顺序恢复', async t => {
  const h = await harness(t)
  const first = await startMixed(h, [...mixedQueue,
    { title: '新增汇总', assessment: assessment('feature'), route: 'feature', request: '汇总导出记录', dependsOn: [2, 3] }])
  // 模拟阻塞已提交，下一项尚未创建时进程退出。
  const store = createIntentStore(h.profileDir, { warn: assert.fail })
  const state = store.load(h.workspace)
  const root = state.tasks[first.id]
  root.status = 'paused'
  root.blockedReason = '缺少样本'
  root.revision++
  store.commit(state, root)
  h.restart()
  const idle = await h.run({ action: 'next' })
  const queue = idle.queues[0]
  assert.deepEqual(queue.items.map(item => item.status), ['blocked', 'waiting', 'ready', 'waiting'])
  assert.equal(queue.resumeCall.taskId, queue.items[2].taskId)
  assert.match((await h.run({ action: 'resume', taskId: queue.items[3].taskId })).error, /待恢复/)
  h.answers.push('恢复')
  const resumed = await h.run(queue.resumeCall)
  assert.equal(resumed.id, queue.items[2].taskId)
  assert.equal((await h.run({ action: 'status' })).tasks.length, 2)
})

test('混合需求同一队列从完整路线衔接轻量路线，保留内部审批，全部交付才结束', async t => {
  const h = await harness(t)
  const first = await startMixed(h, [{ ...mixedQueue[1], dependsOn: [] }, { ...mixedQueue[2], dependsOn: [1] }])
  let task = await advanceTo(h, first, '2.7')
  task = await h.verify(task)
  h.answers.push('确认并继续')
  task = await submit(h, task, { test: { outcome: 'passed' } })
  assert.equal(task.stage.id, '3.1')
  const switched = await submit(h, task, { artifacts: [] })
  assert.equal(switched.kind, 'queue_next', JSON.stringify(switched))
  assert.equal(h.questions.filter(item => item.question.includes('启动任务队列')).length, 1)
  assert.ok(h.questions.length >= 4)
  const before = h.questions.length
  await triage(h)
  const step = await h.run({ action: 'next' })
  const coding = await h.run({ ...step.nextCall, summary: '仅调整样式', implementation: {
    scope: '列表样式', paths: ['orders.css'], tdd: false, nonBehaviorReason: '仅调整列表样式，无行为变化',
    checks: [{ id: 'style', target: '样式检查', command: 'npm test' }],
  } })
  await projectFile(h, 'orders.css', 'body { color: black }')
  const verify = await h.run({ ...coding.nextCall, summary: '样式已调整' })
  const checked = await h.verify(verify)
  const done = await h.run({ ...checked.stageCalls.report, summary: '检查通过', release: lightweightRelease })
  assert.equal(done.kind, 'done', JSON.stringify(done))
  assert.equal(done.queue.status, 'completed')
  assert.ok(done.queue.items.every(item => item.status === 'completed'))
  assert.equal(h.questions.length, before)
  assert.equal((await h.run({ action: 'next' })).queues, undefined)
})

test('混合需求快速路线升级后仍保留队列关系，审批中不能主动切换', async t => {
  const h = await harness(t)
  const first = await startMixed(h, [mixedQueue[2], mixedQueue[0]])
  await triage(h)
  const step = await h.run({ action: 'next' })
  h.answers.push('升级')
  const updated = await h.run({ ...step.tools.upgrade_route, assessment: assessment('feature'), reason: '需要重新设计跨系统接口' })
  assert.equal(updated.queueId, first.id)
  const requirements = await advanceTo(h, updated, '1.3')
  const pending = await submit(h, requirements)
  assert.ok(pending.pending)
  assert.match((await h.run({ action: 'block_task', taskId: first.id, revision: pending.revision, reason: '等待审批' })).error, /审批/)
  assert.equal((await h.run({ action: 'status' })).queues[0].items[0].route, 'feature')
})

const menuRequest = '1. metis的logo替换成～/Downloads/logo.png 2.历史对话放到AI对话的菜单下面，点击AI对话可以展开看到历史对话列表'

test('自然语言改动必须先查 next，分流前不能直接写入、执行或委派', async t => {
  const h = await harness(t)
  const decision = await h.send(menuRequest)
  assert.equal(decision.messages.at(-1).source.name, 'td-aidlc')
  const write = { name: 'write', arguments: { file_path: 'src/App.tsx' } }
  assert.equal(h.guard({ name: 'grep' }), undefined)
  assert.match(h.guard(write), /next/)
  assert.equal(h.guard({ name: 'td_aidlc', arguments: { action: 'next' } }), undefined)
  assert.match((await h.run({ action: 'start', assessment: assessment('express'), route: 'express', title: '菜单', request: menuRequest })).error, /next/)
  assert.equal(h.questions.length, 0)
  await h.run({ action: 'status' })
  assert.match(h.guard(write), /next/)
  const first = await h.run({ action: 'next' })
  assert.equal(first.triageCall.request, menuRequest)
  assert.match((await h.run({ action: 'start', assessment: assessment('express'), route: 'express', title: '菜单', request: menuRequest })).error, /triageCall/)
  for (const name of ['read', 'grep', 'glob', 'readonly_bash', 'ask_user_question']) assert.equal(h.guard({ name }), undefined)
  for (const name of ['bash', 'edit', 'write', 'apply_patch', 'subagent', 'cua_run_code', 'plugin_manager']) {
    assert.match(h.guard({ name, arguments: { command: 'cp logo.png src/' }, parent: {} }), /分流/)
  }
  assert.equal(h.guard({ name: 'bash', token: Symbol(), arguments: { command: 'git status' } }), undefined)
  assert.equal(h.guard({ name: 'plugin_manager', arguments: { action: 'list_plugins' } }), undefined)
  assert.equal(h.guard({ ...write, agent: h.agent('other') }), undefined)
  await h.send('继续')
  assert.match(h.guard(write), /next/)
  const preview = await h.run(first.triageCall)
  assert.equal(preview.queueCall.request, menuRequest)
  const unrelated = await h.run({ ...preview.queueCall, request: '另一项需求', queue: mixedQueue })
  assert.match(unrelated.error, /triageCall/)
  h.answers.push('调整拆分')
  await h.run({ ...preview.queueCall, queue: mixedQueue })
  assert.match(h.guard(write), /分流/)
  h.answers.push('确认队列')
  const started = await h.run({ ...preview.queueCall, queue: mixedQueue })
  assert.ok(started.queueId)
  assert.match(h.guard(write), /当前阶段/)
  await h.send('/pause')
  assert.equal(h.guard(write), undefined)
})

test('界面改动识别覆盖独立短句，问答、纯分析和未接收消息不触发首调', async t => {
  const h = await harness(t)
  for (const text of ['把品牌图标换成新图', '历史对话放到 AI 对话的菜单下面', '点击 AI 对话展开历史列表',
    '把登录按钮移到右上角', '调整侧边栏样式', '改一下订单页', '隐藏历史记录入口', '将标题改为订单详情', '先看看现有逻辑，然后修复下登录问题', '能否帮我调整菜单吗？']) {
    assert.equal((await h.send(text)).messages.at(-1).source.name, 'td-aidlc', text)
  }
  for (const text of ['只分析怎么实现展开菜单，不要改代码', '如何修复登录问题？', '解释一下这个实现', '这个功能已经实现了吗？', '这个菜单是怎么实现的？',
    '帮我看看这个修复有哪些问题', '先讨论一下重构方案', '查看历史对话', '打开菜单', '点击菜单会发生什么？', '你好']) {
    await consult(h, text)
    assert.equal(h.guard({ name: 'read' }), undefined)
  }
  await h.send(menuRequest, { admit: false })
  await h.send(menuRequest, { source: 'skill-invocation' })
  assert.equal(h.guard({ name: 'write' }), undefined)
})

test('隔离当前版本状态异常并报告原因，不影响其他任务和新提交，不改原件', async t => {
  const h = await harness(t)
  const dir = '261229-历史任务'
  const path = 'aidlc/intents/' + dir + '/aidlc-state.md'
  const data = { id: '11111111-1111-1111-1111-111111111111', intentDirectory: dir, route: 'express', plan: compose('express',assessment('express')),
    index: 6, revision: 20, status: 'completed', history: [], artifacts: {} }
  const text = '# 研发任务状态\n<!-- td-aidlc-state:4\n' + JSON.stringify(data) + '\n-->\n'
  await projectFile(h, path, text)
  await projectFile(h, 'aidlc/intents/261229-截断/aidlc-state.md', '# 研发任务状态\n<!-- td-aidlc-state:4\n{')
  const status = await h.run({ action: 'status' })
  assert.deepEqual(status.tasks, [])
  assert.equal(status.isolatedTasks.length, 2)
  assert.match(JSON.stringify(status.isolatedTasks), /index.*6.*3/)
  assert.ok(h.logs.some(log => /at readTask/.test(log)))
  assert.equal((await h.run({ action: 'next' })).isolatedTasks.length, 2)
  assert.equal(h.guard({ name: 'bash', arguments: { command: 'echo ok' } }), undefined)
  assert.equal(h.guard({ name: 'write', arguments: { file_path: 'src/test.js' } }), undefined)
  assert.match(h.guard({ name: 'edit', arguments: { file_path: path } }), /隔离/)
  await h.begin('/express 修改菜单')
  const task = (await h.run({ action: 'status' })).active
  assert.equal((await triage(h, 'light', task)).stage.id, '2.5')
  assert.equal(await readFile(join(h.workspace, path), 'utf8'), text)
})

test('当前任务状态被截断后保留所属会话门禁，修复后自动恢复', async t => {
  const h = await harness(t)
  await h.begin('/express 菜单')
  const task = (await h.run({ action: 'status' })).active
  const path = join(h.workspace, 'aidlc/intents', task.intentDirectory, 'aidlc-state.md')
  const original = await readFile(path, 'utf8')
  await writeFile(path, original.split('<!-- td-aidlc-state:4')[0] + '<!-- td-aidlc-state:4\n{')
  assert.match(h.guard({ name: 'write' }), /隔离/)
  assert.equal(h.guard({ name: 'write', agent: h.agent('other') }), undefined)
  assert.equal((await h.run({ action: 'next' })).kind, 'error')
  await writeFile(path, original)
  assert.equal((await h.run({ action: 'next' })).taskId, task.id)
  assert.match(h.guard({ name: 'write', arguments: { file_path: 'src/a.js' } }), /当前阶段/)
})

test('重启后损坏的队列成员不会被重复启动，独立会话仍可开始新任务', async t => {
  const h = await harness(t)
  await startMixed(h)
  const step = await h.run({ action: 'next' })
  const switched = await h.run({ ...step.blockCall, reason: '等待复现样本' })
  assert.equal(switched.kind, 'queue_next')
  const member = (await h.run({ action: 'status' })).active
  const path = join(h.workspace, 'aidlc/intents', member.intentDirectory, 'aidlc-state.md')
  const original = await readFile(path, 'utf8')
  await writeFile(path, original.split('<!-- td-aidlc-state:4')[0] + '<!-- td-aidlc-state:4\n{')
  h.restart()
  const other = h.agent('other')
  const status = await h.run({ action: 'status' }, other)
  assert.equal(status.isolatedTasks.length, 2)
  assert.deepEqual(status.tasks, [])
  assert.equal(status.queues, undefined)
  assert.match((await h.run({ action: 'resume', taskId: member.id }, other)).error, /没有对应/)
  h.answers.push('开始')
  const healthy = await h.run({ action: 'start', assessment: assessment('express'), title: '独立任务', request: '调整菜单', route: 'express' }, other)
  assert.equal(healthy.status, 'active')
  assert.equal((await readdir(join(h.workspace, 'aidlc/intents'))).length, 3)
})

test('统一入口由宿主保管原文，重复查询不变，重启后凭编号分流，启动可重放', async t => {
  const h = await harness(t)
  await h.send('/aidlc：订单页导出默认带上筛选条件', { id: 'intent-a' })
  const first = await h.run({ action: 'next' })
  assert.ok(first.triageCall.requestId)
  assert.deepEqual(await h.run({ action: 'next' }), first)
  h.restart()
  const preview = await h.run({ action: 'next', requestId: first.triageCall.requestId })
  assert.equal(preview.request, '订单页导出默认带上筛选条件')
  assert.deepEqual(preview.routes.map(item => item.route), Object.keys(routes))
  assert.equal(preview.routes.find(item => item.route === 'feature').stageCount, routes.feature.length)
  assert.equal(preview.routes.find(item => item.route === 'bugfix').gates.length, 0)
  const suggested = await h.run(triageInput({ ...preview.proposeCall, request: preview.request, title: '保留筛选条件', route: 'express' }, 'light', { category: 'enhancement' }))
  assert.equal(suggested.kind, 'proposal')
  assert.equal((await h.run({ action: 'status' })).active, null)
  assert.match((await h.run({ ...suggested.nextCall, request: '调包' })).error, /原文/)
  const task = await h.run(suggested.nextCall)
  assert.equal(task.stage.id, '2.5', JSON.stringify(task))
  assert.equal((await h.run(suggested.nextCall)).id, task.id)
  assert.equal(h.questions.length, 0)
  assert.equal((await h.run({ action: 'status' })).tasks.length, 1)
})

test('无路线时先澄清，原答关联同一需求，过期提案拒绝启动', async t => {
  const h = await harness(t)
  await h.send('/aidlc')
  assert.equal((await h.run({ action: 'next' })).reason, 'description')
  await h.send('订单导出')
  const first = await h.run((await h.run({ action: 'next' })).triageCall)
  const waiting = await h.run({ ...first.clarifyCall, question: '导出哪些订单？' })
  assert.equal(waiting.kind, 'waiting')
  assert.equal((await h.run({ action: 'next' })).question, '导出哪些订单？')
  h.restart()
  await h.send('仅当前筛选结果')
  const revised = await h.run((await h.run({ action: 'next' })).triageCall)
  assert.match(revised.request, /订单导出.*仅当前筛选结果/s)
  assert.equal(revised.answers.at(-1).question, waiting.question)
  assert.match((await h.run(first.proposeCall)).error, /过期/)
  await h.send('/aidlc 新增退货入口')
  assert.match((await h.run(revised.proposeCall)).error, /过期/)
  assert.equal((await h.run({ action: 'status' })).active, null)
})

test('已有任务识别新工作，保留原任务，暂停后再分流独立请求', async t => {
  const h = await harness(t)
  await h.begin('/feature 订单导出')
  const old = (await h.run({ action: 'status' })).active
  await h.send('顺便把登录白屏的问题处理一下')
  const routing = await h.run({ action: 'next' })
  assert.equal(routing.kind, 'routing')
  assert.match((await h.run(old.stageCalls.triage)).error, /分流|归属/)
  h.answers.push('独立任务')
  const result = await h.run({ ...routing.nextCall, relation: 'separate' })
  assert.equal(result.kind, 'deferred')
  assert.equal((await h.run({ action: 'status' })).active.revision, old.revision)
  h.restart()
  await h.send('/pause')
  const next = await h.run({ action: 'next' })
  assert.match(next.triageCall.request, /登录白屏/)
  assert.equal((await h.run({ action: 'status' })).tasks[0].status, 'paused')
})

test('候选缺陷和未知输入写入兜底不能免确认，用户只问问题时不强制首调', async t => {
  const h = await harness(t)
  const write = { name: 'write', arguments: { file_path: 'src/App.tsx' } }
  for (const text of ['上次修复涉及哪些文件？', '这个优化有什么风险？', '只分析登录异常，不改代码']) {
    await consult(h, text)
    assert.equal(h.guard({ name: 'grep' }), undefined)
  }
  await h.send('订单那里弄一下')
  assert.match(h.guard(write), /next/)
  await h.send('登录之后一直白屏')
  const first = await h.run({ action: 'next' })
  const preview = await h.run(first.triageCall)
  assert.equal(preview.intent, 'candidate')
  const start = triageInput({ ...preview.nextCall, title: '登录白屏', route: 'bugfix' }, 'light', { category: 'bug' })
  start.assessment.authorization = ''
  const result = await h.run(start)
  assert.equal(result.active, null)
  assert.equal(h.questions.length, 1)
})

test('统一入口按语义区分改动、症状和咨询，保留显式命令和普通聊天边界', async t => {
  const h = await harness(t)
  for (const text of ['订单列表支持按手机号筛选', '导出时默认带上筛选条件', '把这个空指针处理掉',
    '看看为什么登录失败并修复', '点击保存没反应，帮忙处理一下', '能不能帮我修复登录超时？', '/aidlc: 修复登录超时', '/aidlc\n调整菜单']) {
    await h.send(text)
    assert.equal((await h.run({ action: 'next' })).intent, 'candidate', text)
  }
  for (const text of ['登录后偶发 500，刷新才能进去', '以前可以导出，现在不行了', '点击保存没反应']) {
    await h.send(text)
    assert.equal((await h.run({ action: 'next' })).intent, 'candidate', text)
  }
  for (const text of ['上次修复涉及哪些文件？', '这个优化有什么风险？', '怎么实现订单导出？', '帮我排查登录失败，先不要修改',
    'AWS 是怎么更好识别到研发需求或者 bug 修复需求，走 aidlc 的？', '只讨论怎么修复登录', '/triage 修复登录']) {
    await consult(h, text)
    assert.equal((await h.run({ action: 'status' })).intake, undefined, text)
  }
  assert.equal(h.questions.length, 0)
})

test('组合提案重启后保留，拒绝循环依赖、旧提案和重复启动', async t => {
  const h = await harness(t)
  await h.send('/aidlc ' + mixedRequest)
  const first = await h.run((await h.run({ action: 'next' })).triageCall)
  const compose = { ...first.composeCall, reason: '修复和新增功能可独立交付', queue: mixedQueue }
  const invalid = await h.run({ ...compose, queue: [mixedQueue[0], { ...mixedQueue[1], dependsOn: [2] }] })
  assert.match(invalid.error, /前置任务/)
  const proposal = await h.run(compose)
  assert.equal(proposal.kind, 'proposal')
  assert.deepEqual(await h.run(compose), proposal)
  h.restart()
  assert.deepEqual(await h.run({ action: 'next' }), proposal)
  const revised = await h.run({ ...compose, queue: mixedQueue.slice(0, 2) })
  assert.match((await h.run(proposal.nextCall)).error, /过期/)
  assert.equal(h.questions.length, 0)
  h.answers.push('确认队列')
  const started = await h.run(revised.nextCall)
  assert.ok(started.queueId, JSON.stringify(started))
  assert.equal((await h.run(revised.nextCall)).id, started.id)
  assert.equal(h.questions.length, 1)
})

test('已有任务补充、调整计划和咨询分别处理，重启不丢失本阶段的调整原话', async t => {
  const h = await harness(t)
  await h.begin('/feature 订单导出')
  const task = (await h.run({ action: 'status' })).active
  for (const [text, relation] of [['增加导出时间字段', 'current'], ['改成异步下载', 'reshape']]) {
    await h.send(text)
    const step = await h.run({ action: 'next' })
    const related = await h.run({ ...step.nextCall, relation })
    assert.equal(related.relation, relation)
    h.restart()
    assert.equal((await h.run(related.nextCall)).feedback.at(-1).request, text)
    assert.equal((await h.run({ action: 'status' })).active.revision, task.revision)
  }
  await h.send('调整导出计划')
  const step = await h.run({ action: 'next' })
  assert.equal((await h.run({ ...step.nextCall, relation: 'consultation' })).kind, 'answered')
  assert.equal((await h.run({ action: 'status' })).active.revision, task.revision)
})

test('用户在启动确认期间改口时，不落旧任务，不覆盖新请求', async t => {
  const h = await harness(t)
  await h.send('登录白屏')
  const preview = await h.run((await h.run({ action: 'next' })).triageCall)
  const proposal = await h.run(triageInput({ ...preview.proposeCall, title: '登录白屏', route: 'bugfix' }, 'light', { category: 'bug' }))
  h.answers.push(question => {
    return { id: question.id, selected: ['开始'] }
  })
  const starting = h.run(proposal.nextCall)
  await h.send('/aidlc 订单导出')
  assert.match((await starting).error, /过期/)
  assert.equal((await h.run({ action: 'status' })).tasks.length, 0)
  assert.equal((await h.run({ action: 'next' })).triageCall.request, '订单导出')
})

test('无入口原文时降级为待确认请求，已拒绝、取消、跨会话的旧请求无法复用', async t => {
  const h = await harness(t)
  const preview = await h.run({ action: 'next', request: '修复登录白屏' })
  assert.equal(preview.intent, 'candidate')
  const proposal = await h.run(triageInput({ ...preview.proposeCall, title: '登录白屏', route: 'bugfix' }, 'light', { category: 'bug' }))
  assert.match((await h.run(proposal.nextCall, h.agent('other'))).error, /过期/)
  h.answers.push('先聊聊')
  assert.equal((await h.run(proposal.nextCall)).active, null)
  assert.match((await h.run(proposal.nextCall)).error, /过期/)
  await h.send('/aidlc 新增导出按钮')
  const first = await h.run({ action: 'next' })
  await h.send('取消本次需求')
  assert.match((await h.run(first.triageCall)).error, /过期/)
  assert.equal(h.questions.length, 1)
})

test('只读请求、显式入口重放和活动任务期间的独立命令均不自动执行', async t => {
  const h = await harness(t)
  await h.send('/aidlc 只评估登录白屏问题，不要改代码')
  const preview = await h.run((await h.run({ action: 'next' })).triageCall)
  assert.equal(preview.nextCall, undefined)
  assert.equal(preview.proposeCall, undefined)
  assert.match((await h.run({ action: 'start', requestId: preview.requestId })).error, /只读/)
  await h.run({ ...preview.closeCall, reason: '只读查证结束' })
  await h.send('/aidlc 修复登录白屏', { id: 'repeat' })
  const first = await h.run({ action: 'next' })
  await h.send('/aidlc 修复登录白屏', { id: 'repeat' })
  assert.deepEqual(await h.run({ action: 'next' }), first)
  await h.run({ ...(await h.run(first.triageCall)).closeCall, reason: '关闭预览' })
  await h.begin('/feature 订单导出')
  await h.send('/bugfix 另一项缺陷')
  assert.equal((await h.run({ action: 'next' })).kind, 'routing')
  assert.equal((await h.run({ action: 'status' })).tasks.length, 1)
})

test('入口钩子缺失时从对话取回原文，补充约束后旧编号失效，降级不免确认', async t => {
  const h = await harness(t)
  const message = { id: 'missing', source: { kind: 'user' }, content: [{ type: 'text', text: '/aidlc 修复空指针' }] }
  h.first.session.surface = { nodes: [1, 2] }
  h.first.session.eventAt = seq => seq === 1 ? { type: 'user/message', data: message } : { type: 'assistant/message' }
  const write = { name: 'edit', arguments: { file_path: 'src/user.ts' } }
  assert.match(h.guard(write), /next/)
  const first = await h.run({ action: 'next' })
  assert.equal(first.intent, 'candidate')
  assert.equal(first.triageCall.request, '修复空指针')
  await h.send('补充：不能改变已有接口')
  assert.match((await h.run(first.triageCall)).error, /过期/)
  const extra = await h.run((await h.run({ action: 'next' })).triageCall)
  assert.match(extra.request, /修复空指针.*不能改变已有接口/s)
  const plan = await h.run(triageInput({ ...extra.proposeCall, route: 'bugfix', title: '空指针' }, 'light', { category: 'bug' }))
  h.answers.push('开始')
  assert.equal((await h.run(plan.nextCall)).stage.id, '2.5')
  assert.equal(h.questions.length, 1)
})

test('工作区与会话隔离，损坏的入口记录保留堆栈，回退到需确认的分流', async t => {
  const h = await harness(t)
  await h.send('/aidlc 修复登录')
  const call = (await h.run({ action: 'next' })).triageCall
  const folder = join(h.profileDir, 'td-aidlc')
  const path = join(folder, (await readdir(folder)).find(file => file.startsWith('request-')))
  assert.equal((await stat(path)).mode & 0o777, 0o600)
  await writeFile(path, '{')
  h.restart()
  assert.match((await h.run(call)).error, /过期/)
  assert.ok(h.logs.some(log => /SyntaxError.*\n.*at /s.test(log)))
  const fresh = await h.run({ action: 'next', request: '修复登录' })
  assert.equal(fresh.intent, 'candidate')
  assert.notEqual(fresh.requestId, call.requestId)
  assert.equal((await h.run({ action: 'status' }, h.agent('别的会话'))).intake, undefined)
})

test('活动任务内模型发现未命中词表的新目标，必须绑定本轮真人原文', async t => {
  const h = await harness(t)
  await h.begin('/feature 订单导出')
  const request = '另外账单那块也弄一弄'
  await h.send(request)
  const wrong = await h.run({ action: 'next', request: '模型临时编造的目标' })
  assert.equal(wrong.nextCall, undefined)
  const step = await h.run({ action: 'next', request })
  assert.equal(step.kind, 'routing')
  assert.match(step.current.title, /订单导出/)
  h.answers.push('独立任务')
  assert.equal((await h.run({ ...step.nextCall, relation: 'unsure' })).kind, 'deferred')
  assert.equal((await h.run({ action: 'status' })).deferred[0].summary, request)
})

test('只排查与修复分开处理，分类和推荐冲突时保留补问入口', async t => {
  const h = await harness(t)
  for (const text of ['排查登录失败，先别修复登录', '解释上次的修复，涉及哪些文件？', '帮我看看这个优化，风险是什么？']) {
    await consult(h, text)
  }
  await h.send('/aidlc 修复登录超时')
  const preview = await h.run((await h.run({ action: 'next' })).triageCall)
  const invalid = triageInput({ ...preview.proposeCall, title: '登录超时', route: 'express' }, 'light', { category: 'bug' })
  assert.match((await h.run(invalid)).error, /类别与路线/)
  assert.equal((await h.run({ ...preview.clarifyCall, question: '原来的超时约定是什么？' })).kind, 'waiting')
  assert.equal((await h.run({ action: 'status' })).active, null)
})

test('纯重构从入口到交付必须先建立通过的行为基线，重启后仍禁止修改断言', async t => {
  const runs = []
  const h = await harness(t, {
    getProvider: () => true, resolveMaxDepth: () => 1,
    async startActivation(args) {
      if (args.label.startsWith('编码')) {
        await projectFile(h, 'orders.js', 'const value = () => 1; module.exports = () => value()')
      }
      return fixtureAgent(args)
    },
  }, async ({ calls }) => {
    const { workdir: cwd, command } = JSON.parse(calls[0].arguments)
    assert.equal(command, 'node orders.test.js')
    const result = spawnSync(process.execPath, ['orders.test.js'], {
      cwd, env: { ...process.env, ORDER_READY: runs.length ? '1' : '0' },
    })
    if (result.error) throw result.error
    runs.push(result.status)
    return { results: [{ result: { isError: false, value: { kind: 'foreground', cwd, exitCode: result.status } } }] }
  })
  const assertions = "const assert = require('node:assert/strict'); assert.equal(process.env.ORDER_READY, '1'); assert.equal(require('./orders')(), 1)"
  await projectFile(h, 'orders.test.js', assertions)
  await projectFile(h, 'orders.js', 'module.exports = () => 1')
  await h.send('/refactor 提取订单查询职责，保持原行为')
  const p = await h.run((await h.run({ action: 'next' })).triageCall)
  const proposal = await h.run(triageInput({ ...p.proposeCall, request: p.request, title: '重构订单查询', route: 'refactor' }, 'full', { category: 'refactor' }))
  assert.equal(proposal.error, undefined)
  let task = await h.full(await h.run(proposal.nextCall))
  for (const id of ['1.1','1.3','2.1']) {
    assert.equal(task.stage?.id, id, task.error)
    task = await h.full(await submit(h, task))
  }
  assert.equal(task.stage?.id, '2.5', task.error)
  const implementation = fixtureImplementation(task)
  implementation.paths = ['orders.js']
  implementation.checks[0].testPath = 'orders.test.js'
  implementation.checks[0].command = 'node orders.test.js'
  task = await h.full(await submit(h, task, { implementation }))
  assert.equal(task.stage?.id, '2.6', task.error)
  assert.ok(task.baselineRequired)
  assert.ok((await h.run({ action: 'dispatch_units', revision: task.revision })).error)
  task = await h.full(await h.verify(task, 1))
  assert.ok(task.baselineRequired, task.error)
  task = await h.full(await h.verify(task))
  assert.equal(task.baselineRequired, false, task.error)
  h.restart()
  assert.ok(h.guard({ name: 'edit', arguments: { file_path: 'orders.test.js' } }))
  task = await h.full(await submit(h, task))
  assert.equal(task.stage?.id, '2.7', task.error)
  assert.match(await readFile(join(h.workspace, 'orders.js'), 'utf8'), /value/)
  assert.ok((await submit(h, task)).error)
  await projectFile(h, 'orders.test.js', 'true')
  assert.match((await h.verify(task)).error, /基线测试发生变化/)
  await projectFile(h, 'orders.test.js', assertions)
  task = await h.full(await h.verify(task))
  task = await h.full(await submit(h, task))
  assert.equal(task.status, 'completed', task.error)
  assert.deepEqual(runs, [1, 0, 0])
  assert.equal(h.questions.length, 0)
})

test('显式快速预设仍落实单项风险，批准时可保存项目预设并恢复计划', async t => {
  const h = await harness(t)
  await h.send('/express 修改订单权限')
  const p = await h.run((await h.run({ action: 'next' })).triageCall)
  const input = triageInput({ ...p.proposeCall, request: p.request, route: 'express', title: '调整权限' }, 'light', { category: 'enhancement' })
  input.assessment.scores.r = .8
  const proposal = await h.run(input)
  assert.equal(proposal.error, undefined)
  assert.equal(proposal.plan.manual, true)
  h.answers.push('批准并保存为预设', { choice: '使用填写的名称', comment: 'project-auth' })
  let task = await h.full(await h.run(proposal.nextCall))
  assert.equal(task.stage?.id, '1.3', task.error)
  assert.ok(task.plan.total < 40 && task.plan.gates['1.3'])
  assert.ok(!(await readFile(join(h.workspace, 'aidlc/scopes/project-auth.md'), 'utf8')).includes('修改订单权限'))
  h.restart()
  const restored = (await h.full(await h.run({ action: 'status' }))).active
  assert.deepEqual(restored.plan, task.plan)
  assert.equal(restored.stageCalls.skip, undefined)
})

test('执行中新增跨系统契约需批准，补做前置阶段并保留代码和修订', async t => {
  const h = await harness(t)
  await h.begin('/express 更新订单')
  const task = await triage(h)
  await projectFile(h, 'orders.js', '已有实现')
  assert.equal(task.stageCalls.recompose, undefined)
  const { nextCall: call } = await h.run({ ...task.stageCalls.signal_change, change: 'dependency', reason: '新增跨系统依赖' })
  h.answers.push('批准')
  const updated = await h.full(await h.run(call))
  assert.equal(updated.stage?.id, '1.3', updated.error)
  assert.deepEqual(updated.plan.stages, ['1.3','1.7','2.5','2.6','2.7'])
  assert.equal(await readFile(join(h.workspace, 'orders.js'), 'utf8'), '已有实现')
  h.restart()
  assert.equal((await h.run({ action: 'next' })).stage, '1.3')
  assert.ok((await h.run(call)).error)
})

test('重启保留变更阻断，拒绝恢复不放行，风险事件不启动五维重评', async t => {
  const h = await harness(t)
  await h.begin('/express 更新订单')
  const task = await triage(h)
  const signal = await h.run({ ...task.stageCalls.signal_change, change: 'risk', reason: '订单额影响结算' })
  assert.equal(signal.kind, 'recovery', signal.error)
  h.restart()
  const step = await h.run({ action: 'next' })
  assert.equal(step.kind, 'recovery')
  assert.equal(step.nextCall.assessment, undefined)
  assert.ok((await h.run({ action: 'submit', revision: step.revision, stage: '2.5' })).error)
  h.answers.push('拒绝')
  const blocked = await h.full(await h.run(step.nextCall))
  assert.ok(blocked.planBlock, blocked.error)
  assert.deepEqual(blocked.plan.stages, ['2.5','2.6','2.7'])
  h.answers.push('批准')
  const resumed = await h.full(await h.run((await h.run({ action: 'next' })).nextCall))
  assert.equal(resumed.stage?.id, '1.3', resumed.error)
  assert.equal(resumed.planBlock, undefined)
})

async function reshape(h, text, change) {
  await h.send(text)
  const routing = await h.run({ action: 'next' })
  assert.equal(routing.kind, 'routing')
  return h.run({ ...routing.nextCall, relation: 'reshape', change })
}

test('仅用户发起重评，单纯评分变化不审批、不重新初筛', async t => {
  const h = await harness(t)
  await h.begin('/express 更新订单')
  const task = await triage(h)
  assert.match((await h.run({ action: 'recompose', taskId: task.id, revision: task.revision,
    reason: '自行重评', assessment: assessment('express') })).error, /用户/)
  await reshape(h, '/aidlc compose')
  const step = await h.run({ action: 'next' })
  assert.equal(step.kind, 'recompose')
  assert.ok(step.decisions.length)
  step.nextCall.assessment.scores.csu = .55
  const unchanged = await h.run(step.nextCall)
  assert.equal(unchanged.stage?.id, '2.5', unchanged.error)
  assert.equal(h.questions.length, 0)
  h.restart()
  assert.deepEqual((await h.run({ action: 'next' })).workflow.stages, ['2.5','2.6','2.7'])
})

test('点名的后续阶段直接调整并给出撤销方法，禁止调整历史和必选阶段', async t => {
  const h = await harness(t)
  await h.begin('/express 更新订单')
  await triage(h)
  const reply = await reshape(h, '/aidlc compose --add 3.1')
  assert.match(reply.notice, /--skip 3.1/)
  assert.ok((await h.run({ action: 'next' })).workflow.stages.includes('3.1'))
  await reshape(h, '跳过 3.1')
  assert.ok(!(await h.run({ action: 'next' })).workflow.stages.includes('3.1'))
  assert.ok((await reshape(h, '跳过 2.6')).error)
  assert.ok((await reshape(h, '增加 1.4')).error)
  assert.equal(h.questions.length, 0)
})

test('缩小范围立即撤销写授权，相同评分也要归档并重新批准编码计划', async t => {
  const h = await harness(t)
  await prepareChange(h, 'express')
  await reshape(h, '范围调整为只更新备注，禁止修改 orders.js', 'narrow')
  const step = await h.run({ action: 'next' })
  assert.equal(step.kind, 'recovery')
  assert.match((await h.fileTool('edit', { file_path: 'orders.js' })).error, /暂停/)
  h.restart()
  h.answers.push('批准')
  const updated = await h.full(await h.run({ ...step.nextCall, excludedPaths: ['orders.js'] }))
  assert.equal(updated.stage?.id, '2.5', updated.error)
  assert.equal(updated.implementation, null)
  assert.equal(updated.plan.gates['2.5'], true)
  const files = updated.decisions.at(-1).archive
  assert.ok(files.length)
  assert.ok(await readFile(join(h.workspace, files[0].path), 'utf8'))
  assert.equal(await readFile(join(h.workspace, 'orders.js'), 'utf8'), '旧实现')
  const next = await h.run({ action: 'next' })
  const attempt = await h.run({ ...next.nextCall, summary: '旧计划', implementation: {
    scope: '旧计划', tdd: false, nonBehaviorReason: '整理代码', paths: ['orders.js'],
    checks: [{ id: 'filter', target: '只返回匹配的订单', command: 'npm test' }] } })
  assert.match(attempt.error ?? JSON.stringify(attempt), /排除/)
})

test('复用项目级预设重新计算风险，跳过需求分析仍可在编码计划登记验收', async t => {
  const h = await harness(t)
  await projectFile(h, 'aidlc/scopes/project-check.md', '# 项目流程\n\n```json\n' +
    JSON.stringify({ route: 'feature', stages: ['1.2','2.5','2.6','2.7'], depth: 'standard' }) + '\n```\n')
  await h.send('/aidlc --scope project-check 调整订单列表')
  const p = await h.run((await h.run({ action: 'next' })).triageCall)
  assert.equal(p.requestedScope, 'project-check')
  const input = triageInput({ ...p.proposeCall, title: '调整列表', route: 'feature' }, 'light', { category: 'enhancement' })
  input.assessment = assessment('express', p.request)
  const proposal = await h.run(input)
  assert.equal(proposal.plan?.name, 'project-check', proposal.error)
  assert.equal(proposal.plan.total, 10)
  h.answers.push('开始')
  let task = await h.full(await h.run(proposal.nextCall))
  assert.equal(task.stage?.id, '1.2', task.error)
  task = await h.full(await submit(h, task))
  assert.equal(task.stage?.id, '2.5', task.error)
  const implementation = fixtureImplementation(task)
  implementation.paths = ['orders.js']
  delete implementation.checks[0].acceptance
  task = await h.full(await submit(h, task, { implementation }))
  assert.equal(task.stage?.id, '2.6', task.error)
  assert.equal(h.questions.length, 1)
})

test('同为三个核心阶段，全面深度要求跨系统影响和异常验证依据', async t => {
  const h = await harness(t)
  h.answers.push('开始')
  const task = await h.run({ action: 'start', route: 'bugfix', title: '校验订单',
    request: '修复订单校验', assessment: { ...assessment('bugfix'), depth: 'comprehensive' } })
  assert.equal(task.plan?.depth, 'comprehensive', task.error)
  await triage(h)
  const step = await h.run({ action: 'next' })
  assert.equal(step.stage, '2.5')
  assert.ok(!step.lightweight)
  const template = step.templates.find(file => file.name === 'code-generation-plan.md')
  assert.match(template.content, /## 跨系统影响/)
  assert.match(template.content, /## 异常分支与验证依据/)
})

test('指定预设拒绝裁剪时保留原矩阵，轻量分流不能跳过逆向', async t => {
  const h = await harness(t)
  await h.send('/feature 修改订单标题')
  const preview = await h.run((await h.run({ action: 'next' })).triageCall)
  const input = triageInput({ ...preview.proposeCall, route: 'feature', title: '订单标题' }, 'light', { category: 'enhancement' })
  input.assessment.applicability = [{ stage: '1.1', applies: false, reason: '已查明入口' }]
  const proposal = await h.run(input)
  assert.deepEqual(proposal.plan.trimmed, ['1.1'])
  h.answers.push('保留原预设')
  const active = await h.run(proposal.nextCall)
  assert.equal(active.stage.id,'1.1')
  assert.equal(active.stageCalls.skip, undefined)
  assert.equal(active.plan.stages.length,15)
})

test('重评只改变后续计划，模型建议先确认，拒绝后保持原样', async t => {
  const h = await harness(t)
  await h.begin('/express 修改订单')
  await triage(h)
  for (const choice of ['拒绝','批准']) {
    await reshape(h, '重新评估剩余计划', 'replan')
    const step = await h.run({ action: 'next' })
    assert.equal(step.kind,'recompose')
    h.answers.push(choice)
    const task = await h.full(await h.run({ ...step.nextCall, assessment: { ...step.nextCall.assessment, add: ['3.1'] } }))
    assert.equal(task.stage?.id, '2.5', task.error)
    assert.equal(task.plan.stages.includes('3.1'), choice === '批准')
    assert.ok(task.stage.lightweight)
  }
  assert.equal(h.questions.length,2)
})

test('折叠后缺少承接内容不得提交，逐项引用写入冻结产物', async t => {
  const h = await harness(t)
  await projectFile(h, 'orders.js', '已有查询')
  await h.send('/express 调整订单备注')
  const preview = await h.run((await h.run({ action: 'next' })).triageCall)
  const input = triageInput({ ...preview.proposeCall, route: 'express', title: '订单备注' }, 'light', { category: 'enhancement' })
  input.assessment.fold = [{ from: '1.3', into: '2.5', obligations: preview.outputs['1.3'], reason: '仅改变备注展示' }]
  const proposal = await h.run(input)
  h.answers.push('开始')
  await h.run(proposal.nextCall)
  const step = await h.run({ action: 'next' })
  const call = { ...step.nextCall, summary: '只整理备注逻辑，空备注展示不变', implementation: {
    tdd: false, nonBehaviorReason: '仅整理备注逻辑', scope: '订单查询', paths: ['orders.js'],
    checks: [{ id: 'remark', target: '空备注展示不变', command: 'npm test' }] } }
  assert.equal(call.fulfillments.length,2)
  const missing = await h.run(call)
  assert.match(JSON.stringify(missing),/承接产出/)
  const done = await h.run({ ...call, fulfillments: call.fulfillments.map((row,index) => ({
    ...row, detail: index ? '空备注展示不变' : '只整理备注逻辑' })) })
  assert.equal(done.stage,'2.6',JSON.stringify(done))
  const active = (await h.full(await h.run({ action: 'status' }))).active
  const file = active.artifacts['2.5'].find(item => item.path.endsWith('承接产出.md'))
  assert.match(await readFile(join(h.workspace,file.path),'utf8'), /空备注展示不变/)
})

test('复用证据重启后变更会阻断实施，移除失效来源后补做', async t => {
  const h = await harness(t)
  await projectFile(h,'api.md','订单字段及兼容性依据')
  await h.send('/express 调整订单备注')
  const preview = await h.run((await h.run({ action: 'next' })).triageCall)
  const input = triageInput({ ...preview.proposeCall, route: 'express', title: '订单备注' }, 'light', { category: 'enhancement' })
  input.assessment.reuse = [{ from: '1.7', obligations: preview.outputs['1.7'], reason: '已提供兼容性约束', scope: '备注', path: 'api.md' }]
  const proposal = await h.run(input)
  h.answers.push('开始')
  await h.run(proposal.nextCall)
  const original = await h.run({ action: 'next' })
  await projectFile(h,'api.md','契约已更新')
  h.restart()
  const step = await h.run({ action: 'next' })
  assert.equal(step.kind,'recovery')
  assert.match(JSON.stringify(await h.run(original.nextCall)),/证据/)
  h.answers.push('批准')
  const active = await h.full(await h.run({ ...step.nextCall, reuse: [] }))
  assert.equal(active.stage?.id, '1.3', active.error)
  assert.ok(active.plan.stages.includes('1.7'))
  assert.equal(active.plan.reuse, undefined)
})

test('重评发现已越过的强制逆向时不改写原计划，单独恢复并保留新评分', async t => {
  const h = await harness(t)
  await h.begin('/express 调整订单')
  await triage(h)
  await reshape(h, '/aidlc compose')
  const step = await h.run({ action: 'next' })
  step.nextCall.assessment.scores.csu = .8
  const gap = await h.run(step.nextCall)
  assert.equal(gap.kind,'recovery')
  assert.deepEqual((await h.run({ action: 'status' })).active.plan.stages,['2.5','2.6','2.7'])
  h.restart()
  h.answers.push('批准')
  const updated = await h.full(await h.run((await h.run({ action: 'next' })).nextCall))
  assert.equal(updated.stage?.id,'1.1',updated.error)
  assert.equal(updated.plan.assessment.scores.csu,.8)
  assert.ok(updated.plan.gates['2.5'])
})

test('分流只补当前请求编号，遗漏动作返回模板，过期编号仍拒绝', async t => {
  const h = await harness(t)
  await h.send('/aidlc 增加订单导出')
  const preview = await h.run((await h.run({ action: 'next' })).triageCall)
  const { requestId, ...call } = triageInput({ ...preview.proposeCall, route: 'express', title: '订单导出' }, 'light', { category: 'enhancement' })
  const missing = await h.run({ ...call, resolution: undefined })
  assert.deepEqual(missing.missingFields, ['resolution'])
  assert.equal(missing.proposeCall.requestId, requestId)
  assert.match((await h.run({ ...call, requestId: 'stale' })).error, /过期/)
  const proposal = await h.run(call)
  assert.equal(proposal.kind, 'proposal')
  assert.equal((await h.run({ action: 'status' })).active, null)
  h.answers.push('开始')
  const started = await h.run({ action: 'start', proposalId: proposal.nextCall.proposalId })
  assert.equal(started.error, undefined)
  assert.ok((await h.run({ action: 'status' })).active)
})

test('真实工作流中预检按字段判断重复，有效改动后重启可重新提交', async t => {
  const h = await harness(t)
  await h.begin('/feature 按 TDD 实现查询')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  const step = await h.run({ action: 'next' })
  const rows = step.nextCall.implementation.checks
  assert.deepEqual(rows.map(c => c.kind), ['behavior', 'behavior', 'typecheck', 'suite'])
  assert.ok(rows.slice(0, 2).every(c => c.acceptance.length === 1 && c.seam === '订单查询接口'))
  const report = patch => {
    const implementation = behaviorPlan(task)
    Object.assign(implementation.checks[0], patch)
    return h.run({ ...step.nextCall, implementation, artifacts: fixtureDocuments(task.stage), summary: '核对查询行为' })
  }
  assert.equal((await report({ seam: '无效入口' })).refusals, 1)
  assert.equal((await report({ testPath: '' })).refusals, 1)
  assert.equal((await report({ testPath: '../other' })).refusals, 1)
  const stopped = await report({ testPath: '../other' })
  assert.equal(stopped.reason, 'refusal_limit')
  assert.equal(stopped.recheckable, true)
  h.restart()
  assert.equal((await h.run({ action: 'next' })).recovery.retry.reportId, step.nextCall.reportId)
  h.answers.push('确认并继续')
  assert.equal((await report({})).stage, '2.6')
})

test('工作单元重试收到断言证据，诊断只能读，修订后重跑再进入绿灯', async t => {
  const phases = []
  let n = 0
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    async startActivation(args) {
      let denied
      const agent = { ...h.agent(args.childId), ctx: { tools: { restrict({ deny }) { denied = deny } } } }
      h.hooks.get('agent/created')({ agent })
      assert.ok(denied.includes('send_message') && denied.includes('extra') && !denied.includes('run_code'))
      if (!args.label.startsWith('编码')) {
        assert.ok(denied.includes('write') && denied.includes('bash'))
        return fixtureAgent(args)
      }
      const { cycle } = JSON.parse(args.prompt[0].text.split('\n').at(-1))
      phases.push(cycle.phase)
      assert.ok(denied.includes('bash'))
      if (cycle.phase === 'diagnose') {
        assert.ok(denied.includes('write'))
        assert.match(h.guard({ agent, name: 'write', arguments: { file_path: join(args.cwd, 'orders.test.js') } }), /诊断/)
        return { result: Promise.resolve({ stopReason: 'completed', structured: { outcome: 'completed', summary: '核对断言',
          revision: { kind: 'signal', redSignal: 'ORDER_MISSING', evidence: '订单查询入口缺少结果，断言标记见测试文件' } } }) }
      }
      if (phases.length === 2) assert.match(cycle.previous.detail, /ORDER_MISSING/)
      assert.equal(denied.includes('write'), false)
      if (cycle.phase === 'red') await writeFile(join(args.cwd, cycle.check.testPath), '测试' + cycle.check.id)
      else await writeFile(join(args.cwd, 'query.js'), cycle.check.id)
      return fixtureAgent(args)
    } }, async ({ calls }) => {
    const { workdir } = JSON.parse(calls[0].arguments)
    const text = ['ORDER_MISSING','ORDER_MISSING','ORDER_MISSING','','','订单断言失败1'][n++] ?? ''
    return { results: [{ result: { value: { kind: 'foreground', cwd: workdir, exitCode: text ? 1 : 0,
      stdout: { text: text && 'AssertionError: ' + text }, stderr: { text: '提示' } } } }] }
  })
  await h.begin('/feature 按 TDD 实现订单查询')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.5')
  h.answers.push('确认并继续')
  const coding = await submit(h, task, { implementation: behaviorPlan(task) })
  const wave = await h.full(await h.run({ action: 'dispatch_units' }))
  assert.deepEqual(phases, ['red', 'red', 'diagnose', 'green', 'red', 'green'])
  assert.equal(wave.unitWave.results[0].outcome, 'completed')
  const revision = wave.decisions.find(d => d.type === '自动修订验证计划')
  h.restart()
  const output = await h.run({ action: 'read_verification_output', callId: revision.revision.callId })
  assert.equal(output.stream, 'stdout')
  assert.match(output.text, /ORDER_MISSING/)
  assert.equal((await h.run({ action: 'dispatch_units' })).nextCall.action, 'integrate_units')
  assert.equal((await h.run({ action: 'discard_unit_wave' })).missingFields[0], 'reason')
  assert.equal((await h.run({ action: 'integrate_units', revision: coding.revision })).errorCode, 'stale_revision')
  assert.equal((await h.run(wave.stageCalls.integrate_units)).unitWave, null)
})

const stageMessage = async (h, command) => (await h.send(command)).messages.at(-1).content[0].text
const requirementsCommand = '/td-aidlc-requirements-analysis'
const codingCommand = '/td-aidlc-code-generation 按原计划整理订单筛选'

test('独立阶段无参只读，有目标也不能伪造命令或跳过计划授权', async t => {
  const h = await harness(t)
  assert.match(await stageMessage(h, requirementsCommand), /1\.3 需求分析/)
  assert.match(h.guard({ name: 'write', arguments: { file_path: 'orders.js' } }), /查看|只读/)
  assert.match(await stageMessage(h, codingCommand), /需要当前主任务有效的已批编码计划/)
  assert.match((await h.run({ action: 'single', request: '伪造', stage: '1.3' })).error, /未识别/)
  assert.equal((await h.run({ action: 'status' })).tasks.length, 0)
})

test('独立阶段从空工作区启动需求分析，提交后不启动后续阶段', async t => {
  const h = await harness(t)
  assert.match(await stageMessage(h, requirementsCommand + ' 分析订单状态'), /single_started/)
  h.restart()
  const next = await h.run({ action: 'next' })
  assert.equal(next.single?.stage, '1.3', JSON.stringify(next).slice(0,500))
  assert.deepEqual(next.workflow.stages, ['1.3'])
  assert.equal(next.skipCall, undefined)
  const task = (await h.run({ action: 'status' })).active
  h.answers.push('确认并继续')
  const result = await submit(h, task)
  assert.equal(result.kind, 'done', JSON.stringify(result).slice(0,500))
  assert.equal(result.resumeCall, undefined)
  assert.equal((await h.run({ action: 'status' })).active, null)
})

for (const changed of [true, false]) test('独立阶段先归档需求，主任务等待恢复并核验' + (changed ? '变化' : '未变') + '的审批', async t => {
  const h = await harness(t)
  await h.begin('/feature 完成订单筛选')
  const requirements = await toRequirements(h, (await h.run({ action: 'status' })).active)
  h.answers.push('确认并继续')
  const original = await submit(h, requirements)
  assert.equal(original.stage.id, '1.4')
  const command = requirementsCommand + ' 重新分析订单筛选'
  assert.match(await stageMessage(h, command), /single_started/)
  const task = (await h.full(await h.run({ action: 'status' }))).active
  const copy = task.single.archive.find(file => file.path.endsWith('/requirements.md'))
  const before = await readFile(join(h.workspace, copy.original), 'utf8')
  assert.equal(await readFile(join(h.workspace, copy.path), 'utf8'), before)
  assert.equal(task.single.mainStage, original.stage.id)
  assert.match((await h.run({ action: 'rewind', stage: '1.1', reason: '回退' })).error, /独立阶段/)
  assert.match(h.guard({ name: 'write', agent: h.agent('chat-2'), arguments: { file_path: 'orders.js' } }), /独立/)
  await h.send('补充说明订单筛选的条件')
  assert.equal((await h.run({ action: 'next' })).single.stage, '1.3')
  const artifacts = fixtureDocuments(task.stage)
  if (changed) artifacts.find(doc => doc.name === 'requirements.md').content += '\n补充说明订单筛选的条件。\n'
  h.answers.push('确认并继续')
  const result = await submit(h, task, { artifacts })
  assert.equal(result.kind, 'done', JSON.stringify(result).slice(0,500))
  assert.equal(result.resumeCall.taskId, original.id)
  assert.equal(await readFile(join(h.workspace, copy.path), 'utf8'), before)
  h.restart()
  assert.equal((await h.run({ action: 'status' })).active, null)
  assert.ok((await stageMessage(h, '继续主任务')).includes(JSON.stringify(result.resumeCall)))
  h.answers.push('恢复')
  const resumed = await h.full(await h.run(result.resumeCall))
  assert.equal(resumed.stage?.id, changed ? '1.3' : original.stage.id, JSON.stringify(resumed).slice(0,500))
  assert.equal(resumed.request, original.request)
  assert.equal(Boolean(resumed.artifacts['1.3']), !changed)
})

test('独立阶段拒绝待审批插入，允许已批计划内编码并在终止后暂停主任务', async t => {
  const h = await harness(t)
  await h.begin('/feature 完成订单筛选')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const review = await submit(h, task)
  assert.ok(review.pending)
  assert.match(await stageMessage(h, requirementsCommand + ' 重新分析'), /待审批/)
  assert.equal((await h.run({ action: 'status' })).active.revision, review.revision)
  const light = await harness(t, null)
  await prepareChange(light, 'express')
  assert.match(await stageMessage(light, codingCommand), /single_started/)
  assert.equal(light.guard({ name: 'write', arguments: { file_path: 'orders.js' } }), undefined)
  assert.match(light.guard({ name: 'write', arguments: { file_path: 'other.js' } }), /登记/)
  assert.match(await stageMessage(light, '/pause'), /"cancelled":true/)
  assert.equal((await light.run({ action: 'status' })).active, null)
})

test('独立阶段只能使用有效计划，编码提交后不自动进入主任务验证', async t => {
  const h = await harness(t, null)
  const coding = await prepareChange(h, 'express')
  const owner = (await h.run({ action: 'status' })).active
  const plan = owner.artifacts['2.5'].find(file => file.path.endsWith('.md'))
  const original = await readFile(join(h.workspace, plan.path), 'utf8')
  await projectFile(h, plan.path, '计划已变化')
  assert.match(await stageMessage(h, codingCommand), /已变更或缺失/)
  await projectFile(h, plan.path, original)
  assert.match(await stageMessage(h, codingCommand), /single_started/)
  const current = await h.run({ action: 'next' })
  assert.equal(current.single.stage, '2.6')
  assert.notEqual(current.nextCall.reportId, coding.nextCall.reportId)
  await projectFile(h, 'orders.js', '按状态筛选')
  const done = await h.run({ ...current.nextCall, summary: '按已批范围整理筛选。' })
  assert.equal(done.kind, 'done', JSON.stringify(done).slice(0, 350))
  assert.equal((await h.run({ action: 'status' })).active, null)
  h.answers.push('恢复')
  const resumed = await h.full(await h.run(done.resumeCall))
  assert.equal(resumed.stage.id, '2.6')
  assert.equal(resumed.id, owner.id)
})

test('独立阶段不能插入正在进行的文件写入', async t => {
  const h = await harness(t, null)
  await prepareChange(h, 'express')
  const call = { name: 'write', arguments: { file_path: 'orders.js' }, token: Symbol(), agent: h.first, signal: new AbortController().signal }
  await h.hooks.get('tools/execute')(call, async () => {
    assert.match(await stageMessage(h, codingCommand), /正在写入/)
    return { isError: false }
  })
  assert.match(await stageMessage(h, codingCommand), /single_started/)
})

test('独立阶段重启后按原编号继续，重放命令不重复归档，终止不沿用已变更的审批', async t => {
  const h = await harness(t)
  await h.begin('/feature 完成订单筛选')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  h.answers.push('确认并继续')
  await submit(h, task)
  const command = requirementsCommand + ' 补充筛选'
  const start = () => h.send(command, { id: 'same-single-request' })
  await start()
  const initial = await h.run({ action: 'next' })
  h.restart()
  assert.equal((await h.run({ action: 'next' })).single.run, initial.single.run)
  assert.match((await start()).messages.at(-1).content[0].text, /已经处理/)
  assert.equal((await h.run({ action: 'next' })).revision, initial.revision)
  const target = initial.single.archive.find(file => file.original.endsWith('/requirements.md'))
  await projectFile(h, target.original, '尚未提交的变更')
  await stageMessage(h, '/pause')
  h.answers.push('恢复')
  const resumed = await h.full(await h.run({ action: 'resume', taskId: initial.taskId }))
  assert.equal(resumed.stage.id, '1.3')
  assert.equal(resumed.artifacts['1.3'], undefined)
})

test('团队知识按条件分两步披露，过期和伪造选择无效，主代理与评审分别取得适用正文', async t => {
  const calls = []
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation(args) { calls.push(args); return fixtureAgent(args) } })
  await h.begin('/feature 修改订单筛选')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const guide = (file, text) => projectFile(h, 'aidlc/knowledge/' + file, text)
  const conditional = text => '---\ndescription: 核查订单规则\nstages: [requirements-analysis]\napplies_when: 涉及订单\n---\n' + text
  await guide('product/订单/筛选.md', conditional('旧版产品细则'))
  await guide('product/忽略.md', conditional('明确排除细则'))
  await guide('product/其他.md', '---\nstages: [code-generation]\n---\n其他阶段细则')
  await guide('shared/通用.md', '跨角色通用细则')
  await guide('developer/实现.md', conditional('开发细则'))
  await guide('product-lead/评审.md', conditional('负责人专用细则'))
  const first = await h.run({ action: 'next' })
  assert.equal(first.kind, 'select_knowledge', JSON.stringify(first))
  assert.equal(first.candidates.length, 3)
  assert.doesNotMatch(JSON.stringify(first), /细则|开发|其他阶段/)
  assert.match(h.guard({ name: 'write', arguments: { file_path: 'x' } }), /团队知识/)
  const decide = step => ({ ...step.nextCall, knowledgeChoices: step.candidates.map(({ id, file }) => ({
    id, decision: file.includes('忽略') ? 'exclude' : file.includes('筛选') ? 'include' : 'uncertain', reason: '核对订单筛选需求和原始范围。',
  })) })
  const stale = decide(first)
  await guide('product/订单/筛选.md', conditional('新版产品细则'))
  assert.match((await h.run(stale)).error, /候选已变化/)
  const current = await h.run({ action: 'next' })
  const call = decide(current)
  assert.match((await h.run({ ...call, knowledgeChoices: [] })).error, /全部候选/)
  assert.match((await h.run({ ...call, knowledgeChoices: [{ id: '../任意路径' }] })).error, /本轮候选/)
  assert.equal((await h.run(call)).kind, 'run_stage')
  const decision = await h.hooks.get('agent/pre-step')({ agent: h.first, messages: [], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }))
  const main = JSON.stringify(decision.messages)
  assert.match(main, /跨角色通用细则/)
  assert.match(main, /新版产品细则/)
  assert.doesNotMatch(main, /旧版产品细则|明确排除细则|负责人专用细则|开发细则|其他阶段细则/)
  const result = await submit(h, task)
  assert.equal(result.error, undefined)
  const reviewer = JSON.stringify(calls.find(item => item.label.startsWith('评审 1.3')).prompt)
  assert.match(reviewer, /负责人专用细则/)
  assert.match(reviewer, /跨角色通用细则/)
  assert.doesNotMatch(reviewer, /新版产品细则|明确排除细则|开发细则/)
})

test('团队知识拒绝越界链接和未知阶段标识', async t => {
  const h = await harness(t)
  await h.begin('/feature 修改订单筛选')
  await toRequirements(h, (await h.run({ action: 'status' })).active)
  const file = await projectFile(h, 'aidlc/knowledge/shared/说明.md', '---\nstages: [unknown]\n---\n无效指南')
  assert.match((await h.run({ action: 'next' })).error, /阶段标识/)
  await rm(file)
  await symlink(await projectFile(h, 'outside.md', '不得读取'), file)
  assert.match((await h.run({ action: 'next' })).error, /普通文件/)
})

test('分流按请求选取编排知识，架构体检不会复用其他操作的选择', async t => {
  const calls = []
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation(args) { calls.push(args); return fixtureAgent(args) } })
  await projectFile(h, 'aidlc/knowledge/composer/订单.md', '---\napplies_when: 涉及订单\n---\n订单编排细则')
  await projectFile(h, 'aidlc/knowledge/architect/服务.md', '服务边界细则')
  await h.send('/aidlc 修改订单筛选')
  const first = await h.run((await h.run({ action: 'next' })).triageCall)
  assert.equal(first.kind, 'select_knowledge')
  assert.equal(first.candidates[0].role, 'composer')
  first.nextCall.knowledgeChoices[0].reason = '暂时无法排除'
  assert.equal((await h.run(first.nextCall)).kind, 'triage')
  const step = await h.hooks.get('agent/pre-step')({ agent: h.first, messages: [], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }))
  assert.match(JSON.stringify(step.messages), /订单编排细则/)
  assert.doesNotMatch(JSON.stringify(step.messages), /服务边界细则/)
  await h.send('/architecture 订单')
  const scan = await h.run({ action: 'architecture', request: '订单' })
  assert.equal(scan.kind, 'select_knowledge')
  assert.notEqual(scan.nextCall.knowledgeId, first.nextCall.knowledgeId)
  scan.nextCall.knowledgeChoices[0].reason = '涉及订单服务'
  assert.equal((await h.run(scan.nextCall)).kind, 'architecture')
  const prompt = JSON.stringify(calls.find(item => item.label === '架构体检').prompt)
  assert.match(prompt, /服务边界细则/)
  assert.doesNotMatch(prompt, /订单编排细则/)
})

test('阶段评审达到元数据轮次后暂停，改稿不重置轮次，真人继续后重新核验', async t => {
  let rounds = 0
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation(args) {
      if (!args.label.startsWith('评审 1.3') || ++rounds > 2) return fixtureAgent(args)
      return { result: Promise.resolve({ stopReason: 'completed', structured: { findings: [
        { artifact: 'requirements.md', severity: 'blocking', finding: '验收遗漏' + rounds, remedy: '补齐' },
      ] } }) }
    } })
  await h.begin('/feature 修改订单筛选')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  await h.confirmFixture(task)
  const step = await h.run({ action: 'next' })
  const call = { ...step.nextCall, artifacts: fixtureDocuments(task.stage), summary: '需求核查' }
  assert.equal((await h.run(call)).kind, 'correct')
  call.artifacts.find(doc => doc.name === 'requirements.md').content += '\n补充验收条件。'
  const stop = await h.run(call)
  assert.equal(stop.reason, 'refusal_limit')
  assert.match(stop.notice, /已达 2 轮/)
  h.restart()
  assert.equal((await h.run(call)).reason, 'refusal_limit')
  assert.equal(rounds, 2)
  await h.send('继续提交')
  assert.equal((await h.run(call)).error, undefined)
  assert.equal(rounds, 3)
})

test('长知识候选按原请求分页，选择前只披露无条件的共享正文', async t => {
  const h = await harness(t)
  await projectFile(h, 'aidlc/knowledge/shared/约定.md', '默认团队约定')
  await projectFile(h, 'aidlc/knowledge/product/规则.md',
    '---\ndescription: ' + '核对审批条件'.repeat(1500) + '\napplies_when: 涉及订单\n---\n待判断的正文')
  await h.send('/aidlc 修改订单')
  const { triageCall } = await h.run({ action: 'next' })
  let page = await h.run(triageCall)
  const parts = []
  for (;;) {
    assert.equal(page.kind, 'continue')
    parts.push(page.text)
    if (!page.nextCall) break
    assert.equal(page.nextCall.requestId, triageCall.requestId)
    page = await h.run(page.nextCall)
  }
  const step = JSON.parse(parts.join(''))
  assert.equal(step.kind, 'select_knowledge')
  const context = await h.hooks.get('agent/pre-step')({ agent: h.first, messages: [], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }))
  assert.match(JSON.stringify(context), /默认团队约定/)
  assert.doesNotMatch(JSON.stringify([context, step]), /待判断的正文/)
  step.nextCall.knowledgeChoices[0].reason = '尚待查证'
  assert.equal((await h.run(step.nextCall)).kind, 'triage')
})

test('生成前摘要由真人确认，修改、重启、过期坐标和文件变化都不能绕过', async t => {
  const h = await harness(t)
  await h.begin('/feature 收紧订单权限')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const next = () => h.run({ action: 'next' })
  const step = await next()
  assert.equal(step.preferredCall.action, 'confirm_summary')
  const confirm = { ...step.tools.confirm_summary, points: ['仅订单归属人可查看', '拒绝后不产生访问记录以外的写入'] }
  const docs = fixtureDocuments(task.stage)
  const questions = docs.find(doc => doc.name.endsWith('-questions.md'))
  const output = join(task.artifactDirectory, 'requirements.md')
  const write = () => h.guard({ name: 'write', arguments: { file_path: output } })
  assert.match(write(), /confirm_summary/)
  assert.match((await h.run(confirm)).error, /先记录/)
  await projectFile(h, step.interviewFile, questions.content)
  assert.match((await h.run({ ...confirm, points: [] })).error, /points/)
  const blocked = await h.run({ ...step.nextCall, summary: '直接提交', artifacts: docs })
  assert.match(blocked.issues.join(), /confirm_summary/)
  h.answers.push({ choice: '要求修改', comment: '补充代理人代查情形' })
  const rejected = await h.run(confirm)
  assert.equal(rejected.confirmed, false)
  assert.match(h.questions.at(-1).detail, /- 仅订单归属人可查看\n- 拒绝后.*[\s\S]*requirements\.md/)
  assert.deepEqual(h.questions.at(-1).options.map(o => o.label), ['确认生成', '要求修改'])
  h.restart()
  const revised = await next()
  assert.equal(revised.summaryConfirmation.feedback, '补充代理人代查情形')
  assert.match((await h.run(confirm)).error, /最新/)
  const updated = { ...revised.tools.confirm_summary, points: ['订单归属人及授权代理人可查看'] }
  assert.match((await h.run(updated)).error, /更新问题文件/)
  await appendFileSync(join(h.workspace, step.interviewFile), '\n授权代理人可以代查。')
  h.answers.push('确认生成')
  const approved = await h.run(updated)
  assert.equal(approved.confirmed, true)
  h.restart()
  assert.equal((await next()).summaryConfirmation.confirmed, true)
  assert.equal(write(), undefined)
  assert.equal((await h.run({ ...step.nextCall, summary: '旧修订' })).errorCode, 'stale_revision')
  await appendFileSync(join(h.workspace, step.interviewFile), '\n新增限制。')
  assert.match(write(), /confirm_summary/)
  assert.equal((await next()).summaryConfirmation.confirmed, false)
  const failed = await h.run({ ...approved.stageCalls.report, summary: '试图复用旧确认' })
  assert.match(failed.issues.join(), /confirm_summary/)
})

test('实践发现首轮只交付问题，取消与确认中途改稿都不会生成正式文件', async t => {
  const h = await harness(t)
  await h.begin('/feature 核对部署实践')
  const stage = await triage(h)
  const first = await h.run(stage.stageCalls.discover_practices)
  const file = join(h.workspace, first.artifactDirectory, 'practices-discovery-questions.md')
  assert.match(await readFile(file, 'utf8'), /Answer/)
  await assert.rejects(stat(join(dirname(file), 'team-practices.md')), { code: 'ENOENT' })
  const points = ['验证采用项目既有命令']
  const cancelled = await h.run({ ...first.stageCalls.confirm_summary, points })
  assert.equal(cancelled.confirmed, false)
  assert.equal(cancelled.kind, 'waiting')
  const step = await h.run({ action: 'next' })
  assert.equal(step.summaryConfirmation.confirmed, false)
  h.answers.push(question => {
    appendFileSync(file, '\n调整测试方式。')
    return { id: question.id, selected: ['确认生成'] }
  })
  assert.match((await h.run({ ...step.tools.confirm_summary, points })).error, /已变化/)
  assert.equal((await h.run({ action: 'next' })).summaryConfirmation.confirmed, false)
  await assert.rejects(stat(join(dirname(file), 'team-practices.md')), { code: 'ENOENT' })
})

test('摘要拒绝未附理由时单独收集反馈，原问题未修订不能再次请求生成', async t => {
  const h = await harness(t)
  await h.begin('/feature 支持撤回申请')
  const task = await toRequirements(h, (await h.run({ action: 'status' })).active)
  const question = fixtureDocuments(task.stage).find(doc => doc.name.endsWith('-questions.md'))
  await projectFile(h, join(task.artifactDirectory, question.name), question.content)
  h.answers.push('要求修改', { choice: '提交修改意见', comment: '已审批的申请不能撤回' })
  const points = ['允许撤回申请']
  const reply = await h.run({ ...task.stageCalls.confirm_summary, points })
  assert.equal(reply.feedback, '已审批的申请不能撤回')
  assert.match(h.questions.at(-1).question, /哪些内容需要调整/)
  const step = await h.run({ action: 'next' })
  assert.equal(step.summaryConfirmation.needsRevision, true)
  assert.match((await h.run({ ...step.tools.confirm_summary, points })).error, /更新问题文件/)
})

test('非功能评审同时收到性能、安全与可靠性材料，并检查安全控制的验证方法', async t => {
  const prompts = new Map()
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation(args) {
      prompts.set(args.label, args.prompt[0].text)
      return fixtureAgent(args)
    } })
  await h.begin('/feature 支持多租户订单')
  await advanceTo(h, (await h.run({ action: 'status' })).active, '2.4')
  for (const [stage, slug, check] of [['2.2','requirements','安全需求必查'], ['2.3','design','安全设计必查']]) {
    const prompt = [...prompts].find(([label]) => label.startsWith('评审 ' + stage))[1]
    assert.ok(prompt.includes(check))
    for (const name of ['security', 'reliability', 'performance']) assert.ok(prompt.includes('文件：' + name + '-' + slug + '.md'))
  }
})

test('构建设计必须由真人选模式，未选择或过期时不能写入、提交或伪造授权', async t => {
  const h = await harness(t)
  await h.begin('/feature 设计订单查询')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.1')
  const step = await h.run({ action: 'next' })
  assert.equal(step.kind, 'construction_mode')
  assert.match(step.instruction, /skipCall.*nextCall.*重新 next.*choose_construction_mode/)
  assert.equal(step.constructionMode, 'unset')
  assert.deepEqual(step.nextCall, task.stageCalls.choose_construction_mode)
  assert.equal(task.stageCalls.confirm_summary, undefined)
  assert.equal(task.stageCalls.report, undefined)
  const write = () => h.guard({ name: 'write', arguments: { file_path: join(task.artifactDirectory, 'functional-spec.md') } })
  assert.match(write(), /choose_construction_mode/)
  assert.match((await h.run({ action: 'submit', stage: step.stage, revision: step.revision, summary: '设计' })).error, /choose_construction_mode/)
  h.answers.push(Object.assign(new Error('等待超时'), { code: 'ASK_TIMED_OUT' }))
  const cancelled = await h.run(step.nextCall)
  assert.equal(cancelled.reason, 'construction_mode')
  assert.equal(cancelled.committed, false)
  assert.match(write(), /choose_construction_mode/)
  assert.equal((await h.run({ ...step.nextCall, mode: 'autonomous' })).constructionMode, 'unset')
  h.answers.push('逐阶段确认')
  const gated = await h.run(step.nextCall)
  assert.equal(gated.constructionMode, 'gated')
  assert.ok(gated.stageCalls.confirm_summary)
  assert.match(write(), /confirm_summary/)
  const count = h.questions.length
  assert.match((await h.run(step.nextCall)).error, /最新构建确认模式/)
  assert.equal(h.questions.length, count)
  assert.equal((await h.run({ action: 'next' })).preferredCall.action, 'confirm_summary')
})

test('自主执行跨阶段和重启保持，支持切回逐阶段确认并保留评审与计划审批', async t => {
  const reviews = []
  const h = await harness(t, { getProvider: () => true, resolveMaxDepth: () => 1, startActivation(args) {
    if (args.label.startsWith('评审')) reviews.push(args.label)
    return fixtureAgent(args)
  } })
  await h.begin('/feature 设计订单查询')
  const task = await advanceTo(h, (await h.run({ action: 'status' })).active, '2.1')
  const gates = (await h.full(task)).plan.gates
  const before = h.summaryQuestions.length
  h.answers.push('自主执行')
  const active = await h.run(task.stageCalls.choose_construction_mode)
  assert.equal(active.constructionMode, 'autonomous')
  assert.equal(active.stageCalls.confirm_summary, undefined)
  assert.equal(h.guard({ name: 'write', arguments: { file_path: join(task.artifactDirectory, 'functional-spec.md') } }), undefined)
  const second = await submit(h, active)
  assert.equal(second.stage.id, '2.2')
  assert.ok(reviews.some(label => label.startsWith('评审 2.1')))
  h.restart()
  const next = await h.run({ action: 'next' })
  assert.equal(next.constructionMode, 'autonomous')
  assert.equal(next.summaryConfirmation, undefined)
  assert.equal(next.tools.confirm_summary, undefined)
  assert.equal(h.summaryQuestions.length, before)
  h.answers.push('逐阶段确认')
  const gated = await h.run(next.tools.choose_construction_mode)
  assert.equal(gated.constructionMode, 'gated')
  assert.ok(gated.stageCalls.confirm_summary)
  const third = await submit(h, gated)
  assert.equal(h.summaryQuestions.length, before + 1)
  h.answers.push('自主执行')
  const plan = await advanceTo(h, await h.run(third.stageCalls.choose_construction_mode), '2.5')
  assert.equal(plan.constructionMode, 'autonomous')
  assert.equal(h.summaryQuestions.length, before + 1)
  assert.deepEqual((await h.full(plan)).plan.gates, gates)
  assert.equal(h.questions.filter(q => q.question.includes('构建设计如何确认')).length, 3)
  h.answers.push('稍后处理')
  const waiting = await submit(h, plan)
  assert.ok(waiting.pending)
  assert.match(h.questions.at(-1).question, /编码计划确认/)
  assert.equal(waiting.stageCalls.choose_construction_mode, undefined)
  h.answers.push('确认并继续')
  const coding = await h.run(waiting.stageCalls.review)
  const testing = await submit(h, coding)
  assert.equal(testing.stage.id, '2.7')
  assert.equal(testing.constructionMode, 'autonomous')
  h.answers.push('确认并继续')
  const release = await submit(h, await h.verify(testing), { test: { outcome: 'passed' } })
  assert.match(h.questions.at(-1).question, /测试结果验收/)
  assert.equal(release.stage.id, '3.1')
  assert.equal(release.stageCalls.choose_construction_mode, undefined)
})

test('裁剪全部构建设计不询问，重构和独立设计沿用原摘要确认', async t => {
  const h = await harness(t)
  h.answers.push('开始')
  const initial = await h.run({ action: 'start', route: 'feature', title: '订单展示', request: '订单展示',
    assessment: { ...assessment('feature'), skip: ['2.1', '2.2', '2.3', '2.4'] } })
  const plan = await advanceTo(h, initial, '2.5')
  assert.equal(plan.constructionMode, undefined)
  assert.equal(plan.stageCalls.choose_construction_mode, undefined)
  assert.ok(!h.questions.some(q => q.question.includes('构建设计如何确认')))
  const refactor = await harness(t)
  await refactor.begin('/refactor 提取订单查询逻辑')
  const stage = await advanceTo(refactor, (await refactor.run({ action: 'status' })).active, '2.1')
  assert.equal(stage.stageCalls.choose_construction_mode, undefined)
  assert.ok(stage.stageCalls.confirm_summary)
  const independent = await harness(t)
  await independent.send('/td-aidlc-functional-design 分析订单查询')
  const single = (await independent.run({ action: 'status' })).active
  assert.ok(single.single)
  assert.equal(single.stageCalls.choose_construction_mode, undefined)
  assert.ok(single.stageCalls.confirm_summary)
})

test('只读流程查询按工作区补充项目预设，不污染普通状态或内置参考表', async t => {
  const h = await harness(t)
  const query = { action: 'status', reference: true }
  const first = await h.run(query)
  assert.equal(first.kind, 'reference')
  assert.deepEqual(first.presets, [])
  assert.match(first.tables, /\/td-aidlc-requirements-analysis/)
  const preset = { route: 'feature', depth: 'standard', stages: routes.feature.filter(s => s.name !== '需求分流').map(s => s.id) }
  await projectFile(h, 'aidlc/scopes/order-api.md', '# 订单\n\n```json\n' + JSON.stringify(preset) + '\n```\n')
  const second = await h.run(query)
  assert.deepEqual(second.presets, [{ name: 'order-api', ...preset }])
  assert.equal(second.tables, first.tables)
  assert.equal((await h.run({ action: 'status' })).tables, undefined)
  assert.equal((await h.run({ action: 'next' })).kind, 'start')
})

test('披露查询只返回本会话元数据，不能触发流程操作', async t => {
  const h = await harness(t)
  const query = { action: 'status', disclosure: true }
  assert.equal((await h.run(query)).lastSelection, null)
  await h.send('/architecture 订单')
  const report = await h.run(query)
  assert.equal(report.kind, 'disclosure')
  assert.equal(report.lastSelection.kind, 'architecture')
  assert.ok(report.lastSelection.modules.includes('agents/架构'))
  assert.equal((await h.run(query, h.agent('another'))).lastSelection, null)
  assert.deepEqual(await h.run(query), report)
  assert.ok((await h.run({ action: 'start', disclosure: true })).error)
  assert.equal((await h.run({ action: 'status' })).active, null)
})
