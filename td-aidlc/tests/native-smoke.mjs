import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as plugin from '../index.js'
import { fixtureDocuments, fixtureImplementation } from './fixtures.js'

const harnessRoot = new URL('../../../deepseek-harness/', import.meta.url)
const requireFromDsh = createRequire(new URL('apps/cli/package.json', harnessRoot))
const localPackages = {
  '@deepseek-ai/dsh-user-questions': 'packages/interaction/user-questions/lib/index.js',
  '@deepseek-ai/dsh-ptc-runtime': 'packages/ptc-runtime/ptc-runtime/lib/index.js',
  '@deepseek-ai/dsh-subprocess-local': 'packages/subprocess/subprocess-local/lib/index.js',
  '@deepseek-ai/dsh-sandbox-local': 'packages/sandbox/sandbox-local/lib/index.js',
  '@deepseek-ai/dsh-bash-sandbox': 'packages/shell/bash-sandbox/lib/index.js',
}
const load = name => Object.hasOwn(localPackages, name)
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
  ctx.provide('profileContext', { dir: join(dir, 'profile'), installAnchor: fileURLToPath(new URL('apps/cli/package.json', harnessRoot)) })
  ctx.provide('workingDirectory', { ensure: async () => workspace, get: () => workspace })
  await ctx.plugin((await load('@deepseek-ai/dsh-subprocess-local')).default)
  ctx.provide('sandboxPolicy', { defaultMode: 'workspace-write', resolve: () => ({ mode: 'workspace-write', workspaceRoot: workspace }) })
  await ctx.plugin((await load('@deepseek-ai/dsh-sandbox-local')).default)
  await ctx.plugin((await load('@deepseek-ai/dsh-bash-sandbox')).default, { cwd: workspace })
  let sequence = 0
  const agent = { id: 'smoke-chat', ctx, session: { id: 'smoke-chat', header: {}, append: () => ({ seq: ++sequence }) } }
  ctx.provide('agents', { get: id => id === agent.id ? agent : undefined })
  await ctx.plugin(questions.default)
  ctx.on('user-questions/request', async ({ questions: [question] }) => {
    if (question.question.startsWith('暂停研发任务')) {
      assert.equal(question.intent?.kind, 'approval')
      assert.match(question.detail, /2\.7 构建与测试/)
    }
    return { answers: [{ id: question.id, selected: [answers.shift()] }] }
  }, { global: true })
  await ctx.plugin(await load('@deepseek-ai/dsh-tool-fs'), { readImage: false })
  await ctx.plugin(plugin)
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
  assert.equal((await run({ action: 'status' })).active, null)
  const learning = await run({ action: 'remember', learning: { topic: '测试约定', text: '登录修复保留超时回归。' } })
  assert.match(learning.notice, /aidlc\/memory\/project\.md/)
  const signal = new AbortController().signal
  const request = { id: 'human-command', role: 'user', source: { kind: 'user' },
    content: [{ type: 'text', text: '/bugfix 修复登录超时' }] }
  const preStep = await ctx.waterfall(agent, 'agent/pre-step', { agent, signal, messages: [request] },
    async () => ({ kind: 'enter', messages: [request] }))
  assert.equal(preStep.kind, 'enter')
  assert.equal(answers.length, 6)
  let task = (await run({ action: 'status' })).active
  assert.equal(task.route, 'bugfix')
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
  task = await run({ ...task.stageCalls.skip, reason: '没有存量代码。' })
  assert.equal(task.stageCalls.submit.stage, '1.3')
  const [draft, ...artifacts] = fixtureDocuments(task.stage)
  await run({ file_path: join(task.draftDirectory, draft.name), content: draft.content }, 'write')
  task = await run({ ...task.stageCalls.submit, summary: '验收规则已确认。',
    draftArtifacts: [draft.name], artifacts })
  assert.equal(task.stage.id, '2.5')
  const requirements = task.artifacts['1.3'].find(file => file.path.endsWith('/requirements.md')).path
  assert.match(await readFile(join(workspace, requirements), 'utf8'), /## 功能需求/)
  const submit = (stage, extra = {}) => run({
    action: 'submit', stage: stage.stage.id, revision: stage.revision, summary: '阶段已完成。',
    artifacts: fixtureDocuments(stage.stage),
    ...extra,
  })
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
  await run({ command: 'npm test', description: '检查未经批准的终端调用' }, 'bash', /run_verification/)
  assert.equal(commands.length, 0)
  const implementation = fixtureImplementation(task)
  await writeFile(join(workspace, 'generated.txt'), '原内容')
  implementation.paths.push('generated.txt')
  implementation.checks.push({ id: 'code-check', target: '代码检查', command: 'npm run check', timeoutMs: 5000 })
  const externalCommand = "printf '验证完成' > ../verification-external.txt"
  implementation.checks.push({ id: 'external-write', target: '外部写入审批', command: externalCommand })
  task = await submit(task, { implementation })
  const writer = { id: 'generate-text', command: 'printf approved > generated.txt && printf discarded > discarded.txt',
    cwd: '.', paths: ['generated.txt'] }
  await run({ command: writer.command, description: '检查未经批准的写入调用' }, 'bash', /amend_plan.*revision/s)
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
  task = await submit(task)
  assert.equal(task.stage.id, '2.7')
  assert.deepEqual(commands.map(call => call.command), ['npm run check'])
  assert.equal((await run({ action: 'status' })).active.testEvidence.length, 0)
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
  await run({ command: 'npm test', description: '拒绝暂停后仍拦截终端' }, 'bash', /run_verification/)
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
  task = await run({ ...task.stageCalls.submit, summary: '测试已验收。' })
  assert.equal(task.status, 'completed')
  assert.equal(answers.length, 0)
  assert.match(await readFile(join(workspace, task.artifacts['3.1'][0].path), 'utf8'), /发布计划/)
  console.log(`DSH ${useProgram ? 'PTC' : '原生'} 工具管线、草稿提交、问答、经验读取、阶段检查与发布计划落盘通过`)
} finally {
  await ctx.fiber.dispose()
  await rm(dir, { recursive: true, force: true })
}
