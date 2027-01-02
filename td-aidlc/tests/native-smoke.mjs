import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { installAnchor, publishedHost } from './host.js'
import * as plugin from '../index.js'
import { assessment, testGaps, observable, fixtureDocuments, fixtureImplementation, mapPath, domainMap } from './fixtures.js'

const harnessRoot = new URL('../../../deepseek-harness/', import.meta.url)
const requireFromDsh = createRequire(installAnchor)
const localPackages = {
  '@deepseek-ai/dsh-skill': 'packages/skill/skill/lib/index.js',
  '@deepseek-ai/dsh-tool-ask-user': 'packages/interaction/tool-ask-user/lib/index.js',
  '@deepseek-ai/dsh-user-questions': 'packages/interaction/user-questions/lib/index.js',
  '@deepseek-ai/dsh-ptc-runtime': 'packages/ptc-runtime/ptc-runtime/lib/index.js',
  '@deepseek-ai/dsh-subprocess-local': 'packages/subprocess/subprocess-local/lib/index.js',
  '@deepseek-ai/dsh-sandbox-local': 'packages/sandbox/sandbox-local/lib/index.js',
  '@deepseek-ai/dsh-bash-sandbox': 'packages/shell/bash-sandbox/lib/index.js',
}
const load = name => !publishedHost && Object.hasOwn(localPackages, name)
  ? import(new URL(localPackages[name], harnessRoot))
  : import(pathToFileURL(requireFromDsh.resolve(name)).href)
const [cordis, tools, root, sessionData, projections, prompt, filesystem, questions] = await Promise.all([
  '@deepseek-ai/cordis', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-tool-registry-native',
  '@deepseek-ai/dsh-session-data-persisted', '@deepseek-ai/dsh-session-projection',
  '@deepseek-ai/dsh-system-prompt', '@deepseek-ai/dsh-fs-local', '@deepseek-ai/dsh-user-questions',
].map(load))
const dir = await mkdtemp(join(homedir(), '.dsh-workflow-native-'))
const workspace = join(dir, 'workspace')
const settings = join(workspace, 'aidlc')
await mkdir(settings, { recursive: true })
await mkdir(join(settings, 'stages', 'construction'), { recursive: true })
await mkdir(join(settings, 'sensors'), { recursive: true })
await writeFile(join(settings, 'stages', 'construction', 'code-generation.md'), '---\nsensors:\n  - code-check\n---\n')
await writeFile(join(settings, 'sensors', 'aidlc-code-check.md'), '---\nid: code-check\nkind: deterministic\nfire_on: gate\ndefault_severity: blocking\ncommand: npm run check\ntimeout_seconds: 5\n---\n')
const ctx = new cordis.Context()
const useProgram = process.argv.includes('--ptc')
try {
  await ctx.plugin(sessionData.default)
  await ctx.plugin(projections.default)
  await ctx.plugin(prompt.default)
  await ctx.plugin(filesystem.default, { cwd: workspace })
  await ctx.plugin(tools.default)
  if (useProgram) {
    const [{ PtcRuntime, PtcInspectableValue }, registry] = await Promise.all([
      load('@deepseek-ai/dsh-ptc-runtime'), load('@deepseek-ai/dsh-tool-registry-ptc'),
    ])
    class SmokeRuntime extends PtcRuntime {
      language = 'typescript'
      isolation = 'fixture'
      resolve(request) { return { ...request, cwd: request.cwd ?? workspace, timeoutMs: request.timeoutMs ?? 120_000 } }
      async run(request) {
        const [, name, body] = /^await tools\.(\w+)\((.*)\)$/s.exec(request.program)
        const value = await request.bindings[0].functions[name](JSON.parse(body))
        return { output: [{ type: 'text', text: JSON.stringify(value instanceof PtcInspectableValue ? value.value : value) }] }
      }
    }
    await ctx.plugin(SmokeRuntime)
    await ctx.plugin(registry)
  } else {
    await ctx.plugin(root)
  }
  const answers = ['为本项目保留', '确认并继续', '确认并继续', '继续任务', '暂停', '恢复', '确认并继续']
  ctx.provide('profileContext', { dir: join(dir, 'profile'), installAnchor })
  ctx.provide('workingDirectory', { ensure: async () => workspace, get: () => workspace })
  await ctx.plugin((await load('@deepseek-ai/dsh-subprocess-local')).default)
  ctx.provide('sandboxPolicy', { defaultMode: 'workspace-write', resolve: () => ({ mode: 'workspace-write', workspaceRoot: workspace }) })
  await ctx.plugin((await load('@deepseek-ai/dsh-sandbox-local')).default)
  await ctx.plugin((await load('@deepseek-ai/dsh-bash-sandbox')).default, { cwd: workspace })
  let sequence = 0
  const agent = { id: 'smoke-chat', ctx, session: { id: 'smoke-chat', header: {}, append: () => ({ seq: ++sequence }) } }
  ctx.provide('agents', { get: id => id === agent.id ? agent : undefined })
  await ctx.plugin(questions.default)
  await ctx.plugin(await load('@deepseek-ai/dsh-tool-ask-user'))
  ctx.on('user-questions/request', async ({ questions: [question] }) => {
    if (question.question.startsWith('暂停研发任务')) {
      assert.equal(question.intent?.kind, 'approval')
      assert.match(question.detail, /2\.7 构建与测试/)
    }
    const reply = question.question.endsWith('是否按以下摘要生成产物？') ? '确认生成'
      : question.question.startsWith('独立评审未完成') ? '接受未评审风险继续'
      : question.question.startsWith('开发子代理调用失败') ? '授权主代理接管' : answers.shift()
    return { answers: [{ id: question.id, ...(typeof reply === 'string' ? { selected: [reply] } : reply) }] }
  }, { global: true })
  await ctx.plugin(await load('@deepseek-ai/dsh-tool-fs'), { readImage: false })
  const skills = await load('@deepseek-ai/dsh-skill')
  await ctx.plugin(skills.default)
  await ctx.plugin(plugin)
  assert.match((await ctx.skills.get('td-aidlc')).content, /"action":"next"/)
  const catalog = (await ctx.skills.list()).filter(entry => entry.name.startsWith('td-aidlc'))
  assert.deepEqual(catalog.filter(skills.isModelInvocable).map(entry => entry.name), ['td-aidlc'])
  assert.equal(catalog.length, 16)
  assert.ok(catalog.every(skills.isUserInvocable))
  assert.match((await ctx.skills.get('td-aidlc-code-generation')).content, /2\.6 代码生成/)


  const definition = ctx.tools.getAll().find(tool => tool.name === (useProgram ? 'run_code' : 'td_aidlc'))
  assert.ok(definition, '真实 DSH 工具注册表应包含插件工具')
  let call = 0
  const run = async (args, toolName = 'td_aidlc', denial) => {
    const input = useProgram ? { description: '调用研发流程测试工具', code: `await tools.${toolName}(${JSON.stringify(args)})` } : args
    const batch = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: 'native-' + ++call, name: useProgram ? 'run_code' : toolName, arguments: JSON.stringify(input) }],
      agent, signal: new AbortController().signal,
    })
    const result = batch.results[0].result
    if (denial) {
      assert.match(JSON.stringify(result), denial)
      return
    }
    assert.equal(result.isError, false, result.content[0]?.text)
    const value = useProgram ? JSON.parse(result.value.logs[0]) : result.value
    assert.equal(value.error, undefined, value.checks ? JSON.stringify(value.checks) : value.error)
    return value
  }
  assert.equal((await run({ action: 'next' })).kind, 'start')
  assert.equal((await run({ action: 'status' })).active, null)
  await writeFile(join(workspace, 'login.js'), 'login()')
  const menu = { id: 'menu-request', role: 'user', source: { kind: 'user' },
    content: [{ type: 'text', text: '替换菜单图标，点击 AI 对话展开历史列表' }] }
  const intake = await ctx.waterfall(agent, 'agent/pre-step', { agent, signal: new AbortController().signal, messages: [menu] },
    async () => ({ kind: 'enter', messages: [menu] }))
  assert.equal(intake.messages.at(-1).source.name, 'td-aidlc')
  await run({ file_path: 'login.js' }, 'read')
  const idleMenu = await run({ action: 'next' })
  assert.equal(idleMenu.triageCall.request, menu.content[0].text)
  assert.equal((await run(idleMenu.triageCall)).kind, 'triage')
  await run({ file_path: 'forbidden.js', content: '禁止提前实施' }, 'write', /分流/)
  await assert.rejects(readFile(join(workspace, 'forbidden.js')), { code: 'ENOENT' })
  const unified = { ...menu, id: 'auto-command', content: [{ type: 'text', text: '/aidlc 订单列表支持按手机号筛选' }] }
  await ctx.waterfall(agent, 'agent/pre-step', { agent, signal: new AbortController().signal, messages: [unified] },
    async () => ({ kind: 'enter', messages: [unified] }))
  const intakeStep = await run((await run({ action: 'next' })).triageCall)
  assert.equal(intakeStep.request, '订单列表支持按手机号筛选')
  assert.equal(intakeStep.routes.length, 4)
  const proposal = await run({ ...intakeStep.proposeCall, assessment: assessment('express'), route: 'express', title: '手机号筛选',
    triage: { category: 'enhancement', state: 'ready-for-agent', existing: '订单页缺少筛选', precedent: '无历史否决', summary: '局部变更' } })
  assert.equal(proposal.kind, 'proposal')
  assert.ok(proposal.nextCall.proposalId)
  assert.equal((await run({ action: 'next' })).nextCall.proposalId, proposal.nextCall.proposalId)
  const inspect = { id: 'architecture-command', role: 'user', source: { kind: 'user' },
    content: [{ type: 'text', text: '/architecture 登录' }] }
  const inspection = await ctx.waterfall(agent, 'agent/pre-step', { agent, signal: new AbortController().signal, messages: [inspect] },
    async () => ({ kind: 'enter', messages: [inspect] }))
  assert.match(inspection.messages.at(-1).content[0].text, /本轮只执行 \/architecture/)
  const preview = await run({ action: 'architecture', request: '登录' })
  assert.equal(preview.kind, 'architecture')
  await run({ action: 'start', route: 'feature', title: '误启动', request: '误启动' }, 'td_aidlc', /架构体检/)
  await run({ file_path: 'blocked.js', content: '禁止写入' }, 'write', /架构体检/)
  const reportPreview = await run({ ...preview.nextCall, candidates: [{ title: '集中登录校验', problem: '移除转发可简化调用',
    change: '减少中间转发', benefit: '集中登录校验', risk: '需保留原入口', verification: '核实登录超时',
    evidence: [{ path: 'login.js', line: 1 }], adrs: [], impact: 'high', cost: 'low' }] })
  assert.equal(reportPreview.recommendation, 'A1')
  assert.equal(reportPreview.candidates[0].route, 'refactor')
  assert.equal((await run({ action: 'status' })).active, null)
  const chat = { ...inspect, id: 'normal-chat', content: [{ type: 'text', text: '实施 A1' }] }
  await ctx.waterfall(agent, 'agent/pre-step', { agent, signal: new AbortController().signal, messages: [chat] },
    async () => ({ kind: 'enter', messages: [chat] }))
  answers.unshift('先聊聊')
  const declinedArchitecture = await run({ ...reportPreview.candidates[0].startCall, assessment: assessment('refactor') })
  assert.equal(declinedArchitecture.active, null)
  assert.match(declinedArchitecture.notice, /尚未启动/)
  const learning = await run({ action: 'remember', learning: { topic: '测试约定', text: '登录修复保留超时回归。' } })
  assert.match(learning.notice, /aidlc\/memory\/project\.md/)
  const signal = new AbortController().signal
  const request = { id: 'human-command', role: 'user', source: { kind: 'user' },
    content: [{ type: 'text', text: '/feature 修复登录超时' }] }
  const preStep = await ctx.waterfall(agent, 'agent/pre-step', { agent, signal, messages: [request] },
    async () => ({ kind: 'enter', messages: [request] }))
  assert.equal(preStep.kind, 'enter')
  assert.ok(preStep.messages.some(message => message.source.kind === 'skill-invocation' && message.source.name === 'td-aidlc'))
  // 模拟 DSH 的压缩替换。旧指引可能仍在可见尾部，其序号早于新摘要。
  const history = preStep.messages.map(data => ({ type: 'user/message', data }))
  agent.session.surface = { nodes: [0, 1] }
  agent.session.eventAt = seq => history[seq]
  const continueStep = () => ctx.waterfall(agent, 'agent/pre-step', { agent, signal, messages: [] },
    async () => ({ kind: 'enter', messages: [] }))
  assert.deepEqual((await continueStep()).messages, [])
  assert.equal(answers.length, 6)
  const front = await run((await run({ action: 'next' })).triageCall)
  const reference = await run({ action: 'status', reference: true })
  assert.match(reference.tables, /默认执行矩阵/)
  const guides = (await continueStep()).messages.at(-1).content[0].text
  const disclosure = await run({ action: 'status', disclosure: true })
  assert.equal(disclosure.kind, 'disclosure')
  assert.ok(disclosure.lastSelection.modules.includes('skills/composer'))
  assert.ok(disclosure.recent.at(-1).sentCharacters > 0)
  assert.match(guides, /td-guide skills\/composer /)
  assert.match(guides, /td-guide skills\/question-rendering /)
  assert.doesNotMatch(guides, /默认执行矩阵/)
  const feature = await run({ ...front.proposeCall, title: '修复登录超时', route: 'feature',
    assessment: { ...assessment('feature'), project: 'greenfield',
      applicability: ['1.4','1.5','1.7','2.1','2.3','2.4'].map(stage => ({ stage, applies: false, reason: '登录时限不涉及此项设计' })) },
    triage: { category: 'enhancement', state: 'ready-for-agent', existing: '没有存量代码。', precedent: '未发现相关否决。', summary: '明确登录时限。' } })
  answers.unshift('开始')
  await run(feature.nextCall)
  let task = (await run({ action: 'status' })).active
  assert.equal(task.route, 'feature')
  const probe = await run({ command: 'printf "读取成功"' }, 'readonly_bash')
  assert.equal(probe.stdout, '读取成功')
  assert.equal(probe.stdoutTruncated, false)
  assert.equal(probe.stdoutTotalBytes, 12)
  const longProbe = await run({ command: "printf '%05000d' 0" }, 'readonly_bash')
  assert.equal(longProbe.stdout.length, 4000)
  assert.equal(longProbe.stdoutTruncated, true)
  assert.equal(longProbe.stdoutTotalBytes, 5000)
  const expanded = await run({ command: "printf '%05000d' 0", stdoutMaxBytes: 6000 }, 'readonly_bash')
  assert.equal(expanded.stdout.length, 5000)
  assert.equal(expanded.stdoutTruncated, false)
  const denied = await run({ command: 'bash -c "touch readonly-denied.txt"' }, 'readonly_bash')
  assert.notEqual(denied.exitCode, 0)
  await assert.rejects(readFile(join(workspace, 'readonly-denied.txt')), { code: 'ENOENT' })
  assert.equal(task.learnings[0].scope, 'project')
  async function lightTriage(existing) {
    const step = await run({ action: 'next' })
    assert.equal(step.kind, 'triage')
    await run({ ...step.nextCall, triage: { ...step.nextCall.triage, existing, precedent: '未发现相关否决。', summary: '已定位改动范围。' } })
    return run({ action: 'next' })
  }
  assert.ok(task.plan.trimmed.includes('1.4'))
  const replan = { ...request, id: 'compose-request', content: [{ type: 'text', text: '/aidlc compose' }] }
  await ctx.waterfall(agent, 'agent/pre-step', { agent, signal, messages: [replan] },
    async () => ({ kind: 'enter', messages: [replan] }))
  const routing = await run({ action: 'next' })
  assert.equal(routing.command, 'compose')
  await run({ ...routing.nextCall, relation: 'reshape', change: 'replan' })
  const reassess = await run({ action: 'next' })
  assert.equal(reassess.kind, 'recompose')
  const unchanged = await run(reassess.nextCall)
  assert.equal(unchanged.stage.id, '1.2')
  const acceptanceChange = await run({ ...unchanged.stageCalls.signal_change, change: 'acceptance', reason: '补充超时边界的回归要求' })
  assert.equal(acceptanceChange.kind, 'recovery')
  const recovery = await run({ action: 'next' })
  assert.equal(recovery.nextCall.action, 'recover_change')
  answers.unshift('批准')
  const recoveredTask = await run(recovery.nextCall)
  assert.equal(recoveredTask.stage.id, '1.2')
  assert.equal(recoveredTask.scopeChange.change, 'acceptance')
  const practices = await run({ action: 'next' })
  const subagents = { getProvider: () => true, resolveMaxDepth: () => 1,
    startActivation({ label }) {
      if (label.startsWith('编码')) throw new Error('模拟开发子代理不可用')
      const structured = label.startsWith('评审') ? { findings: [] } :
        { evidence: '已核对仓库。', documents: fixtureDocuments(task.stage) }
      return { result: Promise.resolve({ stopReason: 'completed', structured }) }
    } }
  ctx.provide('subagents', subagents)
  task = (await run({ action: 'status' })).active
  const initial = await run(practices.tools.discover_practices)
  const confirmed = await run({ ...initial.stageCalls.confirm_summary, points: ['已核对项目实践。'] })
  assert.equal(confirmed.confirmed, true)
  const discovered = await run(confirmed.stageCalls.discover_practices)
  task = await run({ ...discovered.stageCalls.submit, summary: '已核对项目实践。' })
  assert.equal(task.stageCalls.submit.stage, '1.3')
  history.push({ type: 'user/message', data: { source: { kind: 'compact-checkpoint', compactionId: 'first' } } })
  agent.session.surface.nodes = [2, 1]
  const restored = await continueStep()
  assert.equal(restored.messages.length, 1)
  const mission = restored.messages[0].content[0].text
  assert.ok(mission.includes(task.id))
  assert.ok(mission.includes(task.title))
  assert.ok(mission.includes('"revision":' + task.revision))
  assert.match(mission, /"stage":"1\.3"/)
  assert.match(mission, /td_aidlc\(\{"action":"next"\}\)/)
  history.push({ type: 'user/message', data: restored.messages[0] })
  agent.session.surface.nodes.push(3)
  assert.deepEqual((await continueStep()).messages, [])
  agent.session.surface.nodes = [2]
  assert.equal((await continueStep()).messages.length, 1)
  answers.unshift({ selected: [], custom: '以服务端等待超时为准。' }, '是，接受建议')
  const interview = await run({ action: 'next' })
  assert.equal(interview.tools.td_aidlc_clarify_requirements, undefined)
  const file_path = interview.interviewFile
  const question = '登录超时是否以服务端等待超时为准？'
  const draft = fixtureDocuments(task.stage).find(doc => doc.name.endsWith('-questions.md')).content
    .replace(/^\[Answer\]:.*$/m, `### Q1 ${question}\n轮次：1\n依赖：无\n状态：待确认\n建议及理由：以服务端为准，便于核对回归用例。\n[Answer]:`)
    .replace('未决事项：无', '未决事项：Q1')
  await run({ file_path, content: draft }, 'write')
  const first = await run({ questions: [{ id: 'Q1', question,
    options: [{ label: '是，以服务端为准', description: '便于核对回归用例。' }] }] }, 'ask_user_question')
  assert.equal(first.answers[0].custom, '以服务端等待超时为准。')
  const nextQuestion = '是否沿用服务端现有超时阈值？'
  const followup = draft.replace('状态：待确认', '状态：已确认').replace('[Answer]:', `关联需求：FR1\n关联词表：login::登录超时\n关联决策：login::ADR-0001\n[Answer]: ${first.answers[0].custom}\n\n### Q2 ${nextQuestion}\n轮次：2\n依赖：Q1\n状态：待确认\n建议及理由：沿用现有配置，减少兼容风险。\n[Answer]:`)
    .replace('未决事项：Q1', '未决事项：Q2')
  await run({ file_path, content: followup }, 'write')
  task = (await run({ action: 'status' })).active
  assert.equal(task.revision, interview.revision)
  await run({ file_path: mapPath, content: domainMap('login') }, 'write')
  const glossary = 'aidlc/knowledge/domains/login/GLOSSARY.md'
  await run({ file_path: glossary, content: '# 登录词表\n\n**登录超时**：已发出登录请求且在规定时间内未收到答复。' }, 'write')
  await run({ file_path: glossary, old_string: '规定时间', new_string: '服务端规定时间' }, 'edit')
  assert.match(await readFile(join(workspace, glossary), 'utf8'), /服务端规定时间/)
  const { interview: graph } = await run({ action: 'next' })
  assert.deepEqual(graph.ready, ['Q2'])
  const second = await run({ questions: [{ id: 'Q2', question: nextQuestion,
    options: [{ label: '是，接受建议', description: '沿用现有配置，减少兼容风险。' }] }] }, 'ask_user_question')
  assert.equal(second.answers[0].selected[0], '是，接受建议')
  const transcript = followup.replace('状态：待确认', '状态：已确认\n前置指纹：' + graph.basis.Q2).replace('[Answer]:\n\n##', `[Answer]: ${second.answers[0].selected[0]}\n\n##`)
    .replace('未决事项：Q2', '未决事项：无')
  await run({ file_path, content: transcript }, 'write')
  task = (await run({ action: 'status' })).active
  answers.unshift('确认写入')
  const adr = 'aidlc/knowledge/domains/login/adr/0001-login-timeout.md'
  await run({ file_path: adr, content: '# 登录超时统一判定\n\n由登录服务记录超时结果。' }, 'write')
  task = (await run({ action: 'status' })).active
  task = await run({ ...task.stageCalls.confirm_summary, points: ['以服务端等待超时为准。', '沿用现有配置。'] })
  assert.equal(task.confirmed, true)
  for (const doc of fixtureDocuments(task.stage)) {
    if (doc.name.endsWith('-questions.md')) continue
    await run({ file_path: join(task.artifactDirectory, doc.name), content: doc.content }, 'write')
  }
  task = await run({ ...task.stageCalls.submit, summary: '验收规则已确认。' })
  while (task.stage.optional || ['1.6', '2.2'].includes(task.stage.id)) {
    if (['1.6', '2.2'].includes(task.stage.id)) task = await submit(task)
    else {
      await run({ ...task.stageCalls.skip, reason: '本次变更不涉及该阶段。' })
      task = (await run({ action: 'status' })).active
    }
  }
  assert.equal(task.stage.id, '2.5')
  assert.equal(await readFile(join(workspace, file_path), 'utf8'), transcript)
  const requirements = (await run({ action: 'next' })).approvedRequirements.find(file => file.endsWith('/requirements.md'))
  assert.match(await readFile(join(workspace, requirements), 'utf8'), /## 功能需求/)
  const planStep = await run({ action: 'next' })
  assert.ok(planStep.approvedRequirements.includes(requirements))
  assert.equal(planStep.projectKnowledge.domains[0].glossary, glossary)
  assert.equal(planStep.projectKnowledge.adrPaths['login::ADR-0001'], adr)
  assert.match(planStep.domainEvidence.find(item => item.path === glossary).content, /发出登录请求/)
  assert.match(planStep.domainEvidence.find(item => item.path === adr).content, /登录超时统一判定/)
  async function submit(stage, extra = {}) {
    if (stage.constructionMode === 'unset') {
      assert.equal(stage.stage.id, '2.2')
      answers.unshift('逐阶段确认')
      stage = await run(stage.stageCalls.choose_construction_mode)
      assert.equal(stage.constructionMode, 'gated')
    }
    const docs = fixtureDocuments(stage.stage)
    if (stage.stageCalls.confirm_summary) {
      const q = docs.find(doc => doc.name.endsWith('-questions.md'))
      await run({ file_path: join(stage.artifactDirectory, q.name), content: q.content }, 'write')
      stage = await run({ ...stage.stageCalls.confirm_summary, points: ['核对无未解决问题。'] })
      assert.equal(stage.confirmed, true)
    }
    for (const doc of docs) {
      if (stage.confirmed && doc.name.endsWith('-questions.md')) continue
      await run({ file_path: join(stage.artifactDirectory, doc.name), content: doc.content }, 'write')
    }
    return run({ ...stage.stageCalls.submit, summary: '阶段已完成。', ...extra })
  }
  const commands = []
  const stdout = '构建输出\n'.repeat(800) + '[ERROR] 找不到符号 McpBillingService\n'
  let exitCode = 0
  const unregisterBashFixture = ctx.tools.register({
    name: 'bash', description: '测试用的前台命令结果。',
    parameters: { type: 'object', properties: { command: { type: 'string' }, description: { type: 'string' },
      workdir: { type: 'string' }, timeoutMs: { type: 'number' } } },
    output: { schema: { type: 'object', additionalProperties: true },
      render: () => [{ type: 'text', text: '已执行测试' }] },
    async execute(args) {
      commands.push(args)
      return { kind: 'foreground', cwd: args.workdir ?? workspace, exitCode,
        stdout: { text: stdout, truncated: false },
        stderr: { text: 'WARNING: JVM 启动警告\n', truncated: true, spillPath: '/tmp/stderr.log' } }
    },
  })
  const directoryProbe = await run({ command: 'cd aidlc && find stages -type f | sort && ls sensors 2>/dev/null',
    description: '盘点当前阶段目录' }, 'bash')
  assert.equal(directoryProbe.sandbox.mode, 'read-only')
  const branchProbe = await run({ command: 'git branch --show-current 2>/dev/null; ls aidlc', workdir: workspace }, 'bash')
  assert.equal(branchProbe.sandbox.mode, 'read-only')
  assert.match(branchProbe.stdout.text, /stages/)
  await run({ command: 'git branch -D old' }, 'bash', /当前阶段未授权/)
  assert.match(directoryProbe.stdout.text, /code-generation\.md/)
  await run({ command: 'ls && touch guard-denied.txt', description: '检查未经批准的写入' }, 'bash', /下一步.*td_aidlc/)
  await assert.rejects(readFile(join(workspace, 'guard-denied.txt')), { code: 'ENOENT' })
  await run({ command: 'npm test', description: '检查未经批准的终端调用' }, 'bash', /下一步.*td_aidlc/)
  const planDirectory = task.artifactDirectory
  const planFiles = ['code-generation-plan.md', 'unit-test-instructions.md']
  for (const name of planFiles) await run({ file_path: join(planDirectory, name), content: '原内容\n' }, 'write')
  const patchFile = join(planDirectory, planFiles[0])
  await run({ file_path: patchFile, content: '实施步骤\n覆盖要求\n验收条件\n' }, 'write')
  await run({ file_path: patchFile }, 'read')
  const outOfOrder = ['*** Begin Patch', '*** Update File: ' + patchFile, '@@', '-实施步骤', '+第一项',
    '@@', '-验收条件', '+第三项', '@@', '-覆盖要求', '+第二项', '*** End Patch'].join('\n')
  const otherFile = join(planDirectory, planFiles[1])
  await run({ file_path: otherFile }, 'read')
  const combined = outOfOrder.replace('*** End Patch', ['*** Update File: ' + otherFile, '@@', '-原内容', '+同步修改', '*** End Patch'].join('\n'))
  const recovered = await run({ input: combined }, 'apply_patch')
  assert.equal(recovered.operations.length, 2)
  assert.equal(await readFile(join(workspace, otherFile), 'utf8'), '同步修改\n')
  assert.equal(recovered.operations[0].status, 'completed')
  assert.equal(await readFile(join(workspace, patchFile), 'utf8'), '第一项\n第二项\n第三项\n')
  for (const content of ['实施步骤\n覆盖要求\n覆盖要求\n验收条件\n', '实施步骤\n实际内容\n验收条件\n']) {
    await run({ file_path: patchFile, content }, 'write')
    await run({ file_path: patchFile }, 'read')
    await run({ input: combined.replace('-原内容', '-同步修改').replace('+同步修改', '+不应写入') }, 'apply_patch', /does not match/)
    assert.equal(await readFile(join(workspace, patchFile), 'utf8'), content)
    assert.equal(await readFile(join(workspace, otherFile), 'utf8'), '同步修改\n')
  }
  await run({ file_path: otherFile, content: '原内容\n' }, 'write')
  await run({ file_path: patchFile, content: '原内容\n' }, 'write')
  const changed = await run({ command: `cd "${join(workspace, planDirectory)}" && perl -pi -e 's/原内容/修改内容/g' ${planFiles.join(' ')} && grep -c "原内容" ${planFiles.join(' ')}` }, 'bash')
  assert.equal(changed.exitCode, 1)
  assert.deepEqual(changed.changedPaths, planFiles.map(name => join(planDirectory, name)))
  for (const name of planFiles) assert.equal(await readFile(join(workspace, planDirectory, name), 'utf8'), '修改内容\n')
  await run({ command: "sed -i 's/修改/核对/g' code-generation-plan.md", workdir: planDirectory }, 'bash')
  assert.equal(await readFile(join(workspace, planDirectory, planFiles[0]), 'utf8'), '核对内容\n')
  await run({ command: `cd "${planDirectory}" && perl -pi -e 's/修改/错误/g' ${planFiles[1]} ../越界.md` }, 'bash', /edit/)
  assert.equal(await readFile(join(workspace, planDirectory, planFiles[1]), 'utf8'), '修改内容\n')
  await run({ command: "printf '新增' | tee -a " + planFiles.join(' '), workdir: planDirectory }, 'bash')
  for (const name of planFiles) assert.match(await readFile(join(workspace, planDirectory, name), 'utf8'), /新增$/)
  assert.equal(commands.length, 0)
  const implementation = fixtureImplementation(task)
  await writeFile(join(workspace, 'generated.txt'), '原内容')
  implementation.paths.push('generated.txt')
  implementation.unitPaths[0].paths.push('generated.txt')
  implementation.checks.push({ id: 'code-check', target: '代码检查', command: 'npm run check', timeoutMs: 5000 })
  const externalCommand = "printf '验证完成' > ../verification-external.txt"
  implementation.checks.push({ id: 'external-write', target: '外部写入审批', command: externalCommand })
  task = await submit(task, { implementation })
  const writer = { id: 'generate-text', command: 'printf approved > generated.txt && printf discarded > discarded.txt',
    cwd: '.', paths: ['generated.txt'] }
  await run({ command: writer.command, description: '检查主代理未经授权的写入' }, 'bash', /未授权/)
  assert.equal(await readFile(join(workspace, 'generated.txt'), 'utf8'), '原内容')
  const planRevision = task.revision
  answers.unshift('批准局部修订')
  task = await run({ ...task.stageCalls.amend_plan, reason: '批准文本生成命令。',
    amendment: { writeCommands: [writer] } })
  assert.ok(task.revision > planRevision)
  assert.deepEqual(task.approvedWriteCommandIds, ['generate-text'])
  assert.equal(task.stageCalls.run_write_command.writeCommandId, 'generate-text')
  task = await run(task.stageCalls.run_write_command)
  assert.deepEqual(task.changedPaths, ['generated.txt'])
  assert.equal(await readFile(join(workspace, 'generated.txt'), 'utf8'), 'approved')
  await assert.rejects(readFile(join(workspace, 'discarded.txt')), { code: 'ENOENT' })
  task = await run(task.stageCalls.dispatch_units)
  assert.equal(task.takeover.id, 'U1')
  task = await run({ ...task.stageCalls.complete_unit, summary: '完成生成文件。' })
  task = await run(task.stageCalls.integrate_units)
  task = await submit(task)
  assert.equal(task.stage.id, '2.7')
  assert.deepEqual(commands.map(call => call.command), ['npm test -- U1', 'npm run check'])
  assert.deepEqual((await run({ action: 'status' })).active.testEvidence.map(run => run.id), ['U1'])
  const quality = task.artifacts['2.6'].find(file => file.path.endsWith('/阶段质量检查.md'))
  assert.match(await readFile(join(workspace, quality.path), 'utf8'), /code-check · 通过/)
  exitCode = 1
  task = await run({ action: 'run_verification', revision: task.revision })
  const failure = task.verification.find(result => result.id === 'code-check')
  assert.equal(failure.exitCode, 1)
  assert.match(failure.output.stdout.text, /找不到符号 McpBillingService/)
  assert.match(failure.output.stderr.text, /JVM 启动警告/)
  assert.equal(failure.output.stderr.spillPath, '/tmp/stderr.log')
  assert.equal(failure.output.stdout.previewTruncated, true)
  assert.equal(failure.output.stderr.truncated, true)
  assert.equal((await run({ action: 'status' })).active.testEvidence.find(result => result.id === 'code-check').output, undefined)
  const firstPage = await run({ action: 'read_verification_output', callId: failure.callId, stream: 'stdout' })
  const secondPage = await run({ action: 'read_verification_output', callId: failure.callId, stream: 'stdout', offset: firstPage.nextOffset })
  assert.equal(firstPage.text + secondPage.text, stdout)
  assert.equal(secondPage.nextOffset, null)
  const declined = await run({ action: 'pause', taskId: task.id })
  assert.equal(declined.status, 'active')
  await run({ command: 'npm test', description: '拒绝暂停后仍执行主代理门禁' }, 'bash', /未授权/)
  const paused = await run({ action: 'pause', taskId: task.id })
  assert.equal(paused.status, 'paused')
  assert.equal((await run({ action: 'status' })).active, null)
  exitCode = 0
  await run({ command: 'npm test', description: '暂停落盘后允许终端' }, 'bash')
  task = await run({ action: 'resume', taskId: task.id })
  task = await run({ action: 'run_verification', revision: task.revision })
  assert.match(task.verification.find(result => result.id === 'code-check').output.stdout.text, /McpBillingService/)
  unregisterBashFixture()
  ctx.provide('shellEnv', { collect: () => ({}) })
  const approvals = []
  const externalTarget = join(dir, 'verification-external.txt')
  ctx.provide('approval', { async request(request) {
    await assert.rejects(readFile(externalTarget), { code: 'ENOENT' })
    approvals.push(request)
    return 'allowed-once'
  } })
  await ctx.plugin(await load('@deepseek-ai/dsh-tool-bash'))
  task = await run({ ...task.stageCalls.run_verification, checkId: 'external-write' })
  const externalResult = task.verification.find(result => result.id === 'external-write')
  assert.equal(externalResult.outcome, 'passed', JSON.stringify(externalResult))
  assert.ok(externalResult.initialCallId && externalResult.initialCallId !== externalResult.callId)
  assert.equal(approvals.length, 1)
  assert.equal(approvals[0].toolName, 'bash')
  assert.ok(approvals[0].reason.includes(externalCommand))
  assert.equal(await readFile(externalTarget, 'utf8'), '验证完成')
  task = await submit(task, { test: { outcome: 'passed' } })
  assert.equal(task.stage.id, '3.1')
  assert.equal(task.stageCalls.submit.revision, task.revision)
  assert.equal(task.stageCalls.submit.artifacts, undefined)
  task = await run({ ...task.stageCalls.submit, summary: '测试已验收。', release: { applications: [['订单', '修复', '缺陷', '', '']], configReview: [['订单', 'src', '无', '无']] } })
  assert.equal(task.status, 'completed')
  assert.equal(answers.length, 0)
  assert.match(await readFile(join(workspace, task.artifacts['3.1'][0].path), 'utf8'), /发布计划/)
  // 在真实宿主中用文件工具迁移源码并验证。
  await rm(join(settings, 'stages', 'construction', 'code-generation.md'))
  await mkdir(join(workspace, 'old-service'))
  await writeFile(join(workspace, 'old-service', 'handler.js'), 'module.exports = 42\n')
  answers.push('开始')
  await run({ action: 'start', assessment: assessment('express'), route: 'express', title: '迁移服务', request: '迁移处理器到新服务。' })
  let step = await lightTriage('已掌握旧服务结构。')
  async function report(extra = {}) {
    for (const doc of fixtureDocuments({ id: step.stage, files: step.templates.map(item => item.name) })) {
      await run({ file_path: join(step.artifactDirectory, doc.name), content: doc.content }, 'write')
    }
    return run({ ...step.nextCall, summary: '已核对迁移结果。', ...extra })
  }
  const correction = await run({ ...step.nextCall, summary: '缺少产物。' })
  assert.equal(correction.kind, 'correct')
  assert.equal(correction.error, undefined)
  assert.equal(correction.nextCall.reportId, step.nextCall.reportId)
  assert.equal(step.stage, '2.5')
  const checks = [{ id: 'migrate', acceptance: observable, target: '验证迁移后的模块', cwd: 'td-oper-mcp',
    command: "node -e \"require('node:assert').equal(require('./internal/handler'), 42)\"" }]
  step = await report({ implementation: { ...testGaps, tdd: false, nonBehaviorReason: '原样迁移处理器，输入输出不变。', scope: '新建 td-oper-mcp 并迁移旧服务处理器。', paths: ['old-service/handler.js', 'td-oper-mcp/internal/handler.js'], checks } })
  assert.equal(step.stage, '2.6')
  await run({ file_path: 'td-oper-mcp/internal/handler.js', content: await readFile(join(workspace, 'old-service/handler.js'), 'utf8') }, 'write')
  await run({ input: '*** Begin Patch\n*** Delete File: old-service/handler.js\n*** End Patch' }, 'apply_patch')
  step = await run({ action: 'next' })
  step = await report()
  const manifestPath = step.upstream.find(item => item.stage === '2.6').files.find(path => path.endsWith('source-manifest.json'))
  const manifest = JSON.parse(await readFile(join(workspace, manifestPath), 'utf8'))
  assert.deepEqual(manifest.files, [{ path: 'old-service/handler.js', operation: 'deleted' },
    { path: 'td-oper-mcp/internal/handler.js', operation: 'created' }])
  const verification = await run(step.tools.run_verification)
  assert.equal(verification.verification[0].outcome, 'passed', JSON.stringify(verification.verification))
  step = await run({ action: 'next' })
  assert.equal(step.stage, '2.7')
  const last = { ...step.nextCall, summary: '迁移验收完成。', release: { applications: [['td-oper-mcp', '迁移', '功能', '', '']], configReview: [['td-oper-mcp', 'internal/handler.js', '无', '无']] } }
  assert.equal((await run(last)).kind, 'done')
  assert.equal((await run(last)).replayed, true)
  assert.equal(answers.length, 0)
  // 在真实宿主中重放重复事件，确认原场景和最小用例均从失败变为通过。
  await writeFile(join(workspace, 'refund.js'), 'module.exports = events => events.length\n')
  answers.push('开始')
  await run({ action: 'start', assessment: assessment('bugfix'), route: 'bugfix', title: '重复返券', request: '双端取消订单只应返券一次。' })
  step = await lightTriage('已定位订单服务。')
  assert.equal(step.stage, '2.5')
  const replay = events => "node -e \"require('node:assert').equal(require('./refund')(" + events + "), 1)\""
  step = await report({ implementation: { ...testGaps, scope: '订单返券', paths: ['refund.js'], diagnosis: { kind: 'functional', originalCheckId: 'both' },
    reproductionCheckId: 'twice', checks: [
      { id: 'twice', acceptance: observable, target: '最小重放', command: replay('[1,1]') },
      { id: 'both', target: '双端重复投递', command: replay('[1,1,1]') },
    ] } })
  for (const checkId of ['both', 'twice']) {
    assert.equal(step.preferredCall.checkId, checkId)
    const red = await run(step.preferredCall)
    assert.equal(red.verification[0].outcome, 'failed')
    assert.match(red.verification[0].output.stderr.text, /AssertionError/)
    step = await run({ action: 'next' })
  }
  const ranked = await run({ ...step.preferredCall, diagnosis: { phase: 'hypotheses', symptomMatched: true,
    original: '双端共投递三次', minimal: '重复投递两次', expected: '只返一次', observed: '两次重放触发两次返券',
    hypotheses: [{ cause: '按事件条数计算', prediction: '重复两次返回二' },
      { cause: '仅三次以上触发', prediction: '重复两次返回一' }, { cause: '固定返回二', prediction: '重复三次也返回二' }] } })
  const diagnosed = await run({ ...ranked.stageCalls.record_diagnosis, diagnosis: { phase: 'observations',
    observations: [{ probe: '读取计数逻辑', result: '直接返回数组长度', verdict: 'confirmed' },
      { probe: '重复两次', result: '实际为二', verdict: 'excluded' },
      { probe: '重复三次', result: '实际为三', verdict: 'excluded' }], rootCause: '计数前缺少去重' } })
  await run({ ...diagnosed.stageCalls.begin_fix, reason: '重复事件未去重，两项重放均失败。' })
  await run({ file_path: 'refund.js', content: 'module.exports = events => new Set(events).size' }, 'write')
  step = await run({ action: 'next' })
  step = await report()
  for (const checkId of ['twice', 'both']) {
    assert.equal(step.preferredCall.checkId, checkId)
    const green = await run(step.preferredCall)
    assert.equal(green.verification[0].outcome, 'passed')
    step = await run({ action: 'next' })
  }
  step = await report({ release: last.release, test: { diagnosis: { cleanup: '未使用探针', regression: '两项重放修复前失败、修复后通过', prevention: '保留重复事件断言' } } })
  assert.equal(step.kind, 'done', JSON.stringify(step))
  assert.equal(step.artifacts.length, 4)
  assert.ok(step.artifacts.some(file => file.path.endsWith('/阶段评审记录.md')))
  assert.equal(answers.length, 0)
  // 模拟开发者写入文件，红绿判断、命令和输出捕获均走真实宿主。
  const phases = []
  subagents.startActivation = async ({ label, prompt, cwd }) => {
    const done = structured => ({ result: Promise.resolve({ stopReason: 'completed', structured }) })
    if (label.startsWith('评审')) return done({ findings: [] })
    const { cycle } = JSON.parse(prompt[0].text.split('\n').at(-1))
    phases.push(cycle.phase + cycle.check.id)
    const i = Number(cycle.check.id.at(-1))
    if (cycle.phase === 'red') {
      await writeFile(join(cwd, cycle.check.testPath),
        `require('node:assert').equal(require('./query')(${i}), ${i}, 'order-${i}')`)
    } else await writeFile(join(cwd, 'query.js'), `module.exports = id => id <= ${i} ? id : -1`)
    return done({ outcome: 'completed', summary: '完成当前订单断言或实现。' })
  }
  await writeFile(join(workspace, 'query.js'), 'module.exports = () => -1')
  answers.push('开始')
  await run({ action: 'start', assessment: assessment('express'), route: 'express', title: '查询订单', request: '逐项实现查询。' })
  step = await lightTriage('已核对订单查询入口。')
  const queryQuestion = { id: 'Q1', question: '无权访问时拒绝查询吗？', recommendation: '是，遵守订单权限约束。' }
  await run({ ...step.tools.record_decisions, decisions: [queryQuestion] })
  step = await run({ action: 'next' })
  assert.deepEqual(step.interview.ready, ['Q1'])
  answers.push('是，拒绝查询')
  const reply = await run({ questions: [{ id: 'Q1', question: queryQuestion.question,
    options: [{ label: '是，拒绝查询', description: queryQuestion.recommendation }] }] }, 'ask_user_question')
  await run({ ...step.tools.record_decisions, decisions: [{ id: 'Q1', answer: reply.answers[0].selected[0] }] })
  step = await run({ action: 'next' })
  assert.deepEqual(step.interview.confirmed, ['Q1'])
  assert.equal(step.nextCall.implementation.tdd, true)
  step = await report({ implementation: { scope: '订单查询', checks: [
    ...observable.map((item, i) => ({ id: 'case' + i, target: item, acceptance: [item], seam: '订单查询接口',
      expected: '需求样例 ' + i, mockSource: '真实模块', testPath: 'case' + i + '.js', redSignal: 'order-' + i,
      command: 'node case' + i + '.js' })),
    { id: 'suite', kind: 'suite', target: '运行全部订单用例', command: 'node case0.js && node case1.js' },
  ], typecheckGap: '纯 JavaScript 工程未配置类型检查' } })
  const wave = await run(step.preferredCall)
  assert.deepEqual(phases, ['redcase0', 'greencase0', 'redcase1', 'greencase1'], JSON.stringify(wave.unitWave))
  await run(wave.stageCalls.integrate_units)
  step = await run({ action: 'next' })
  step = await report()
  assert.equal(step.stage, '2.7')
  const runs = await run(step.tools.run_verification)
  assert.deepEqual(runs.verification.map(item => item.outcome), ['passed', 'passed', 'passed'])
  step = await run({ action: 'next' })
  step = await report({ release: last.release, test: { outcome: 'passed' } })
  assert.equal(step.kind, 'done', JSON.stringify(step))
  assert.equal(step.artifacts.length, 4)
  assert.equal(answers.length, 0)
  answers.push('开始', '升级')
  const quick = await run({ action: 'start', assessment: assessment('express'), route: 'express', title: '订单导出', request: '增加订单导出。' })
  step = await lightTriage('已核对导出入口。')
  const upgraded = await run({ ...step.tools.upgrade_route, reason: '需新增跨系统契约' })
  assert.equal(upgraded.route, 'feature')
  assert.equal(upgraded.id, quick.id)
  assert.equal(upgraded.intentDirectory, quick.intentDirectory)
  assert.equal((await run({ action: 'next' })).stage, '1.2')
  assert.equal(answers.length, 0)
  const pause = { ...request, id: 'pause-before-queue', content: [{ type: 'text', text: '/pause' }] }
  await ctx.waterfall(agent, 'agent/pre-step', { agent, signal, messages: [pause] },
    async () => ({ kind: 'enter', messages: [pause] }))
  const mixed = await run({ action: 'next', request: '修复登录异常并调整订单样式' })
  answers.push('确认队列')
  const firstQueued = await run({ ...mixed.queueCall, queue: [
    { title: '修复登录', request: '修复登录异常', route: 'bugfix', assessment: assessment('bugfix'), dependsOn: [] },
    { title: '订单样式', request: '调整订单样式', route: 'express', assessment: assessment('express'), dependsOn: [] },
  ] })
  const queued = await run(firstQueued.nextCall)
  assert.equal(queued.position, 1)
  const switched = await run({ ...queued.blockCall, reason: '等待用户提供复现样本' })
  assert.equal(switched.kind, 'queue_next')
  assert.equal((await run(switched.nextCall)).position, 2)
  assert.equal(answers.length, 0)
  // 独立执行期间不暴露主队列调度，终止后也不自动恢复。
  const stageInput = (id, text) => {
    const message = { ...request, id, content: [{ type: 'text', text }] }
    return ctx.waterfall(agent, 'agent/pre-step', { agent, signal, messages: [message] },
      async () => ({ kind: 'enter', messages: [message] }))
  }
  const started = await stageInput('single', '/td-aidlc-requirements-analysis 重新确认订单状态')
  assert.match(started.messages.at(-1).content[0].text, /single_started/)
  await mkdir(join(workspace, 'aidlc/knowledge/product'), { recursive: true })
  await writeFile(join(workspace, 'aidlc/knowledge/product/订单.md'), '---\nstages: [requirements-analysis]\napplies_when: 涉及订单\n---\n订单状态验收细则')
  const selection = await run({ action: 'next' })
  assert.equal(selection.kind, 'select_knowledge')
  assert.doesNotMatch(JSON.stringify(selection), /订单状态验收细则/)
  const single = await run({ ...selection.nextCall, knowledgeChoices: selection.nextCall.knowledgeChoices.map(choice =>
    ({ ...choice, reason: '订单状态属于本次需求' })) })
  assert.equal(single.single.stage, '1.3')
  assert.equal(single.blockCall, undefined)
  const injected = await continueStep()
  const instructions = injected.messages.at(-1).content[0].text
  assert.match(instructions, /订单状态验收细则/)
  assert.match(instructions, /protocols\/interview/)
  assert.doesNotMatch(instructions, /operations\/queue|protocols\/coding/)
  const stopped = await stageInput('stop-single', '/pause')
  assert.match(stopped.messages.at(-1).content[0].text, /"cancelled":true/)
  const resumeGuide = await stageInput('resume-main', '继续主任务')
  assert.ok(resumeGuide.messages.at(-1).content[0].text.includes(single.taskId))
  assert.equal((await run({ action: 'status' })).active, null)
  console.log(`DSH ${useProgram ? 'PTC' : '原生'} 工具管线、独立阶段与指引、任务队列、只读架构体检、阶段目录直写、问答、经验读取、阶段检查、发布计划落盘与 TDD 逐项红绿验证通过`)
} finally {
  await ctx.fiber.dispose()
  await rm(dir, { recursive: true, force: true })
}
