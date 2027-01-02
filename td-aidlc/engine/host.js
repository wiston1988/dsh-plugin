import { canChooseMode, chooseModeNotice, constructionMode } from './construction-mode.js'
import { summaryFile, summaryStatus, confirmSummary } from './summary-confirmation.js'
import { stageCommand, startSingle, finishSingle } from './single.js'
import { createTeamKnowledge, knowledgeScope } from './team-knowledge.js'
import { assignment, stageAssignment } from './catalog.js'
import { disclosureStatus } from './guidance-session.js'
import { workflowReference, guidanceContext, missingGuidance, riskTopics } from './disclosure.js'
import { arrayOf, checkEvidence, fulfillmentDocument, outputs } from './stage-inputs.js'
import { priorRiskGaps, recoverPlan, revisePlan, applyRevision, assessmentSchema, assessmentTemplate, compose, loadPresets, planText, savePreset } from './composer.js'
import { stageInstruction, createIntake, entryStep, requestCalls, resolveIntake, assertCurrent } from './intake.js'
import { newTask, prepareQueue, queueDetail, queueView, startNext } from './task-queue.js'
import { expressGraph, recordDecisions, requireDecisions } from './express-decisions.js'
import { isLightweight, directCoding, needsFixEvidence, prepareLightweight, requirementsDocument, changeDocument } from './lightweight.js'
import { architectureParameters, createArchitecture } from './architecture.js'
import { noTests, runCycles } from './red-green.js'
import { acceptanceFor, coverageReport, requireCycles, testingSummary, requiresTdd } from './testing.js'
import { artifactTemplate, directive, pageDirective, registerWorkflowSkills, stageSkill, reportCoordinates, reportKey, skill, submissionCorrection, workflowInstruction } from './orchestration.js'
import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { inspect } from 'node:util'
import { digest, WorkflowError } from './store.js'
import { createIntentStore } from './intent-store.js'
import { focusedReport, needsTriage, reverseFile, reverseModes, reverseStages, triageTemplate, triageResult, triageRule, triageStates } from './triage.js'
import { createCodeKb, identifyCodebase, scanScope } from './codekb.js'
import { configurationIssues, releaseFields, renderReleasePlan } from './release-plan.js'
import { allowsWriteCommandPath, canDispatchUnits, canUpgradeRoute, isVerificationStage, routeChoices, routeLabels, routes, editableDirectory, verificationRecovery,
  reproductionBlock, reproductionFor, reverseStage, singleAllowed, stageOf, stagesFor, taskView } from './workflow.js'
import { submissionFiles, writingFor } from './artifact-rules.js'
import { headings, requiredCoverage, submissionDocumentIssues, workUnits } from './artifact-checks.js'
import { approvalDetail, exploreInterfaces, readDecisions, validateSlices } from './engineering.js'
import { createReviewer, renderReview } from './reviewer.js'
import { createReadOnlyAgents, interviewFile, decisionGraph, questionDenial } from './requirements-interview.js'
import { createUnitExecution, overlaps, localFile, runFrontier, skippedDependency, unitScopes } from './unit-execution.js'
import { applicableChecks, describeChecks, evaluateChecks, qualityChecks, renderChecks } from './quality-checks.js'
import { learningDraft, observationTopics, readLearnings, saveLearning, stageMemory, stageMemoryPath, topics } from './learnings.js'
import { createDomainEdits, managedKnowledge, readDomainKnowledge, resolveKnowledgeActions,
  requirementBindings, taskKnowledge, validateUnitDomains } from './domain/index.js'
import { createForegroundRunner, readonlyBashTool } from './foreground.js'
import { approvalDigest, implementationPlan, isProjectPath, outcomeOf, resultsFor, sourceSnapshot, verificationSource } from './verification.js'
import { diagnosisReport, recordDiagnosis, reproductionIds } from './bug-diagnosis.js'
import { renderRepairLog, reopenForRepair, repairCandidate } from './test-repair.js'
import { runIsolatedWrite } from './write-command.js'
import { createPatchRecovery } from './patch-recovery.js'
import { refusalStore, recordCorrection } from './recovery.js'
import { artifactBashPlan, readonlyBashArgs } from './shell-policy.js'

export const name = 'td-aidlc'
export const inject = ['profileContext', 'workingDirectory', 'fs', 'tools', 'userQuestions', 'systemPrompt', 'skills']

const toolName = 'td_aidlc'
const readOnlyGuidance = '源码用 grep、glob、read，Git 状态和环境探查用 readonly_bash。'
const templateDirectory = join('aidlc', 'templates')
const testLabels = { passed: '通过', failed: '失败', unverified: '未验证' }
const ordinaryTools = new Set(['read', 'read_image', 'glob', 'grep', 'run_code', 'ask_user_question', 'update_plan', 'todo_write', 'readonly_bash',
  'structured_output', 'job_kill', 'job_list', 'job_output', toolName])
const changeTypes = ['dependency','scope','narrow','expand','behavior','acceptance','assumption','risk','evidence']
const actions = ['choose_construction_mode', 'confirm_summary', 'recover_change','signal_change', 'recompose', 'save_scope', 'next', 'intake', 'report', 'status', 'start', 'triage', 'block_task', 'architecture', 'rank_architecture', 'pause', 'resume', 'rewind', 'upgrade_route', 'submit', 'review', 'complete_unit',
  'dispatch_unit', 'dispatch_units', 'integrate_units', 'discard_unit_wave', 'discover_practices', 'note_memory', 'propose_learning', 'remember', 'check_codekb', 'analyze_reverse', 'run_verification',
  'read_verification_output', 'read_details', 'begin_fix', 'record_diagnosis', 'amend_plan', 'run_write_command', 'recover_verification', 'set_repair_mode',
  'record_decisions', 'retain_requirement_doc', 'explore_interfaces']
const description = '公司研发流程使用 td-aidlc 技能。/aidlc、要求改变预期行为、陈述已有功能失效或要求排查并处理时，先调用 td_aidlc({"action":"next"})，不要靠动词选路线。没有原文时按 triageCall 带入用户请求。活动任务中的新目标先判断归属。/architecture 只做架构体检，先调用 td_aidlc({"action":"architecture"})，可用 request 指定方向。实施、修复、继续研发任务时先加载该技能，首次调用 td_aidlc({"action":"next"})，按引擎返回的指令工作。普通问答和只读分析直接回答。'

const string = { type: 'string' }
const spec = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
const rowsSchema = { type: 'array', items: { type: 'array', items: string } }
const writeCommandsSchema = { description: '仅用于改写指定文件的命令，paths 须逐项匹配获批路径。构建和测试只填 checks。', type: 'array', items: spec({
  id: string, command: string, cwd: string, paths: { type: 'array', items: string },
}, ['id', 'command', 'paths']) }
const measurementFields = { attempts: { type: 'integer' }, failures: { type: 'integer' },
  workload: string, metric: string, value: { type: 'number' } }
const parameters = spec({
  action: { type: 'string', enum: actions, description: '阶段提交使用 nextCall 或 stageCalls.report，原样保留 reportId。submit 仅供旧调用兼容。' },
  ...architectureParameters(spec, string),
  points: { type: 'array', items: string, description: '生成前由用户逐项核对的摘要，每项一行。' },
  knowledgeId: string,
  knowledgeChoices: arrayOf(spec({ id: string, decision: { type: 'string', enum: ['include', 'exclude', 'uncertain'] }, reason: string }, ['id', 'decision', 'reason'])),
  disclosure: { type: 'boolean', description: '仅 status 使用，查看本会话最近一次指引披露和模型用量。' },
  reference: { type: 'boolean', description: '仅 status 使用，查询流程参考表及当前项目预设。' },
  requestId: { ...string, description: '分流请求编号，原样复制，不拼接或改写真人原文。' },
  fulfillments: arrayOf(spec({ from: string, output: string, detail: string }, ['from','output','detail'])),
  assessment: assessmentSchema(spec, string), scopeName: string,
  change: { type: 'string', enum: [...changeTypes,'covered','replan'] },
  reuse: assessmentSchema(spec, string).properties.reuse, excludedPaths: arrayOf(string),
  proposalId: { ...string, description: '已推荐方案的标识，原样复制。' },
  resolution: { type: 'string', enum: ['propose', 'compose', 'clarify', 'close', 'relate'] },
  relation: { type: 'string', enum: ['current', 'reshape', 'separate', 'unsure', 'consultation'] },
  question: string,
  reportId: { ...string, description: '提交产物时从 nextCall 原样复制。跳过可选阶段按 skipCall 传阶段和原因。' },
  outcome: { type: 'string', enum: ['submit', 'skip'], description: 'report 使用指令给出的结果类型。' },
  route: { type: 'string', enum: Object.keys(routes), description: 'start 时指定路线。bugfix 用于修复已知缺陷，express 用于需求明确的小范围改动，refactor 保持对外行为，feature 用于需要完整设计和交付流程的开发。' },
  title: string,
  request: { ...string, description: 'start 的任务原文。next 携带 request 时只预览需求分流，不改变活动任务。' },
  queue: { type: 'array', description: '混合需求用 start 或首次 triage 提交，按执行顺序列出，dependsOn 只引用从 1 开始的前序编号。', items: spec({
    title: string, request: string, assessment: assessmentSchema(spec, string), route: { type: 'string', enum: Object.keys(routes) },
    dependsOn: { type: 'array', items: { type: 'integer' } },
  }, ['title', 'request', 'route', 'dependsOn']) },
  triage: spec({
    category: { type: 'string', enum: ['bug', 'enhancement', 'refactor'] }, state: { type: 'string', enum: triageStates },
    mode: { type: 'string', enum: reverseModes }, existing: string, precedent: string, summary: string, question: string,
    disposition: { type: 'string', enum: ['implemented', 'rejected'] },
  }, ['category', 'state', 'existing', 'precedent', 'summary']),
  taskId: string,
  stage: { ...string, description: '跳过时传 skipCall 中的当前阶段编号；rewind 传目标阶段编号。' },
  revision: { type: 'integer', description: 'submit、run_verification、阶段观察、经验提议和工作单元使用当前任务的修订号。独立 remember 不传修订号。' },
  key: string, decisionId: string,
  decisions: { type: 'array', description: '快速路线 2.5 增量登记问题或原答，按题号更新。',
    items: spec({ id: string, question: string, recommendation: string, dependsOn: { type: 'array', items: string },
      condition: string, domainConflict: string, answer: string, obsolete: string, waiting: { type: 'boolean' } }, ['id']) },
  reason: { ...string, description: '跳过原因或 retain_requirement_doc 复核保留理由。' },
  fact: { ...string, description: '专项逆向的具体问题，或接口探索的调用方、约束、依赖和源码位置。' },
  collaborators: { type: 'boolean', description: '逆向时是否在开发扫描后启动架构综合子代理。' },
  summary: { ...string, description: '提交阶段结果必填。概括本阶段结论和证据，最多 6000 字符。' },
  scan: spec({ reposPath: { ...string, description: '仓库相对于工作区的路径。工作区本身是仓库时使用点号。' },
    paths: { type: 'array', items: string, description: '当前任务涉及的仓库相对路径，只有需要覆盖整个仓库时才填写点号。' } }, ['reposPath', 'paths']),
  unitId: { ...string, description: '功能开发进入代码生成后，当前工作单元编码完成时调用 complete_unit。提交单元编号以及改动和验证证据的 summary，再按依赖完成其余单元。' },
  learning: spec({ text: string, topic: { type: 'string', enum: topics } }, ['text', 'topic']),
  observation: spec({ text: string, topic: { type: 'string', enum: observationTopics } }, ['text', 'topic']),
  implementation: spec({
    risk: { ...string, description: '轻量任务涉及资金、权限、安全或表结构时填写风险和复核重点。' },
    tdd: { type: 'boolean', description: '快速路线默认开启 TDD，按检查顺序逐行为执行先红后绿。' },
    nonBehaviorReason: { ...string, description: '仅 express 非行为变更关闭 TDD 时，说明为何不改变可观察行为。' },
    typecheckGap: string, suiteGap: string,
    scope: { ...string, description: '实施范围，写明目标及主要项目、模块或目录。' },
    paths: { type: 'array', items: string, description: '可选的文件提示或并行交付范围。子仓库内的文件须带上子仓库目录前缀，与文件工具使用的路径一致。' },
    newPaths: { type: 'array', items: string, description: '从 paths 中列出所有拟新增的文件，无新增时传空数组。提供此字段后，插件会核对其余文件是否存在。' },
    unitPaths: { type: 'array', items: spec({ id: string, paths: { type: 'array', items: string } }, ['id', 'paths']),
      description: '仅在任务状态有待实施工作单元时填写，使用状态返回的单元编号和工作区相对文件路径。' },
    testRepairPaths: { type: 'array', items: string, description: '允许在测试阶段修改的构建脚本、测试文件和配置。必须包含在 paths。' },
    sourceRoots: { type: 'array', items: string, description: '多仓任务显式参与的仓库根，相对于工作区。省略时扫描整个工作区。' },
    generatedPaths: { type: 'array', items: string, description: '命令可生成且应从代码版本计算中排除的路径。' },
    diagnosis: spec({ kind: { type: 'string', enum: ['functional', 'intermittent', 'performance'] },
      originalCheckId: string, workload: string, metric: string }, ['kind', 'originalCheckId']),
    reproductionCheckId: { ...string, description: '缺陷修复时指定修复前复现的可执行检查编号，省略时取第一项可执行检查。' },
    writeCommands: writeCommandsSchema,
    checks: { type: 'array', items: spec({ id: string, target: string, command: string, cwd: string,
      timeoutMs: { type: 'integer' }, unitId: string, acceptance: { type: 'array', items: string },
      kind: { type: 'string', enum: ['behavior', 'regression', 'resource', 'build', 'typecheck', 'suite'], description: '新增或改变行为用 behavior，保留已有行为用 regression，渲染与资源用 resource。build、typecheck、suite 为独立全局命令，省略 acceptance 和 unitId。' }, seam: string, testPath: string, expected: string,
      redSignal: { ...string, description: '失败断言原样输出的单一标记，例如 HISTORY_MISSING。' }, mockSource: string }, ['id', 'target']),
      description: '本次必跑目标。command 缺省代表人工补验目标；工作单元必须有至少一个可执行目标。cwd 默认为工作区根。' },
  }, ['checks']),
  checkId: { ...string, description: 'run_verification 可指定当前阶段要重跑的目标，省略时执行适用命令。' },
  writeCommandId: { ...string, description: 'run_write_command 所用的获批写入命令编号。' },
  callId: { ...string, description: 'read_verification_output 使用验证结果中的调用编号。' },
  stream: { type: 'string', enum: ['stdout', 'stderr'], description: 'read_verification_output 要查看的输出流。' },
  offset: { type: 'integer', description: '分页续读使用上次返回的 nextOffset。' },
  section: { type: 'string', enum: ['decisions', 'artifacts', 'implementation', 'units', 'playbook', 'writing', 'expectedTraceability',
    'learnings', 'qualityChecks', 'testEvidence', 'diagnosis', 'tasks', 'stageCalls', 'receipt', 'requirementsInterview'], description: 'read_details 要读取的详情。' },
  amendment: spec({
    checks: { type: 'array', items: spec({ id: string, command: string, cwd: string, timeoutMs: { type: 'integer' } }, ['id']) },
    addPaths: { type: 'array', items: spec({ path: string, unitId: string, newFile: { type: 'boolean' },
      testRepair: { type: 'boolean' } }, ['path']) },
    generatedPaths: { type: 'array', items: string },
    writeCommands: writeCommandsSchema,
  }),
  automatic: { type: 'boolean', description: 'set_repair_mode 用于提议本任务允许或关闭自动回退，需真人确认。' },
  diagnosis: spec({
    phase: { type: 'string', enum: ['hypotheses', 'observations'] },
    original: string, minimal: string, expected: string, observed: string, symptomMatched: { type: 'boolean' },
    hypotheses: { type: 'array', items: spec({ cause: string, prediction: string }, ['cause', 'prediction']) },
    observations: { type: 'array', items: spec({ probe: string, result: string,
      verdict: { type: 'string', enum: ['confirmed', 'excluded', 'inconclusive'] } }, ['probe', 'result', 'verdict']) },
    rootCause: string, ...measurementFields,
  }, ['phase']),
  test: spec({
    diagnosis: spec({ cleanup: string, regression: string, prevention: string, ...measurementFields }),
    outcome: { type: 'string', enum: ['passed', 'unverified', 'failed'] }, followUp: string,
    acceptFailure: { type: 'boolean', description: '请求真人接受当前真实失败，随后进入测试结果验收。' },
    failure: spec({ category: { type: 'string', enum: ['code', 'test', 'configuration', 'environment', 'unknown'] },
      diagnosis: string, fix: string, impact: string, callId: string, units: { type: 'array', items: string } },
    ['category', 'diagnosis']),
  }),
  release: spec({ requirement: { ...string, description: '需求文档路径或链接。' },
    ...Object.fromEntries(Object.entries(releaseFields).map(([key, columns]) => [key, { ...rowsSchema, description: `每行依次填写：${columns.join('、')}。负责人和完成情况由模板留空。` }])) }),
}, ['action'])

function textIssue(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    return new WorkflowError(`${label}不能为空，长度应在 ${max} 字符以内。`)
  }
}

function required(value, label, max = 12_000) {
  const issue = textIssue(value, label, max)
  if (issue) throw issue
  return value.trim()
}

function sourceFor(workspace, implementation, signal, probeTag) {
  const tests = implementation.checks.flatMap(check => check.testPath ? [check.testPath] : [])
  return sourceSnapshot(workspace, implementation.generatedPaths, signal,
    { roots: implementation.sourceRoots, requiredPaths: [...implementation.paths, ...tests], probeTag })
}

async function sourceVersionFor(workspace, implementation, signal) {
  return (await sourceFor(workspace, implementation, signal)).version
}

function matchesArtifact(text, sha256) {
  return digest(text) === sha256 || digest(text.replace(/\r\n/g, '\n')) === sha256
}

function event(task, type, session, details = {}) {
  task.revision += 1
  const present = Object.fromEntries(Object.entries(details).filter(([, value]) => value !== undefined))
  task.history.push({ type, at: new Date().toISOString(), session, ...present })
}

function advance(task, session, details) {
  if (task.single) return finishSingle(task, session, details, event)
  event(task, '阶段完成', session, { stage: stageOf(task).id, ...details })
  task.index += 1
  while (task.retained?.includes(task.plan.stages[task.index])) {
    task.retained = task.retained.filter(id => id !== task.plan.stages[task.index])
    task.index += 1
  }
  delete task.pending
  if (!stageOf(task)) task.status = 'completed'
}

function recordTriage(task, session, triage) {
  task.triage = triage
  event(task, '需求分流', session, { triage })
  if (triage.state === 'ready-for-agent' && triage.mode === 'light' && task.route === 'feature' &&
      stageOf(task)?.id === '1.1' && stageOf(task).optional && !task.plan.mandatory.includes('1.1')) {
    advance(task, session, { skipped: true, reason: triage.summary })
  }
  if (['ready-for-human', 'wontfix'].includes(triage.state)) {
    task.status = 'paused'
  }
}

function view(state, session) {
  const available = Object.values(state.tasks)
  const queues = available.filter(item => item.queuePlan).map(item => queueView(state, item.id))
  const active = available.find(task => task.status === 'active')
  return {
    ...(queues.length && { queues }),
    ...(state.isolatedTasks.length && { isolatedTasks: state.isolatedTasks }),
    active: active?.owner === session ? taskView(active) : null,
    tasks: available.map(task => {
      const stage = stageOf(task)
      return {
        id: task.id, title: task.title, route: task.route, status: task.status,
        ...(task.queueId && { queueId: task.queueId }),
        stage: stage?.id ?? null,
        stageName: stage?.name ?? null, inThisChat: task.owner === session,
      }
    }),
  }
}

function assertSubmissionState(task, args) {
  if (args.taskId !== undefined && args.taskId !== task.id) {
    throw new WorkflowError('提交的任务与当前对话的任务不一致，请先查询 status。')
  }
  const stage = stageOf(task)
  if (args.stage !== stage.id) {
    const current = `当前为 ${stage.id} ${stage.name}。`
    if (args.stage === '2.5' && ['2.6', '2.7', '3.1'].includes(stage.id)) {
      throw new WorkflowError(`${current}修改已批准的编码计划时，请先用 rewind 回退到 2.5，确认回退后用新的修订号提交。`)
    }
    throw new WorkflowError(`${current}请查询 status，使用当前阶段和修订号提交对应产物。`)
  }
  if (args.revision !== task.revision) {
    throw new WorkflowError(`${stage.id} ${stage.name}的当前修订号为 ${task.revision}。请查询 status 后用当前修订号重新提交。`)
  }
  if (task.pending) throw new WorkflowError('已有待验收的产物，请先处理当前确认。')
}

async function submissionInput(task, stage, args, readArtifact, cachedScan) {
  const issues = []
  const summaryIssue = textIssue(args.summary, '阶段说明（summary）', 6_000)
  if (summaryIssue) issues.push(summaryIssue)
  if (args.test && stage.id !== '2.7') issues.push(new WorkflowError('请在构建与测试阶段提交测试结论。'))
  if (args.implementation && stage.id !== '2.5') issues.push(new WorkflowError('只在编码计划阶段提交 implementation。'))
  if (!args.implementation && stage.id === '2.5') issues.push(new WorkflowError('编码计划必须提交 implementation，填写实施范围和验证目标。'))

  const files = submissionFiles(stage, task.route)
  const seen = new Set()
  const docs = []
  if (stage.id === '3.1') {
    if (args.artifacts?.length) issues.push(new WorkflowError('发布计划由插件按模板生成，请提交 release 字段。'))
    issues.push(...releaseIssues(args.release))
    return { docs, issues }
  }
  if (args.artifacts?.length) issues.push(new WorkflowError('请将产物直接写入 artifactDirectory，再提交阶段说明。'))
  for (const { name } of files) {
    try {
      const content = cachedScan ? cachedScan.docs.find(doc => doc.name === name)?.content : await readArtifact(name)
      if (content === undefined) continue
      seen.add(name)
      const issue = textIssue(content, name, 160_000)
      if (issue) issues.push(issue)
      else docs.push({ name, content, original: content })
    } catch (error) {
      if (!(error instanceof WorkflowError)) throw error
      issues.push(error)
    }
  }
  const missing = files.filter(file => file.required && !seen.has(file.name)).map(file => file.name)
  if (missing.length) issues.push(new WorkflowError(`缺少本阶段产物：${missing.join('、')}。`))
  return { docs, issues }
}

function assertSubmissionIssues(issues) {
  if (!issues.length) return
  if (issues.length === 1) throw issues[0]
  const messages = issues.map(issue => `- ${issue.message.replaceAll('\n', '\n  ')}`)
  throw new WorkflowError(`阶段提交有 ${issues.length} 项需要修正，请一并处理。\n${messages.join('\n')}`, {
    cause: new AggregateError(issues),
  })
}

async function artifactTarget(ctx, workspace, path, signal) {
  const root = await ctx.fs.resolve(workspace, { signal })
  const target = await ctx.fs.resolve(path, { cwd: workspace, signal })
  if (!ctx.fs.contains(root, target) || relative(workspace, ctx.fs.processPath(target)) !== path) {
    throw new WorkflowError('流程产物必须写在此工作区的原始路径内，请检查目录是否被替换为符号链接。')
  }
  return target
}

async function verifyArtifacts(ctx, workspace, files, signal) {
  for (const file of files) {
    const target = await artifactTarget(ctx, workspace, file.path, signal)
    const stat = await ctx.fs.stat(target, signal)
    if (stat?.type !== 'file' || !matchesArtifact(await ctx.fs.readText(target, signal), file.sha256)) {
      throw new WorkflowError(`产物 ${file.path} 已变更或缺失，请回退对应阶段并重新提交。`)
    }
  }
}

async function archiveRevision(ctx, workspace, task, reopen, exec) {
  const archive = []
  const policy = ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session })
  for (const id of reopen) {
    const files = task.artifacts[id] ?? (stageOf(task).id === id ? task.pending?.files : null) ?? []
    for (const file of files) {
      const source = await artifactTarget(ctx, workspace, file.path, exec.signal)
      if (!await ctx.fs.stat(source, exec.signal)) {
        archive.push({ original: file.path, missing: true, approvedSha256: file.sha256 })
        continue
      }
      regularFileInfo(workspace, file.path)
      const text = await ctx.fs.readText(source, exec.signal)
      const path = join('aidlc','intents',task.intentDirectory,'archive',String(task.revision),id,basename(file.path))
      const target = await artifactTarget(ctx, workspace, path, exec.signal)
      regularFileInfo(workspace, path)
      if (await ctx.fs.stat(target, exec.signal)) {
        if (text !== await ctx.fs.readText(target, exec.signal)) throw new WorkflowError('归档路径已有不同内容：' + path)
      } else await ctx.fs.writeText(target, text, { kind: 'createIfAbsent' }, exec.signal, policy)
      archive.push({ path, original: file.path, sha256: digest(text), approvedSha256: file.sha256 })
    }
  }
  return archive
}

// 保留用户正文，只替换插件标记内的派生记录。
function generatedSection(doc, body) {
  const start = '<!-- td-aidlc:generated -->'
  const end = '<!-- /td-aidlc:generated -->'
  const from = doc.content.indexOf(start)
  const to = doc.content.indexOf(end)
  const block = start + '\n' + body + '\n' + end
  if (from === -1 && to === -1) {
    doc.content = doc.content.trimEnd() + '\n\n' + block + '\n'
    return
  }
  if (from < 0 || to < from) throw new WorkflowError(doc.name + ' 的自动记录标记不完整，请核对。')
  doc.content = doc.content.slice(0, from) + block + doc.content.slice(to + end.length)
}

async function changedArtifacts(ctx, workspace, task, signal) {
  const stage = stageOf(task)
  const folder = join('aidlc', 'intents', task.intentDirectory, stage.directory)
  const files = new Map(task.pending.files.map(file => [file.path, file.sha256]))
  for (const { name } of submissionFiles(stage, task.route)) {
    const path = join(folder, name)
    if (!files.has(path)) files.set(path, null)
  }
  const changed = []
  for (const [path, hash] of files) {
    const info = regularFileInfo(workspace, path)
    if (!info && !hash) continue
    const target = await artifactTarget(ctx, workspace, path, signal)
    if (!info || !hash || !matchesArtifact(await ctx.fs.readText(target, signal), hash)) {
      changed.push(path)
    }
  }
  return changed
}

async function writeArtifacts(ctx, workspace, task, docs, exec) {
  const stage = stageOf(task)
  const folder = join('aidlc', 'intents', task.intentDirectory, stage.directory)
  const files = []
  const policy = ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session })
  for (const doc of docs) {
    const content = doc.content.replace(/\r\n/g, '\n')
    const sha256 = digest(content)
    const path = join(folder, doc.name)
    const target = await artifactTarget(ctx, workspace, path, exec.signal)
    regularFileInfo(workspace, path)
    const stat = await ctx.fs.stat(target, exec.signal)
    if (stat === undefined && doc.original !== undefined) throw new WorkflowError(path + ' 在评审期间被删除，请重新提交。')
    if (stat === undefined) {
      await ctx.fs.writeText(target, content, { kind: 'createIfAbsent' }, exec.signal, policy)
    } else {
      const existing = await ctx.fs.readText(target, exec.signal)
      if (doc.original !== undefined && existing !== doc.original) {
        throw new WorkflowError(path + ' 在评审期间已变化，请重新提交。')
      }
      if (!matchesArtifact(existing, sha256)) {
        await ctx.fs.writeText(target, content, { kind: 'replaceIfVersion', version: stat.version }, exec.signal, policy)
      }
    }
    files.push({ path, sha256 })
  }
  return files
}

function releaseIssues(release) {
  const issues = []
  for (const [key, columns] of Object.entries(releaseFields)) {
    for (const [index, row] of (release?.[key] ?? []).entries()) {
      const field = `release.${key}[${index}]`
      if (row.length !== columns.length) issues.push(new WorkflowError(`发布计划字段 ${field} 需要 ${columns.length} 列。`))
      if (row.some(value => value.length > 4_000)) {
        issues.push(new WorkflowError(`发布计划字段 ${field} 有超长内容，请引用项目文档。`))
      }
    }
  }
  if (!issues.length) issues.push(...configurationIssues(release).map(message => new WorkflowError(message)))
  return issues
}

function destinations({ name, arguments: args }) {
  if (name === 'apply_patch') {
    if (typeof args?.input !== 'string') return []
    // 补丁解析器在部分状态下接受缩进的文件头。保守地校验每一个可能的目标，并保留路径开头的空格。
    return args.input.split(/\r?\n/u).flatMap(line => {
      const header = /^\p{White_Space}*\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/u
        .exec(line.replace(/\p{White_Space}+$/u, ''))
      return header ? [header[1]] : []
    })
  }
  if (['write', 'edit'].includes(name)) return typeof args?.file_path === 'string' ? [args.file_path] : []
  if (name === 'str_replace_editor' && args?.command !== 'view') return typeof args?.path === 'string' ? [args.path] : []
  return []
}

function shellDenial(task, args) {
  const command = typeof args?.command === 'string' ? args.command.trim() : ''
  const artifactDirectory = editableDirectory(task, stageOf(task))
  if (artifactDirectory && /^mkdir\s/u.test(command ?? '') && command.includes(artifactDirectory)) {
    return `阶段产物用 write 写入 ${artifactDirectory} 下的模板文件，宿主会创建父目录。完成后调用 report。`
  }
  const next = '\n下一步：td_aidlc({"action":"next"})。按返回的阶段指令处理，获得授权后再判断该命令是否适用。'
  if (task.pending) return '当前有待确认的阶段产物，先处理审批。' + next
  if (artifactDirectory && (command.includes(artifactDirectory) || typeof args?.workdir === 'string' && args.workdir.includes(artifactDirectory))) {
    return '阶段产物请先用 read 读取，再用 edit 或 apply_patch 修改 ' + artifactDirectory + ' 下的模板文件。此命令无法限定到允许修改的文件。只读探查可用 readonly_bash。'
  }
  if (/^(?:npm|pnpm|yarn|go|cargo|mvn|gradle|pytest|make)\b/u.test(command)) {
    return '当前阶段未授权直接运行构建或测试。请在编码计划中登记验证目标，获批后用 run_verification 执行。' + next
  }
  return '当前阶段未授权执行该 Bash 操作，无法确认它只读或只修改当前文档。查询请用 readonly_bash，修改文档请用 edit，修改源码需先确认编码计划。' + next
}

function approvedPath(workspace, path) {
  const target = resolve(workspace, path)
  let existing = target
  while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing)
  if (lstatSync(existing).isSymbolicLink() || realpathSync(existing) !== existing) {
    throw new WorkflowError(`批准路径 ${path} 不能经过符号链接。`)
  }
  return target
}

function verifyImplementationPaths(workspace, task, implementation, previouslyApproved = [], issues) {
  const { paths, newPaths, checks } = implementation
  const writes = [...paths, ...(implementation.writeCommands ?? []).flatMap(command => command.paths),
    ...checks.map(check => check.testPath).filter(Boolean)]
  for (const path of writes) if (task.excludedPaths?.length && overlaps([path], task.excludedPaths)) {
    throw new WorkflowError('编码计划包含用户已排除的范围：' + path)
  }
  const roots = [...new Set([task.scanRepoPath ?? task.codebaseScan?.reposPath, ...checks.map(check => check.cwd)].filter(isProjectPath))]
  const problems = []
  function checkedPath(path) {
    try {
      return approvedPath(workspace, path)
    } catch (error) {
      if (!(error instanceof WorkflowError) || !issues) throw error
      issues.push(error)
      return null
    }
  }
  for (const { id, cwd } of [...checks, ...(implementation.writeCommands ?? [])]) {
    if (cwd === '.' || !isProjectPath(cwd)) continue
    const path = checkedPath(cwd)
    if (!path) continue
    const entry = lstatSync(path, { throwIfNoEntry: false })
    if (!entry?.isDirectory() && (entry || !implementation.scope && !newPaths?.some(file => file.startsWith(cwd + '/')))) {
      problems.push(`${id} 的执行目录 ${cwd} 不存在或不是普通目录。`)
    }
  }
  for (const path of paths) {
    const target = checkedPath(path)
    if (!target) continue
    const entry = lstatSync(target, { throwIfNoEntry: false })
    if (entry?.isFile() || entry?.isDirectory() && implementation.scope) continue
    if (entry) {
      problems.push(`${path} 指向的目标不是文件。`)
      continue
    }
    if (newPaths?.includes(path) || previouslyApproved.includes(path)) continue
    const candidates = roots.filter(root => !path.startsWith(`${root}/`)).map(root => `${root}/${path}`)
      .filter(candidate => {
        if (!isProjectPath(candidate)) return false
        const file = resolve(workspace, candidate)
        return lstatSync(file, { throwIfNoEntry: false })?.isFile() && realpathSync(file) === file
      })
    if (candidates.length) {
      problems.push(`${path} 在工作区根下不存在。找到对应文件：${candidates.join('、')}。请核对后填写完整的工作区相对路径。`)
    } else if (newPaths) {
      problems.push(`${path} 在工作区内不存在。请核对修改或删除的路径；如果是新增文件，请将它列入 implementation.newPaths。`)
    }
  }
  if (issues) issues.push(...problems.map(message => new WorkflowError(message)))
  else if (problems.length) throw new WorkflowError(`编码计划文件范围需要修正。\n${problems.join('\n')}`)
}

function workflowDestination(path, cwd) {
  const [root, area, intent] = relative(cwd, resolve(cwd, path)).split(sep)
  if (root !== 'aidlc') return undefined
  if (area === 'codekb' || area === 'scopes') return { managed: true }
  if (area === 'intents' && intent) return { intent }
}

function regularFileInfo(workspace, path) {
  const target = approvedPath(workspace, path)
  const info = lstatSync(target, { throwIfNoEntry: false })
  if (info && (!info.isFile() || info.nlink !== 1)) {
    throw new WorkflowError(`产物 ${path} 必须是普通文件，且不能是硬链接。`)
  }
  return info
}

export function apply(ctx) {
  if (!isAbsolute(ctx.profileContext.dir)) throw new WorkflowError('DSH 配置目录必须是绝对路径。')
  registerWorkflowSkills(ctx.skills)
  const guidance = new WeakMap()
  const store = createIntentStore(ctx.profileContext.dir, ctx.logger)
  const codekb = createCodeKb(ctx, artifactTarget)
  const reviewer = createReviewer(ctx, recoveryQuestion)
  const readonlyTool = readonlyBashTool(ctx)
  const readonlyCalls = new WeakMap()
  const artifactCalls = new WeakMap()
  const patchCalls = new WeakMap()
  const patches = createPatchRecovery(ctx)
  const readOnlyAgents = createReadOnlyAgents(ctx)
  const architecture = createArchitecture(ctx, { domainSnapshot, codekb, research: readOnlyAgents, required, approvedPath, regularFileInfo })
  const requests = createIntake(ctx)
  const architectureSessions = new WeakSet()
  const firstCall = '研发请求请先调用 td_aidlc({"action":"next"})，按返回指令分流。'
  const beforeStart = '研发请求分流期间只能只读查证。请按 td_aidlc({"action":"next"}) 的指令启动任务，获准后再实施。'
  const isolated = '当前会话的任务状态异常，已隔离。请通过 td_aidlc 的 status 查看 isolatedTasks，恢复原件后再继续。'
  const unitExecution = createUnitExecution(ctx, artifactTarget, destinations)
  // 子代理创建时先收窄工具声明。宿主的程序入口由其自身提供，实际调用仍须经过执行守卫。
  ctx.on('agent/created', ({ agent }) => {
    const id = agent.session.id
    const allowed = reviewer.allowedTools(id) ?? readOnlyAgents.allowedTools(id) ?? unitExecution.allowedTools(id)
    if (!allowed) return
    try {
      const inherited = ctx.tools.getAll(agent).map(tool => tool.name)
      const names = new Set([...inherited, 'bash', 'send_message', 'ask_user_question', 'write', 'edit', 'apply_patch',
        'str_replace_editor', 'readonly_bash', 'td_aidlc', 'spawn_agent', 'wait_agent', 'update_plan'])
      agent.ctx.tools.restrict({ deny: [...names].filter(name => name !== 'run_code' && !allowed.has(name)) })
    } catch (error) {
      ctx.logger.warn('收窄子代理工具列表失败，保留执行守卫\n%s', error.stack)
    }
  }, { global: true })
  const foreground = createForegroundRunner(ctx)
  let parseYaml
  if (ctx.profileContext.installAnchor) {
    try {
      parseYaml = createRequire(ctx.profileContext.installAnchor)('js-yaml').load
    } catch (error) {
      ctx.logger.warn('研发流程无法加载 YAML 解析器，仍可使用 JSON 数据块\n%s', error instanceof Error ? error.stack : String(error))
    }
  }
  const teamKnowledge = createTeamKnowledge(parseYaml)
  const busy = new Set()
  const writes = new Map()
  const stageOnly = new WeakSet()
  const domainEdits = createDomainEdits(ctx, { store, busy, event, ask, parseYaml, domainSnapshot, artifactTarget, regularFileInfo, readDecisionSource })
  // 拒绝按操作和目标计数。修订号、参数和中间查询均不改变目标。
  const refusals = refusalStore(ctx)
  function targetKey(task, outcome) {
    return [task.id, task.stage?.id ?? stageOf(task)?.id, outcome].join(':')
  }
  // 评审退修按阶段计轮次。预检失败、查询和修改稿件均不增加评审轮次。
  function reviewKey(task) {
    return targetKey(task, 'review') + ':' + (task.single?.id ?? 'main')
  }
  function held(task, outcome) {
    const rounds = outcome === 'submit' && refusals.get(reviewKey(task))
    const refusal = rounds?.count === 2 ? rounds : refusals.get(targetKey(task, outcome))
    if (refusal?.count !== 2) return
    const label = outcome === 'skip' ? '跳过' : '提交'
    const recheckable = outcome === 'submit' && refusal.codes.length > 0 &&
      refusal.codes.every(code => ['plan_field', 'artifact_invalid', 'missing_artifact'].includes(code))
    const notice = recheckable ? refusal.reason + '请修改对应字段或文件后直接重报。未修正时停止重复提交。' : `${refusal.reason}本次${label}已暂停，文档和审批状态不变。发送“继续${label}”可重新校验。`
    return { kind: 'waiting', reason: 'refusal_limit', outcome, refusals: refusal.rounds ?? 2, repeatedIssues: refusal.repeated,
      notice, ...(recheckable && { recheckable: true }),
      recovery: { interaction: recheckable ? 'agent' : 'user', notice, options: ['继续' + label, '暂停任务'], codes: refusal.codes } }
  }
  function stageDirective(snapshot, args) {
    const task = snapshot.active
    const holds = {}
    if (task) {
      for (const outcome of ['submit', 'skip']) {
        const hold = held(task, outcome)
        if (hold?.recheckable && task.stageCalls.report) hold.recovery.retry = task.stageCalls.report
        if (hold) holds[outcome] = hold
      }
    }
    if (task?.queueId) task.queue = snapshot.queues.find(item => item.id === task.queueId)
    const recovery = task && !holds.submit && refusals.get(targetKey(task, 'submit'))?.recovery
    return directive(snapshot, args, holds, recovery)
  }
  function correction(report, result, session) {
    const { task, outcome } = report
    const key = targetKey(task, outcome)
    const previous = refusals.get(key)
    const { record, recovery, plan } = recordCorrection(previous, report, result)
    const { issueKeys, ...feedback } = result
    refusals.set(key, record)
    const { issues, checks, details, errorCode } = compactReceipt(feedback, session)
    const view = taskView(task)
    view.writing = report.writing ?? view.writing
    view.expectedTraceability = report.expectedTraceability
    const names = new Set(recovery.remedies.flatMap(item => ['missing_artifact', 'artifact_invalid'].includes(item.code)
      ? item.target.replace(/。$/u, '').split('、') : []))
    if (names.size) {
      const templates = view.writing.filter(file => names.has(file.name)).map(({ name }) =>
        ({ name, content: artifactTemplate(name, view) }))
      if (Buffer.byteLength(JSON.stringify(templates)) < 12000) recovery.templates = templates
      else recovery.templateCall = { action: 'next' }
    }
    const revision = result.revision ?? task.revision
    const stage = stageOf(task).id
    const retry = revision === report.revision && taskView(task).stageCalls?.[outcome]
    let nextCall = { action: 'next' }
    if (retry) {
      nextCall = outcome === 'skip' ? retry : { action: 'report', reportId: [task.id, stage, revision, outcome].join(':') }
    }
    if (plan && retry && record.count === 1 && Buffer.byteLength(JSON.stringify([plan, report.input.summary])) < 16000) {
      nextCall = { ...nextCall, summary: report.input.summary, implementation: plan }
      recovery.readyToRetry = true
    }
    if (recovery.remedies.some(item => item.code === 'stage_prerequisite')) nextCall = { action: 'next' }
    if (recovery.interaction === 'user') return { taskId: task.id, stage, revision, committed: false, issues, recovery,
      kind: 'waiting', reason: 'decision', notice: recovery.notice }
    const hold = held(task, outcome)
    if (hold?.recheckable) Object.assign(hold.recovery, { remedies: recovery.remedies, templates: recovery.templates, retry: nextCall })
    return { taskId: task.id, stage, revision, committed: result.committed === true, issues, recovery,
      ...(checks && { checks }), ...(details && { details }), ...(errorCode && { errorCode }),
      ...(hold ?? { kind: 'correct', refusals: record.count, nextCall }) }
  }
  const lifetime = new AbortController()
  const receipts = new Map()
  const receiptLimit = 24_000

  function compactReceipt(value, session) {
    if (Buffer.byteLength(JSON.stringify(value)) <= receiptLimit) return value
    const callId = randomUUID()
    receipts.set(callId, { session, value })
    if (receipts.size > 20) receipts.delete(receipts.keys().next().value)
    const budgetText = (value, length) => typeof value === 'string' ? value.slice(0, length) : value
    function brief(task) {
      const result = {}
      for (const key of ['id', 'title', 'route', 'status', 'revision', 'intentDirectory', 'artifactDirectory', 'decision',
        'kind', 'confirmed', 'leadDelivered', 'reason', 'queueId', 'codingFailure', 'missingFields', 'nextCall', 'committed', 'errorCode', 'memoryPath', 'constructionMode', 'automaticRepair', 'readyUnits', 'dependencyBlock', 'reproduction', 'nextActions', 'readTools', 'approvedWriteCommandIds', 'mode']) {
        if (task[key] !== undefined) result[key] = task[key]
      }
      for (const key of ['notice', 'error', 'upstreamIssue']) {
        if (task[key] !== undefined) result[key] = budgetText(task[key], 550)
      }
      if (task.summaryConfirmation) {
        const { file, confirmed, ready, decision } = task.summaryConfirmation
        result.summaryConfirmation = { file, confirmed, ready, decision }
      }
      if (task.stage !== undefined) result.stage = task.stage
      if (task.stageCalls) result.instructions = { action: 'next' }
      if (task.writing) result.writing = task.writing.map(({ name, required, headings }) => ({ name, required, headings }))
      for (const [key, limit] of Object.entries({ playbook: 2300, expectedTraceability: 1100,
        changedPaths: 3500, takeover: 1200, diagnosis: 4000, implementation: 3000, repair: 3500, testRisk: 1800, unitScopes: 1200, unitWave: 1200 })) {
        if (task[key] !== undefined && Buffer.byteLength(JSON.stringify(task[key])) <= limit) result[key] = task[key]
      }
      if (Array.isArray(task.units)) result.units = task.units.slice(0, 24).map(({ id, name, title, dependsOn, completion, skipped }) =>
        ({ id, name, title, dependsOn, ...(skipped && { skipped }), ...(completion === undefined ? {} : { completion: budgetText(completion, 150) }) }))
      if (task.artifacts !== undefined) {
        result.artifacts = Buffer.byteLength(JSON.stringify(task.artifacts)) <= 3700 ? task.artifacts
          : Object.fromEntries(Object.entries(task.artifacts).filter(([stage]) => ['2.5', '2.6', '2.7', '3.1', task.stage?.id].includes(stage)))
      }
      if (task.decisions) result.decisions = task.decisions.slice(-42).map(({ type, stage, approval, source }) =>
        ({ type, stage, approval, source }))
      if (task.pending !== undefined) result.pending = task.pending && { outcome: task.pending.outcome }
      if (task.stageCalls) result.stageCalls = Object.fromEntries(Object.entries(task.stageCalls).map(([key, call]) => {
        return [key, Buffer.byteLength(JSON.stringify(call)) <= 850 ? call
          : { action: call.action, stage: call.stage, revision: call.revision, taskId: call.taskId, reportId: call.reportId }]
      }))
      if (task.isolatedTasks) result.isolatedTasks = task.isolatedTasks.slice(0, 4)
      if (task.issues) result.issues = task.issues.slice(0, 4).map(issue => budgetText(issue, 250))
      for (const key of ['verification', 'testEvidence', 'checks']) {
        if (!Array.isArray(task[key])) continue
        result[key] = task[key].slice(0, 8).map(({ id, outcome, callId, initialCallId, exitCode, cause, detail, output }) =>
          ({ id, outcome, callId, initialCallId, exitCode, cause, detail: budgetText(detail, 125),
            ...(output ? { output: Object.fromEntries(Object.entries(output).map(([stream, content]) => [
              stream, { ...content, text: content.text.slice(-320), previewTruncated: content.previewTruncated || content.text.length > 320 },
            ])) } : {}) }))
      }
      return result
    }
    const briefValue = { ...brief(value), ...(value.active === undefined ? {} : {
      active: value.active && brief(value.active), tasks: value.tasks?.slice(0, 4),
    }), details: { action: 'read_details', section: 'receipt', callId } }
    const active = briefValue.active ?? briefValue
    for (const key of ['artifacts', 'playbook', 'decisions', 'implementation', 'repair', 'units', 'nextActions', 'writing']) {
      if (Buffer.byteLength(JSON.stringify(briefValue)) <= receiptLimit) break
      delete active[key]
    }
    return JSON.parse(JSON.stringify(briefValue))
  }

  async function readDetails(workspace, state, session, args, exec) {
    const offset = args.offset ?? 0
    if (!Number.isSafeInteger(offset) || offset < 0) throw new WorkflowError('分页偏移量必须为非负整数。')
    let value
    if (args.section === 'receipt') {
      const receipt = receipts.get(args.callId)
      if (!receipt || receipt.session !== session) throw new WorkflowError('回执详情已过期，请查询 status 或读取任务详情。')
      value = receipt.value
    } else if (args.section === 'tasks') {
      value = view(state, session).tasks
    } else {
      const task = args.taskId ? state.tasks[args.taskId] : Object.values(state.tasks).find(item => item.owner === session && item.status === 'active')
      if (!task || task.owner !== session) throw new WorkflowError('当前对话没有可读取的研发任务。')
      const snapshot = ['writing', 'expectedTraceability', 'learnings', 'qualityChecks', 'testEvidence', 'diagnosis'].includes(args.section)
        && task.status === 'active' ? (await status(workspace, state, session, exec)).active : taskView(task)
      if (!snapshot || !Object.hasOwn(snapshot, args.section)) throw new WorkflowError('当前任务没有该详情。')
      value = snapshot[args.section]
    }
    const body = JSON.stringify(value, null, 2)
    if (offset > body.length) throw new WorkflowError('分页偏移量超出详情长度。')
    const text = body.slice(offset, offset + 2800)
    const nextOffset = offset + text.length
    return { section: args.section, offset, text, nextOffset: nextOffset < body.length ? nextOffset : null }
  }

  async function upstreamDocuments(workspace, task, signal) {
    const content = new Map()
    for (const [stage, files] of Object.entries(task.artifacts)) {
      // 当前阶段的失败报告可继续修改，仅核验上游产物。
      if (stage === stageOf(task)?.id) continue
      for (const file of files) {
        const name = file.path.split(/[\\/]/).at(-1)
        if (stage === '1.3' && name === 'requirements-analysis-questions.md') {
          await verifyArtifacts(ctx, workspace, [file], signal)
          continue
        }
        if (!name.endsWith('.md') || name.endsWith('-questions.md')) continue
        const target = await artifactTarget(ctx, workspace, file.path, signal)
        const stat = await ctx.fs.stat(target, signal)
        if (stat?.type !== 'file') throw new WorkflowError(`上游产物 ${file.path} 缺失，请回退并重新提交。`)
        const text = await ctx.fs.readText(target, signal)
        if (!matchesArtifact(text, file.sha256)) throw new WorkflowError(`上游产物 ${file.path} 已变更，请回退并重新提交。`)
        content.set(name, text)
      }
    }
    return content
  }

  async function phaseReport(workspace, task, phase, exec, skippedCurrent) {
    const registered = Object.values(task.artifacts).flat()
    await verifyArtifacts(ctx, workspace, registered, exec.signal)
    const skipped = stagesFor(task).slice(0, task.index).flatMap(stage => {
      const completion = task.history.findLast(event => event.type === '阶段完成' && event.stage === stage.id)
      return completion?.skipped ? [`- ${stage.id} ${stage.name}：${completion.reason}`] : []
    })
    if (skippedCurrent) {
      const stage = stageOf(task)
      skipped.push(`- ${stage.id} ${stage.name}：${skippedCurrent}`)
    }
    const risk = task.testRisk
    const name = `phase-check-${phase}.md`
    const label = phase === 'inception' ? '启动与设计 → 构建' : '构建 → 部署运维'
    return {
      name,
      content: [
        `# 阶段边界验证：${label}`,
        '',
        risk ? '结论：风险已由用户接受，适用的联调仍未验证。' : '结论：当前已登记产物的摘要校验通过。',
        `已核对 ${registered.length} 个上游文件，阶段提交时已校验适用的章节、结构和追溯规则。`,
        '',
        '## 跳过的阶段',
        ...(skipped.length ? skipped : ['无。']),
        '',
        '## 已接受的测试风险',
        ...(risk ? [risk.summary, `发布前补验：${risk.followUp}`] : ['无。']),
        '',
      ].join('\n'),
    }
  }

  async function writingRules(workspace, task, stage, signal) {
    const rules = writingFor(stage, task.route)
    for (const rule of rules) {
      if (!rule.name.endsWith('.md')) continue
      const file = join(templateDirectory, rule.name)
      const target = await artifactTarget(ctx, workspace, file, signal)
      const stat = await ctx.fs.stat(target, signal)
      if (stat === undefined) continue
      if (stat.type !== 'file' || (stat.size ?? 0) > 160_000) throw new WorkflowError(`模板 ${file} 必须是小于 160 KB 的文本文件。`)
      const text = await ctx.fs.readText(target, signal)
      const sections = headings(text)
      if (!sections.length) throw new WorkflowError(`模板 ${file} 至少需要一个二级标题。`)
      rule.headings = rule.name === interviewFile ? [...new Set([...sections, ...rule.headings])] : sections
      rule.template = file
    }
    if (stage.depth === 'comprehensive') {
      for (const rule of rules) {
        if (rule.name.endsWith('.md') && !rule.name.endsWith('-questions.md') && rule.name !== interviewFile) {
          rule.headings = [...new Set([...rule.headings, '跨系统影响', '异常分支与验证依据'])]
        }
      }
    }
    return rules
  }

  function domainSnapshot(workspace, exec) {
    return readDomainKnowledge(ctx, (path, directory) => {
      if (directory) approvedPath(workspace, path)
      else regularFileInfo(workspace, path)
      return artifactTarget(ctx, workspace, path, exec.signal)
    }, exec.signal, parseYaml)
  }

  function summaryText(workspace, task, stage) {
    const file = summaryFile(task, stage)
    if (!file) return
    const path = join(editableDirectory(task, stage), file)
    const info = regularFileInfo(workspace, path)
    if (!info) return
    if (info.size > 640_000) throw new WorkflowError('问题文件过大，请精简后重新确认。')
    return readFileSync(join(workspace, path), 'utf8')
  }

  function summaryGate(workspace, task, stage) {
    const text = summaryText(workspace, task, stage)
    const status = summaryStatus(task, stage, text)
    if (status) return { ...status, ready: Boolean(text?.trim()) }
  }

  async function status(workspace, state, session, exec) {
    const snapshot = view(state, session)
    let task = snapshot.active
    if (!task?.stage) return snapshot
    const current = state.tasks[task.id]
    if (task.reproduction && task.reproduction.outcome !== 'pending') {
      task = snapshot.active = taskView(current, await sourceVersionFor(workspace, current.implementation, exec.signal))
    }
    const checkpoint = summaryGate(workspace, current, task.stage)
    if (checkpoint) task.summaryConfirmation = checkpoint
    task.learnings = (await readLearnings(ctx, artifactTarget, workspace, exec.signal)).slice(0, 30)
    const knowledge = await domainSnapshot(workspace, exec)
    let focus = current.request
    const bindings = [...(current.domainBindings ?? [])]
    if (task.stage.id === '1.3' && task.artifactDirectory && !task.pending) {
      const path = join(task.artifactDirectory, interviewFile)
      const text = regularFileInfo(workspace, path) ? await readDecisionSource(workspace, current, interviewFile, exec) : ''
      const graph = decisionGraph(text, current.request)
      const { knowledgeActions, references } = resolveKnowledgeActions(graph, current.history, knowledge)
      for (const ref of references) bindings.push(knowledge.terms.has(ref.key) ? { terms: [ref.key] } : { adrs: [ref.key] })
      task.interview = { ...graph.result, knowledgeActions }
      focus += '\n' + text
    }
    const selected = taskKnowledge(knowledge, current, undefined, { text: focus, bindings })
    task.projectKnowledge = selected.index
    if (selected.excerpts.length) task.domainEvidence = selected.excerpts
    if (task.stage.intake) return snapshot
    task.qualityChecks = describeChecks(await qualityChecks(ctx, artifactTarget, workspace, task.stage, exec.signal, parseYaml))
    if (['2.6', '2.7', '3.1'].includes(task.stage.id) && !current.implementation) {
      task.upstreamIssue = '缺少实施范围和验证目标，请回退到 2.5 补充。'
    }
    if (task.stage.id === '2.7' && current.diagnosis && !current.pending) {
      const source = await sourceVersionFor(workspace, current.implementation, exec.signal)
      task.testEvidence = resultsFor(current, source)
      for (const checkId of reproductionIds(current.implementation).reverse()) {
        const run = current.verification?.[checkId]
        if (run?.plan === current.planDigest && run.outcome === 'unverified') {
          const recovery = task.nextActions?.find(item => item.checkId === checkId)
          if (recovery) task.retestCall = recovery.read
          break
        }
        if (!run || run.source !== source || run.plan !== current.planDigest) {
          task.retestCall = { ...task.stageCalls.run_verification, checkId }
          break
        }
        if (run.outcome !== 'passed') break
      }
    } else if (task.stage.id === '2.7') {
      task.testEvidence = Object.values(current.verification ?? {})
    }
    if (task.stage.id === '2.7' && !task.pending && !task.retestCall && !task.nextActions?.length &&
      (isLightweight(current) || current.implementation?.checks.some(check => check.kind === 'suite' || check.kind === 'typecheck' || check.testPath))) {
      const source = await sourceVersionFor(workspace, current.implementation, exec.signal)
      task.testEvidence = resultsFor(current, source)
      if (task.testEvidence.some(run => run.command && run.outcome === 'unverified' && (!run.callId || run.current === false))) {
        task.retestCall = task.stageCalls.run_verification
      }
    }
    if (isLightweight(current)) {
      snapshot.active.writing = []
      return snapshot
    }
    task.writing = await writingRules(workspace, current, task.stage, exec.signal)
    // 回退与修复操作依然可用，状态查询会把上游错误一并交给 Agent。
    try {
      const upstream = await upstreamDocuments(workspace, current, exec.signal)
      if (task.stage.id === '2.5' && requiresTdd(upstream.get('team-practices.md') ?? '')) {
        task.stageCalls = taskView({ ...current, tddRequired: true }).stageCalls
      }
      task.expectedTraceability = requiredCoverage(task.stage.id, upstream)
    } catch (error) {
      exec.signal.throwIfAborted()
      ctx.logger.warn('读取上游产物失败\n%s', error instanceof Error ? error.stack : String(error))
      task.upstreamIssue = error instanceof WorkflowError ? error.message : '无法读取上游产物。'
    }
    return snapshot
  }

  function assertPlan(task) {
    const files = task.artifacts['2.5'] ?? []
    if (!task.implementation || !files.length || approvalDigest(task.implementation, files) !== task.planDigest) {
      throw new WorkflowError('没有当前版本的已批准编码计划，请回退至编码计划并重新确认。')
    }
    return files
  }

  async function verifyPlan(workspace, task, signal) {
    await verifyArtifacts(ctx, workspace, assertPlan(task), signal)
  }

  async function changedSourceFiles(workspace, task, snapshot, signal) {
    const reference = task.sourceBaseline
    const target = await artifactTarget(ctx, workspace, reference.path, signal)
    const contents = await ctx.fs.readText(target, signal)
    if (!matchesArtifact(contents, reference.sha256)) throw new WorkflowError('源码基线已变更，请核对编码计划。')
    const before = new Map(JSON.parse(contents))
    const after = new Map(snapshot.records)
    const files = []
    for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
      const old = before.get(path)
      const current = after.get(path)
      if (JSON.stringify(old) === JSON.stringify(current)) continue
      if (['仓库', '仓库缺失'].includes((current ?? old)[0])) continue
      const operation = !old ? 'created' : !current ? 'deleted' : 'modified'
      files.push({ path, operation })
    }
    return files
  }

  function refactorTests(workspace, task) {
    const paths = [...new Set(task.implementation.checks.map(c => c.testPath).filter(Boolean))]
    if (!paths.length) throw new WorkflowError('重构缺少行为基线测试。')
    return paths.map(path => {
      if (!regularFileInfo(workspace, path)) throw new WorkflowError('请先补齐重构特征测试 ' + path)
      return { path, sha256: digest(readFileSync(approvedPath(workspace, path))) }
    })
  }

  function assertRefactorTests(workspace, task) {
    if (task.route !== 'refactor') return
    const baseline = task.refactorBaseline
    if (!baseline || baseline.plan !== task.planDigest) throw new WorkflowError('请先用 run_verification 在原实现上建立通过的行为基线。')
    if (JSON.stringify(baseline.tests) !== JSON.stringify(refactorTests(workspace, task))) {
      throw new WorkflowError('重构基线测试发生变化，不能通过修改断言完成重构。请恢复已验证的测试。')
    }
  }

  async function changeManifest(workspace, task, snapshot, signal) {
    const files = await changedSourceFiles(workspace, task, snapshot, signal)
    return { name: 'source-manifest.json', content: JSON.stringify({ files }, null, 2) + '\n' }
  }

  async function verifyCommands(workspace, task, checks, exec, { askForEscalation = false } = {}) {
    const before = await sourceFor(workspace, task.implementation, exec.signal)
    const stage = stageOf(task).id
    const evidenceSource = check => verificationSource(task, before, check, stage)
    const baselineIds = reproductionFor(task) ? reproductionIds(task.implementation) : []
    task.verification ??= {}
    for (const check of checks) {
      if (!check.command) continue
      const directory = resolve(workspace, check.cwd)
      let run
      try {
        const cwd = await realpath(directory)
        if (cwd !== directory || !lstatSync(cwd).isDirectory()) {
          throw new WorkflowError(`验证目录 ${check.cwd} 必须是工作区内的普通目录。`)
        }
        const canRetry = askForEscalation ? async () => {
          await verifyPlan(workspace, task, exec.signal)
          return await sourceVersionFor(workspace, task.implementation, exec.signal) === before.version
            && await realpath(directory) === cwd && lstatSync(cwd).isDirectory()
        } : undefined
        run = await foreground.execute({ command: check.command, description: `研发验证 ${check.id}`,
          workdir: cwd, timeoutMs: check.timeoutMs }, exec, canRetry)
      } catch (error) {
        ctx.logger.warn('验证目录或命令不可用\n%s', error instanceof Error ? error.stack : String(error))
        exec.signal.throwIfAborted()
        run = { exitCode: null, detail: `验证目录 ${check.cwd} 不可用。` }
      }
      const after = await sourceVersionFor(workspace, task.implementation, exec.signal)
      const changed = after !== before.version
      const { approvalInterrupted, ...result } = run
      const empty = run.callId && run.exitCode === 0 && (check.acceptance || check.kind === 'suite') &&
        noTests.test(foreground.outputText(exec.agent, run.callId))
      const evidence = { id: check.id, target: check.target, command: check.command, cwd: check.cwd,
        ...result, plan: task.planDigest, source: evidenceSource(check),
        outcome: changed || empty || run.exitCode === null || ['sandbox', 'environment'].includes(run.cause) ? 'unverified'
          : run.exitCode === 0 ? 'passed' : 'failed',
        ...(empty && { cause: 'configuration', detail: '命令未执行测试，请核对测试入口和筛选条件。' }),
        ...(changed ? { cause: 'source_changed', detail: '验证命令修改了纳入校验的文件，结果不可用于验收。' } : {}) }
      if (baselineIds.includes(check.id)) delete task.diagnosis
      else if (evidence.outcome === 'failed') {
        task.requiredReruns = [...new Set([...(task.requiredReruns ?? []), check.id])]
      }
      task.verification[check.id] = evidence
      event(task, '执行验证', task.owner, { stage: stageOf(task).id, evidence })
      if (changed || approvalInterrupted) break
    }
    const snapshot = await sourceFor(workspace, task.implementation, exec.signal)
    return resultsFor(task, check => verificationSource(task, snapshot, check, stage), checks)
  }

  function withVerificationOutput(results, exec) {
    return results.map(result => {
      const output = foreground.preview(exec.agent, result.callId)
      return output ? { ...result, output } : result
    })
  }

  async function ask(exec, question, choices, detail, { id = randomUUID(), timeoutMs, intent } = {}) {
    const answer = await ctx.userQuestions.ask({
      agent: exec.agent, signal: exec.signal,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      questions: [{ id, header: '研发流程', question, ...(detail === undefined ? {} : { detail }),
        ...(intent === undefined ? {} : { intent }),
        options: choices.map(([label, description]) => ({ label, description })) }],
    })
    exec.signal.throwIfAborted()
    const item = answer.answers.find(entry => entry.id === id)
    if (item?.selected?.length !== 1 || !choices.some(([label]) => label === item.selected[0])) {
      return { choice: null, comment: item?.custom ?? '' }
    }
    return { choice: item.selected[0], comment: item.custom ?? '' }
  }

  async function readDecisionSource(workspace, task, name, exec) {
    const path = join(editableDirectory(task, stageOf(task)), name)
    const info = regularFileInfo(workspace, path)
    if (!info || info.size > 640_000) throw new WorkflowError('请先在当前阶段写入有效的决定依据文件。')
    const target = await artifactTarget(ctx, workspace, path, exec.signal)
    return ctx.fs.readText(target, exec.signal)
  }

  async function remember(workspace, learning, exec, origin, questionOptions) {
    const draft = learningDraft(learning)
    const scopes = [['为本项目保留', '本项目后续任务会读取。'], ['为团队保留', '写入团队经验目录，可随仓库同步。'], ['不保留', '返回对话。']]
    const answer = await ask(exec, '要把这条做法留给后续任务吗？', scopes, `${draft.topic}\n\n${draft.text}`, questionOptions)
    if (!answer.choice || answer.choice === '不保留') return { notice: '这条经验未保存。', decision: answer.choice }
    const scope = answer.choice === '为团队保留' ? 'team' : 'project'
    const saved = await saveLearning(ctx, artifactTarget, workspace, draft, scope, exec, origin)
    return { saved, scope, notice: `已保留经验：${saved.path}`, decision: answer.choice }
  }

  async function recoveryQuestion(exec, question, choices, detail) {
    try {
      const answer = await ask(exec, question, choices, detail, { timeoutMs: 10 * 60_000 })
      return { ...answer, decision: answer.choice ? 'answered' : 'unanswered' }
    } catch (error) {
      exec.signal.throwIfAborted()
      if (!['ASK_TIMED_OUT', 'ASK_CANCELLED'].includes(error?.code)) throw error
      ctx.logger.warn('流程确认已结束\n%s', error instanceof Error ? error.stack : String(error))
      return { choice: null, decision: error.code === 'ASK_TIMED_OUT' ? 'timed_out' : 'cancelled' }
    }
  }

  async function reviewWithRecovery(state, task, stage, docs, exec, evidence, selection = {}) {
    try {
      let snapshot
      const knowledge = await domainSnapshot(state.workspace, exec)
      if (selection.fingerprint && selection.fingerprint !== knowledge.fingerprint) throw new WorkflowError('领域资料已变化，请重新提交。')
      const projectKnowledge = taskKnowledge(knowledge, task, evidence.unit, selection)
      if (projectKnowledge.index.missing?.length) throw new WorkflowError('请恢复或复核缺失的领域引用：' + projectKnowledge.index.missing.join('、'))
      const engineering = ['2.5', '2.6', '2.7'].includes(stage.id)
        ? { testDecisions: task.testDecisions, units: task.units?.filter(unit => !evidence.unit || unit.id === evidence.unit)
          .map(({ id, delivery, acceptance, requirements, dependsOn, blockedReason, skipped }) =>
            ({ id, delivery, acceptance, requirements, dependsOn, blockedReason, skipped })) } : {}
      const review = await reviewer.review(stage, docs, exec, task, { ...evidence, ...engineering, projectKnowledge }, async content => {
        snapshot = await writeArtifacts(ctx, state.workspace, task, [
          { name: '评审输入-' + digest(content) + '.md', content },
        ], exec)
        return snapshot[0].path
      })
      if (snapshot) await verifyArtifacts(ctx, state.workspace, snapshot, exec.signal)
      if (review) {
        review.domainFingerprint = projectKnowledge.fingerprint
        if ((await domainSnapshot(state.workspace, exec)).fingerprint !== review.domainFingerprint) {
          throw new WorkflowError('评审期间领域资料已变化，请重新核对后提交。')
        }
      }
      if (review?.errors.length) {
        event(task, '独立评审异常处理', task.owner, { stage: stage.id, source: review.fingerprint, reason: review.errors, approval: review.state })
        store.commit(state, task)
      }
      return review
    } catch (error) {
      if (error.reviewDecision) {
        const { choice, fingerprint, errors } = error.reviewDecision
        if (choice === '暂停') task.status = 'paused'
        event(task, '独立评审未完成', task.owner, { stage: stage.id, source: fingerprint, reason: errors, approval: choice })
        store.commit(state, task)
      }
      throw error
    }
  }

  async function review(workspace, task, exec) {
    const stage = stageOf(task)
    const pending = task.pending
    if (!pending || !stage.gate) throw new WorkflowError('当前没有待确认的产物。')
    async function refreshApproval(changed) {
      const state = store.load(workspace)
      const current = state.tasks[task.id]
      if (current?.revision !== task.revision || current.owner !== task.owner || !current.pending) {
        throw new WorkflowError('审批已更新，请重新查询当前阶段。')
      }
      const reason = '待审批产物已变化，原审批失效：' + changed.join('、')
      invalidateChecks(state, current, reason)
      const result = await handle(workspace, {
        action: 'submit', taskId: task.id, stage: stage.id, revision: current.revision,
        summary: pending.summary, ...pending.inputs,
      }, { ...exec, report: undefined, approvalChange: reason })
      return { ...result, notice: [reason, result.notice].filter(Boolean).join('。') }
    }
    async function checksChanged() {
      if (pending.checksDigest === undefined) return false
      const configuration = await qualityChecks(ctx, artifactTarget, workspace, stage, exec.signal, parseYaml)
      return digest(JSON.stringify(configuration)) !== pending.checksDigest
    }
    let baseline
    async function staleSubmission() {
      if (pending.review?.domainFingerprint && pending.review.domainFingerprint !==
        (await domainSnapshot(workspace, exec)).fingerprint) {
        return '词表或 ADR 已变化，请按最新领域资料重新评审并提交。'
      }
      if (stage.id === '2.5') {
        if (!pending.implementation || !pending.source) return '请按当前规则重新提交编码计划。'
        baseline = await sourceFor(workspace, pending.implementation, exec.signal)
        if (pending.source !== baseline.version) {
          return '等待编码计划确认期间工作区已变更，请复核范围后重新提交计划。'
        }
      }
      if (stage.id === '2.7') {
        await verifyPlan(workspace, task, exec.signal)
        if (!pending.source || pending.plan !== task.planDigest
          || pending.source !== await sourceVersionFor(workspace, task.implementation, exec.signal)) {
          return '受检代码或编码计划已变化，请重新运行测试并提交。'
        }
      }
      return await checksChanged() ? '质量检查配置已变更，请重新提交本阶段并执行检查。' : null
    }
    function invalidateChecks(state, current, reason) {
      delete current.pending
      event(current, '待审批依据失效', current.owner, { stage: stage.id, files: pending.files, reason })
      store.commit(state, current)
      return { notice: reason, ...taskView(current) }
    }
    const stale = await staleSubmission()
    if (stale) {
      const state = store.load(workspace)
      const current = state.tasks[task.id]
      if (current?.revision !== task.revision || current.owner !== task.owner || current.status !== 'active') {
        throw new WorkflowError('任务状态已经变化，请查询当前状态。')
      }
      return invalidateChecks(state, current, stale)
    }
    const memoryPath = stageMemoryPath(task, stage)
    await stageMemory(ctx, artifactTarget, workspace, memoryPath, exec)
    const proposals = task.learningProposals ?? []
    for (const proposal of proposals) {
      const result = await remember(workspace, proposal, exec, { sourceTask: task.id, stage: proposal.stage }, { timeoutMs: 10 * 60_000 })
        .catch(error => {
          if (!['ASK_TIMED_OUT', 'ASK_CANCELLED'].includes(error?.code)) throw error
          ctx.logger.warn('阶段经验确认等待结束\n%s', error instanceof Error ? error.stack : String(error))
          return { decision: null }
        })
      if (!result.decision) return { notice: '阶段经验仍待确认，审批尚未开始。', ...taskView(task) }
      const state = store.load(workspace)
      const current = state.tasks[task.id]
      if (current?.revision !== task.revision || current.owner !== task.owner || current.status !== 'active') {
        throw new WorkflowError('确认经验期间任务已发生变化，请重新打开当前审批。')
      }
      current.learningProposals = current.learningProposals.filter(item => item.id !== proposal.id)
      event(current, result.saved ? '保存研发经验' : '不保留研发经验', current.owner,
        { stage: proposal.stage, approval: result.decision, scope: result.scope, path: result.saved?.path, id: proposal.id })
      store.commit(state, current)
      task = current
    }
    if (proposals.length) {
      const changedAfterLearning = await staleSubmission()
      if (changedAfterLearning) {
        const state = store.load(workspace)
        const current = state.tasks[task.id]
        if (current?.revision !== task.revision || current.owner !== task.owner || current.status !== 'active') {
          throw new WorkflowError('任务状态已经变化，请查询当前状态。')
        }
        return invalidateChecks(state, current, changedAfterLearning)
      }
    }
    const beforeQuestion = await changedArtifacts(ctx, workspace, task, exec.signal)
    if (beforeQuestion.length) return refreshApproval(beforeQuestion)
    const files = [...pending.files.map(file => file.path), memoryPath].map(path => {
      const destination = join(workspace, path).split(sep).map(encodeURIComponent).join('/')
      return `- [${basename(path)}](<${destination}>)`
    }).join('\n')
    const approve = pending.outcome === 'unverified' ? '接受未验证风险并继续'
      : pending.outcome === 'failed' ? '确认失败风险并继续' : '确认并继续'
    const choices = [[approve, pending.followUp ? '发布计划将记录此风险和补验要求。' : '推进到下一阶段。'],
      ['要求修改', '保留本次产物，重新完善当前阶段。'], ['稍后处理', '保留待确认状态。']]
    const auto = (!task.single || task.plan.stages.includes(stage.id)) && !task.plan.gates[stage.id] && (!pending.outcome || pending.outcome === 'passed') && !pending.checkNotices?.length
    const answer = auto ? { choice: '依据证据自动通过', comment: '' } : await ask(exec, `${task.title} · ${stage.id} ${stage.name}（${stage.gate}）`, choices,
      [exec.approvalChange, pending.summary, approvalDetail(stage.id, pending.decisions, task.units),
        stage.id === '2.7' && coverageReport(task, pending.evidence),
        pending.review ? `评审：${pending.review.state}，${pending.review.findings.length} 条建议。` : '',
        ...(pending.checkNotices ?? []), ...(pending.implementation ? [
          ...(pending.implementation.serialUnits ?? []).map(unit => unit.id + ' 改由开发子代理串行实施，原因是' + unit.reason),
          testingSummary(pending.implementation),
          '实施范围\n' + (pending.implementation.scope || pending.implementation.paths.join('\n') || '详见编码计划。'),
          ...(pending.implementation.newPaths === undefined ? [] : [
            '其中拟新增文件\n' + (pending.implementation.newPaths.join('\n') || '无。'),
          ]),
          '批准后按 DSH 会话权限执行，必要的关联修改在实施后汇总。',
          '不纳入代码版本计算的生成物\n' + (pending.implementation.generatedPaths.join('\n') || '无。'),
          '验证目标\n\n' + pending.implementation.checks.map(check =>
            `${check.id} ${check.target}（${check.cwd}）${check.unitId ? ' · ' + check.unitId : ''}\n\n` +
            (check.command ?? '人工补验').split('\n').map(line => '    ' + line).join('\n')).join('\n\n'),
          ...(pending.implementation.writeCommands?.map(command =>
            `拟批准写入命令 ${command.id}（${command.cwd}）\n${command.command}\n写入文件\n${command.paths.join('\n')}`) ?? []),
        ] : []), pending.followUp ? `发布前补验：${pending.followUp}` : '', files].filter(Boolean).join('\n\n'),
      { id: `td-aidlc-review:${randomUUID()}`, timeoutMs: 10 * 60_000 }).catch(error => {
      if (!['ASK_TIMED_OUT', 'ASK_CANCELLED'].includes(error?.code)) throw error
      ctx.logger.warn('阶段审批等待结束\n%s', error instanceof Error ? error.stack : String(error))
      return { choice: null, comment: '' }
    })
    if (answer.choice === null || answer.choice === '稍后处理') return { notice: '审批仍在等待。', ...taskView(task) }
    const state = store.load(workspace)
    const current = state.tasks[task.id]
    if (current.owner !== String(exec.agent.session.id) || current.status !== 'active' || current.revision !== task.revision) {
      throw new WorkflowError('审批等待期间任务已发生变化，请重新打开当前审批。')
    }
    if (answer.comment.trim()) current.learningCandidate = { text: answer.comment, stage: stage.id }
    if (answer.choice === '要求修改') {
      delete current.pending
      event(current, '要求修改', current.owner, { stage: stage.id, comment: answer.comment })
    } else {
      const changed = await staleSubmission()
      if (changed) return invalidateChecks(state, current, changed)
      const afterAnswer = await changedArtifacts(ctx, workspace, current, exec.signal)
      if (afterAnswer.length) return refreshApproval(afterAnswer)
      checkEvidence(workspace, current.plan)
      current.artifacts[stage.id] = pending.files
      if (stage.id === '1.3') {
        current.domainBindings = pending.domainBindings
        if (pending.decisions) current.testDecisions = pending.decisions
        for (const ref of pending.domainReferences ?? []) {
          event(current, '核对需求知识引用', current.owner, { stage: stage.id, operation: 'reference', ...ref })
        }
      }
      if (['unverified', 'failed'].includes(pending.outcome)) {
        current.testRisk = { outcome: pending.outcome, summary: pending.summary, followUp: pending.followUp,
          checks: pending.evidence.filter(run => run.outcome !== 'passed').map(({ id, target, outcome, callId }) => ({ id, target, outcome, callId })) }
      } else if (stage.id === '2.7') delete current.testRisk
      if (stage.id === '2.7') {
        delete current.repairInProgress
        current.acceptedVerification = { plan: pending.plan, source: pending.source, outcome: pending.outcome }
      }
      if (stage.id === '2.5') {
        const reference = stage.lightweight ? pending.files.find(file => file.path.endsWith('/source-baseline.json')) : (await writeArtifacts(ctx, workspace, current, [
          { name: 'source-baseline.json', content: JSON.stringify(baseline.records) },
        ], exec))[0]
        current.sourceBaseline = reference
        current.unitScopes = pending.scopes ?? []
        delete current.codingDone
        delete current.diagnosis
        delete current.cycles
        current.implementation = pending.implementation
        current.planDigest = approvalDigest(current.implementation, pending.files)
        delete current.verification
      }
      advance(current, current.owner, { approval: answer.choice, comment: answer.comment, files: pending.files,
        plan: current.planDigest, source: pending.source, outcome: pending.outcome, evidence: pending.evidence, followUp: pending.followUp })
    }
    exec.signal.throwIfAborted()
    store.commit(state, current)
    return taskView(current)
  }

  async function amendPlan(workspace, state, task, args, exec) {
    const stage = stageOf(task)
    if (task.route === 'refactor' && task.refactorBaseline) throw new WorkflowError('重构基线已冻结，变更检查范围需要重新编排。')
    if (!isVerificationStage(stage.id) || task.pending || task.unitWave || task.revision !== args.revision) {
      throw new WorkflowError('请在代码生成或构建与测试阶段使用当前修订，先处理待确认事项或并行批次。')
    }
    await verifyPlan(workspace, task, exec.signal)
    const previous = task.implementation
    const proposed = structuredClone(previous)
    const amendment = args.amendment ?? {}
    const reason = required(args.reason, '局部修订原因', 4000)
    const changedChecks = new Set()
    const changedUnits = new Set()
    for (const patch of amendment.checks ?? []) {
      const check = proposed.checks.find(item => item.id === patch.id)
      if (previous.tdd && check?.acceptance) throw new WorkflowError('修改 TDD 定向检查请回退到 2.5 重新确认并执行红绿循环。')
      if (!check || changedChecks.has(patch.id)) throw new WorkflowError('请为不同的现有验证目标各提交一组变更。')
      Object.assign(check, patch)
      changedChecks.add(check.id)
      if (check.unitId) changedUnits.add(check.unitId)
    }
    for (const file of amendment.addPaths ?? []) {
      if (!isProjectPath(file.path) || proposed.paths.includes(file.path) || (stage.id === '2.7' && !file.testRepair)) {
        throw new WorkflowError('请补批有效且尚未批准的文件。构建与测试阶段只可补批测试修复文件。')
      }
      if (task.units?.length) {
        const scope = proposed.unitPaths.find(unit => unit.id === file.unitId)
        if (!scope) throw new WorkflowError('补批的文件必须归属编码计划中的工作单元。')
        scope.paths.push(file.path)
        changedUnits.add(scope.id)
      } else if (file.unitId !== undefined) throw new WorkflowError('当前任务没有工作单元。')
      proposed.paths.push(file.path)
      if (file.newFile && proposed.newPaths === undefined) proposed.newPaths = []
      if (file.newFile) proposed.newPaths.push(file.path)
      if (file.testRepair) proposed.testRepairPaths.push(file.path)
    }
    if (amendment.generatedPaths !== undefined) proposed.generatedPaths = amendment.generatedPaths
    if (stage.lightweight && amendment.writeCommands?.length) throw new WorkflowError('请使用文件工具直接实施轻量改动。')
    if (amendment.writeCommands !== undefined) proposed.writeCommands = [...(proposed.writeCommands ?? []), ...amendment.writeCommands]
    const existing = proposed.unitPaths.filter(unit => unit.paths.some(path => !proposed.paths.includes(path)))
    if (existing.some(unit => changedUnits.has(unit.id))) {
      throw new WorkflowError('该单元的完整范围不在本次修复计划中，请为该单元发起定向回退。')
    }
    proposed.unitPaths = proposed.unitPaths.filter(unit => !existing.includes(unit))
    const units = (task.units ?? []).map(unit => ({ ...unit, completion: existing.some(item => item.id === unit.id) ? unit.completion : undefined }))
    const next = implementationPlan(proposed, { ...task, units }, [])
    if ((task.diagnosis || task.fixEvidence) && !reproductionFor(task) && reproductionIds(previous).some(id => changedChecks.has(id))) {
      throw new WorkflowError('修复后应按相同命令复测原场景和最小用例。若要更换检查，请回退到编码计划。')
    }
    if (previous.serialUnits) next.serialUnits = previous.serialUnits
    next.unitPaths.push(...existing)
    verifyImplementationPaths(workspace, task, next, previous.paths)
    if (JSON.stringify(previous) === JSON.stringify(next)) throw new WorkflowError('局部修订未改变编码计划。')
    const before = await sourceFor(workspace, previous, exec.signal)
    const after = await sourceFor(workspace, next, exec.signal)
    const differences = [...changedChecks].map(id => ({
      原配置: previous.checks.find(check => check.id === id), 新配置: next.checks.find(check => check.id === id),
    }))
    const answer = await recoveryQuestion(exec, '确认当前阶段的编码计划局部修订？',
      [['批准局部修订', '应用差异并留在当前阶段。'], ['留在当前阶段', '保留原验证计划。']],
      [reason, JSON.stringify({ 验证配置: differences, 补批文件: amendment.addPaths, 写入命令: amendment.writeCommands,
        生成物变更: amendment.generatedPaths === undefined ? undefined : [previous.generatedPaths, next.generatedPaths] }, null, 2)].join('\n\n'))
    if (answer.choice !== '批准局部修订') {
      event(task, '暂不修订编码计划', task.owner, { stage: stage.id, approval: answer.choice, decision: answer.decision, reason })
      store.commit(state, task)
      return { notice: '仍在当前阶段，可查看失败证据或重跑当前获批的目标。', decision: answer.decision, ...taskView(task) }
    }
    await verifyPlan(workspace, task, exec.signal)
    if (before.version !== await sourceVersionFor(workspace, previous, exec.signal)
      || after.version !== await sourceVersionFor(workspace, next, exec.signal)) {
      throw new WorkflowError('确认期间源码或范围配置发生变化，请重新提议局部修订。')
    }
    const oldDigest = task.planDigest
    const files = await writeArtifacts(ctx, workspace, task, [{ name: '编码计划修订.json',
      content: JSON.stringify({ reason, previous: oldDigest, amendment, implementation: next }, null, 2) + '\n' }], exec)
    task.artifacts['2.5'] = task.artifacts['2.5'].filter(file => file.path !== files[0].path).concat(files)
    const comparison = { ...task, implementation: next }
    task.planDigest = approvalDigest(next, task.artifacts['2.5'])
    task.verification = Object.fromEntries(Object.entries(task.verification ?? {}).filter(([id, run]) => {
      const oldCheck = previous.checks.find(check => check.id === id)
      const newCheck = next.checks.find(check => check.id === id)
      return oldCheck && newCheck && run.plan === oldDigest && JSON.stringify(oldCheck) === JSON.stringify(newCheck)
        && run.source === verificationSource(task, before, oldCheck, stage.id)
        && run.source === verificationSource(comparison, after, newCheck, stage.id)
    }).map(([id, run]) => [id, { ...run, plan: task.planDigest }]))
    if (reproductionFor(task)) delete task.diagnosis
    task.implementation = next
    if (stage.id === '2.6') {
      for (const unitId of changedUnits) {
        for (const unit of task.units ?? []) if (unit.dependsOn.includes(unitId)) changedUnits.add(unit.id)
      }
      for (const unit of task.units ?? []) if (changedUnits.has(unit.id)) {
        delete unit.completion
        delete unit.skipped
        delete unit.verification
      }
    }
    delete task.acceptedVerification
    event(task, '确认编码计划局部修订', task.owner,
      { stage: stage.id, approval: answer.choice, previousPlan: oldDigest, plan: task.planDigest, source: after.version, reason, files })
    store.commit(state, task)
    const approvedWriteCommandIds = (amendment.writeCommands ?? []).map(command => command.id.trim())
    return {
      notice: approvedWriteCommandIds.length ? '局部修订已批准。用本回执中的修订号和命令编号调用 run_write_command，再验证改动。'
        : '局部修订已批准，请在当前阶段重跑受影响的验证。',
      ...(approvedWriteCommandIds.length ? { approvedWriteCommandIds } : {}),
      ...taskView(task),
    }
  }

  async function reopenOrStay(workspace, state, task, repair, files, evidence, source, exec) {
    const stage = stageOf(task)
    const automatic = task.automaticRepair !== false && (task.repairs?.filter(attempt => attempt.automatic).length ?? 0) < 3
    const limit = task.automaticRepair !== false && !automatic ? '已用完 3 次自动回退。' : ''
    let choice = '已授权自动回退'
    if (!automatic) {
      const answer = await recoveryQuestion(exec, '按诊断重新打开代码生成阶段？',
        [['定向回退', '重新打开受影响的工作单元。'], ['留在当前阶段', '保留诊断和验证记录，可修订或重跑。']],
        [limit, repair.diagnosis, repair.fix, repair.impact, repair.units.join('、')].filter(Boolean).join('\n'))
      if (answer.choice !== '定向回退') {
        event(task, '保留当前验证阶段', task.owner, { stage: stage.id, approval: answer.choice, decision: answer.decision, id: repair.callId })
        store.commit(state, task)
        return { notice: limit + '仍在当前阶段，可在已授权范围内修复并重跑，或提交局部修订。',
          decision: answer.decision, ...taskView(task) }
      }
      choice = answer.choice
    }
    await verifyPlan(workspace, task, exec.signal)
    const snapshot = await sourceFor(workspace, task.implementation, exec.signal)
    if (source !== snapshot.version) {
      throw new WorkflowError('确认期间源码发生变化，请重新验证受影响目标。')
    }
    const landed = task.unitWave?.landed ? task.unitWave.items : []
    const preserved = []
    for (const item of landed) {
      const unit = task.units?.find(unit => unit.id === item.id)
      if (!unit || repair.units.includes(item.id)) continue
      const checks = task.implementation.checks.filter(check => check.unitId === item.id)
      const runs = resultsFor(task, check => verificationSource(task, snapshot, check, stage.id), checks)
      if (item.outcome === 'skipped') unit.skipped = true
      else {
        if (!runs.length || !runs.every(run => run?.outcome === 'passed' && run.plan === task.planDigest)) continue
        delete unit.skipped
      }
      unit.completion = item.summary
      unit.verification = unit.skipped ? [] : runs
      preserved.push(item)
    }
    const notice = reopenForRepair(task, stagesFor(task), repair, files, automatic)
    event(task, automatic ? '测试失败自动回退' : '测试失败确认回退', task.owner,
      { stage: '2.6', from: stage.id, units: repair.units, approval: choice, plan: evidence[0]?.plan,
        source, files, evidence, reason: repair.diagnosis })
    store.commit(state, task)
    await unitExecution.cleanup(workspace, preserved, exec.signal)
    return { notice, ...taskView(task) }
  }

  async function recoverVerification(workspace, state, task, args, exec) {
    const stage = stageOf(task)
    if (task.route === 'refactor' && task.refactorBaseline) throw new WorkflowError('重构基线已冻结，变更检查范围需要重新编排。')
    if (!isVerificationStage(stage.id) || task.pending || task.revision !== args.revision) {
      throw new WorkflowError('请在代码生成或构建与测试阶段使用当前修订处理验证失败。')
    }
    await verifyPlan(workspace, task, exec.signal)
    const failures = Object.values(task.verification ?? {}).filter(run => run.callId && run.outcome !== 'passed')
    const matching = failures.filter(run => (args.checkId === undefined || run.id === args.checkId)
      && (args.callId === undefined || run.callId === args.callId))
    const [run] = matching
    const check = matching.length === 1 && task.implementation.checks.find(entry => entry.id === run.id)
    if (!check?.command) return { kind: 'correct', id: task.id, revision: task.revision,
      issues: ['请选择仍未通过的验证目标，从 nextActions 复制读输出和恢复调用。'],
      nextActions: failures.map(failure => verificationRecovery(task, failure)) }
    const recovery = verificationRecovery(task, run)
    const failure = args.test?.failure
    if (!failure?.category || !failure.diagnosis?.trim()) return { kind: 'correct', id: task.id, revision: task.revision,
      issues: ['请读取实际失败输出，再填写 test.failure.category、test.failure.diagnosis 和处理措施 reason。'],
      nextCall: recovery.read, nextActions: [recovery] }
    const candidate = repairCandidate(task, { ...failure, callId: failure.callId ?? run.callId }, [run])
    if (['environment', 'configuration'].includes(candidate.category) || candidate.category === 'test' && !candidate.fix) {
      const id = digest(JSON.stringify([check.id, check.command, check.cwd]))
      const lastPassed = task.history.findLastIndex(entry => entry.type === '执行验证'
        && entry.evidence?.id === check.id && entry.evidence.outcome === 'passed')
      const attempts = task.history.slice(lastPassed + 1).filter(entry => entry.type === '当前阶段重试验证' && entry.id === id).length
      if (attempts >= 2) return { notice: '同一问题的阶段内重试已达两次，请修订计划或暂停。', ...taskView(task) }
      if (!args.reason?.trim()) return { notice: '处理环境或配置后，请填写实际采取的措施再重跑。', ...taskView(task) }
      event(task, '当前阶段重试验证', task.owner, { stage: stage.id, id, reason: args.reason, repair: candidate, callId: run.callId })
      store.commit(state, task)
      const verification = await verifyCommands(workspace, task, [check], exec)
      store.commit(state, task)
      return { ...taskView(task), verification: withVerificationOutput(verification, exec) }
    }
    if (!candidate.fix) return { notice: '仍在当前阶段。可继续查看证据，或暂停等待新的修复依据。', ...taskView(task) }
    if (reproductionFor(task)) throw new WorkflowError('首次派发前的失败不能触发定向回退，请按 next 完成复现并派发。')
    const snapshot = await sourceFor(workspace, task.implementation, exec.signal)
    if (run.plan !== task.planDigest || run.source !== verificationSource(task, snapshot, check, stage.id)) {
      throw new WorkflowError('失败证据已过期，请先重跑该目标。')
    }
    return reopenOrStay(workspace, state, task, candidate, task.artifacts[stage.id] ?? [], [run], snapshot.version, exec)
  }

  async function confirmQueue(state, args, exec, current) {
    if (current?.queueId || current?.history.some(item => item.type === '阶段完成') || args.reviewId !== undefined || args.candidateId !== undefined) {
      throw new WorkflowError('不能对队列成员重复拆分或替换架构体检确认。')
    }
    const session = String(exec.agent.session.id)
    const request = current?.request ?? required(args.request, '任务原文', 120_000)
    const plan = prepareQueue(args.queue, required, current, loadPresets(state.workspace), exec.intake?.scope ?? exec.intake?.route, state.workspace)
    const answer = await ask(exec, '按以下顺序启动任务队列？', [
      ['确认队列', '依赖满足后自动启动，保留各任务内部审批。'], ['调整拆分', '保留原请求，暂不执行。'],
    ], '原请求：' + request + '\n\n' + queueDetail(plan))
    if (answer.choice !== '确认队列') return { kind: 'waiting', reason: 'queue_confirmation',
      notice: '未启动队列，请先核对拆分范围、顺序和依赖。', ...view(state, session) }
    if (args.requestId) assertCurrent(requests, exec.agent.session, exec.intake)
    for (const row of plan) checkEvidence(state.workspace, row.plan)
    const first = current ?? newTask(plan[0], session)
    if (args.requestId) first.requestId = args.requestId
    if (current) {
      first.plan = plan[0].plan
      first.title = plan[0].title
      first.request = plan[0].request
      delete first.triage
    } else event(first, '启动任务', session, { source: '已确认的任务队列' })
    first.queueId = first.id
    first.queuePlan = plan
    first.queueRequest = request
    event(first, '确认任务队列', session, { approval: answer.choice, summary: queueDetail(plan) })
    store.commit(state, first)
    return { ...taskView(first), nextCall: { action: 'next' } }
  }

  async function switchRisk(state, task, exec) {
    if (!task.sourceBaseline) {
      if (task.implementation || task.routeUpgrade || task.history.some(item => item.stage === '2.6')) return '无法确认实施前的源码状态。'
      return
    }
    try {
      const snapshot = await sourceFor(state.workspace, task.implementation, exec.signal)
      const files = await changedSourceFiles(state.workspace, task, snapshot, exec.signal)
      if (files.length) return '发现 ' + files.length + ' 项未完成的源码变更：' + files.slice(0, 8).map(item => item.path).join('、')
    } catch (error) {
      ctx.logger.warn('核对切换任务前的源码变更失败\n%s', error.stack ?? String(error))
      exec.signal.throwIfAborted()
      return '无法核验当前源码与实施前基线的差异。'
    }
  }

  async function blockTask(state, task, reason, exec) {
    const session = task.owner
    const queue = queueView(state, task.queueId)
    const next = queue.items.find(item => item.status === 'ready')
    const risk = next && await switchRisk(state, task, exec)
    if (risk) {
      const answer = await ask(exec, '保留当前改动并切换到「' + next.title + '」？',
        [['切换', '保留修改并继续独立任务。'], ['留在当前任务', '暂不切换。']], reason + '\n' + risk)
      if (answer.choice !== '切换') return { kind: 'waiting', reason: 'queue_switch', committed: false,
        taskId: task.id, notice: '保留当前任务，未切换队列。' }
    }
    task.status = 'paused'
    task.blockedReason = reason
    event(task, '任务受阻', session, { reason, ...(risk && { approval: '切换', summary: risk }) })
    store.commit(state, task)
    return { ...taskView(task), notice: reason }
  }

  function resetStages(current, route, index, redoTriage = false) {
    delete current.retained
    delete current.backfill
    current.index = index
    delete current.pending
    delete current.testRisk
    const reset = new Set(route.slice(index).map(stage => stage.id))
    for (const id of reset) {
      delete current.artifacts[id]
      if (current.stageLeads) delete current.stageLeads[id]
      if (current.reverseReports) delete current.reverseReports[id]
    }
    if (reset.has('1.3')) {
      delete current.domainBindings
      delete current.testDecisions
    }
    if (reset.has('1.6')) delete current.units
    if (redoTriage || reset.has('1.1')) {
      delete current.expressDecisions
      delete current.triage
      delete current.codebaseScan
      delete current.scanRepoPath
      delete current.scanScope
    } else if (reset.has('2.6')) for (const unit of current.units ?? []) {
      delete unit.completion
      delete unit.skipped
      delete unit.verification
    }
    if (reset.has('2.5')) {
      delete current.refactorBaseline
      delete current.refactorStarted
      delete current.risk
      delete current.preparation
      if (isLightweight(current)) delete current.testDecisions
      delete current.sourceBaseline
      delete current.unitScopes
      delete current.implementation
      delete current.planDigest
      delete current.requiredReruns
    }
    delete current.verification
    delete current.acceptedVerification
    if (reset.has('2.6')) {
      delete current.implementationSource
      delete current.fixEvidence
      delete current.cycles
      delete current.diagnosis
      delete current.unitWave
      delete current.takeover
      delete current.codingDone
      delete current.codingFeedback
    }
    if (reset.has('2.7')) delete current.repairInProgress
  }

  // 独立执行不会继承或替换主任务审批。恢复后只保留仍可核验的前缀。
  async function recheckMain(workspace, task, exec) {
    const route = stagesFor(task)
    const { stage, run } = task.resumeCheck
    let notice
    for (const [index, step] of route.entries()) {
      if (index > task.index) break
      try {
        if (index < task.index) {
          await verifyArtifacts(ctx, workspace, task.artifacts[step.id] ?? [], exec.signal)
          if (step.id === '2.5') {
            await verifyPlan(workspace, task, exec.signal)
            if (task.sourceBaseline) await verifyArtifacts(ctx, workspace, [task.sourceBaseline], exec.signal)
          }
        }
        const source = step.id === '2.6' ? task.implementationSource ?? task.resumeCheck.source
          : step.id === '2.7' ? task.acceptedVerification?.source : undefined
        if (source && source !== await sourceVersionFor(workspace, task.implementation, exec.signal)) {
          throw new WorkflowError('源码与已提交的实施或验证依据不一致。')
        }
      } catch (error) {
        ctx.logger.warn('恢复主任务时核验审批依据失败\n%s', error instanceof Error ? error.stack : String(error))
        exec.signal.throwIfAborted()
        if (!(error instanceof WorkflowError)) throw error
        resetStages(task, route, index)
        notice = error.message + ' 已回到 ' + step.id + '，请重新提交并核验该阶段及后续审批。'
        break
      }
    }
    delete task.resumeCheck
    event(task, '恢复核验', task.owner, { run, stage, resumedStage: route[task.index].id, reason: notice })
    return notice
  }

  async function handle(workspace, args, exec, commandMessageId) {
    const session = String(exec.agent.session.id)
    const state = exec.entryState ?? store.load(workspace)
    const task = Object.values(state.tasks).find(item => item.status === 'active')
    const current = task?.owner === session ? task : null
    if (state.blockedOwners.has(session) && !['status', 'read_details'].includes(args.action)) {
      throw new WorkflowError(isolated)
    }
    const chat = exec.agent.session
    const book = requests.data(chat, workspace)
    const pending = book.open
    const preview = args.action === 'next' && (args.request !== undefined || args.requestId)
    const planning = current && !pending && !current.pending && (current.reassessment || current.recoveryChange || needsTriage(current))
    const choosing = args.knowledgeId !== undefined || args.knowledgeChoices !== undefined
    if (args.action === 'architecture' || preview || planning && args.action === 'next') {
      const operation = args.action === 'architecture' ? 'architecture' : preview ? 'preview'
        : current.reassessment ? 'recompose' : current.recoveryChange ? 'recovery' : 'triage'
      const inline = {
        architecture: task ? ['architect'] : ['architect', 'composer'],
        preview: pending?.intent === 'consultation' ? ['product'] : ['product', 'composer'],
        triage: ['product'], recompose: ['composer'], recovery: ['composer'],
      }[operation]
      const resume = operation === 'architecture' ? { action: 'architecture', request: args.request, scan: args.scan }
        : preview ? { action: 'next', ...(pending ? { requestId: pending.id } : { request: args.request }) } : { action: 'next' }
      const request = preview ? pending?.text ?? args.request : operation === 'architecture' ? args.request : current.request
      const scope = { operation, inline, roles: ['shared', ...inline], key: [operation, resume, request, current?.id, current?.revision] }
      const knowledge = teamKnowledge.resolve(workspace, chat, scope, args)
      if (knowledge.step) {
        const step = { ...knowledge.step, request, nextCall: { ...knowledge.step.nextCall, ...resume } }
        return pageDirective(step, args, {}, resume)
      }
      exec.team = knowledge.selected
    } else if (current && !pending && !current.pending && !planning &&
        !['pause', 'resume', 'single', 'end_single', 'status', 'read_details', 'read_verification_output',
          'rank_architecture', 'rewind', 'block_task', 'signal_change', 'remember'].includes(args.action)) {
      const stage = stageOf(current)
      const knowledge = teamKnowledge.resolve(workspace, chat, knowledgeScope(current, stage), args.action === 'next' ? args : {})
      if (knowledge.step) {
        if (args.action !== 'next') throw new WorkflowError('请先调用 next 核对团队指南的适用条件。')
        const header = { taskId: current.id, revision: current.revision }
        return pageDirective({ ...knowledge.step, ...header, request: current.request }, args, header)
      }
      exec.team = knowledge.selected
      exec.riskTopics = riskTopics(current)
      exec.depth = current.plan.depth
      exec.stage = stage.id
    } else if (choosing) {
      throw new WorkflowError('当前没有对应的知识候选，请重新调用 next。')
    }
    if (args.action === 'single') {
      if (pending || writes.has(workspace) || state.blockedOwners.size) throw new WorkflowError('工作区有未处理的分流、隔离任务或正在写入，请稍后再单独执行。')
      return startSingle({ task, state, session, stage: args.stage, request: args.request, messageId: commandMessageId,
        store, event, checkEvidence: plan => checkEvidence(workspace, plan),
        verifyPlan: main => verifyPlan(workspace, main, exec.signal),
        sourceVersion: implementation => sourceVersionFor(workspace, implementation, exec.signal),
        verifyFiles: files => verifyArtifacts(ctx, workspace, files, exec.signal),
        archive: (main, stages) => archiveRevision(ctx, workspace, main, stages, exec),
        listFiles: async (folder, selected) => {
          const root = await artifactTarget(ctx, workspace, folder, exec.signal)
          if (!await ctx.fs.stat(root, exec.signal)) return []
          const names = selected.lightweight ? new Set([
            ...(task.artifacts[selected.id] ?? []).map(f => basename(f.path)),
            selected.id + '-阶段质量检查.md',
            ...({ '2.5': ['requirements.md','source-baseline.json'], '2.6': ['change-summary.md','bugfix-report.md','source-manifest.json'],
              '2.7': ['test-results.md','发布计划.md'] })[selected.id],
          ]) : null
          const entries = await ctx.fs.listDir(root, exec.signal)
          return entries.filter(entry => entry.type !== 'directory' && (!names || names.has(entry.name)))
            .map(entry => join(folder, entry.name))
        },
      })
    }
    if (args.action === 'end_single') {
      if (!commandMessageId || !current?.single || current.unitWave || writes.has(workspace)) throw new WorkflowError('没有可终止的独立阶段，或仍有写入未完成。')
      finishSingle(current, session, { reason: '用户终止独立阶段' }, event, true)
      store.commit(state, current)
      return taskView(current)
    }
    if (task?.single && !current && !['status', 'next', 'read_details', 'architecture', 'rank_architecture'].includes(args.action)) {
      throw new WorkflowError('其他对话的独立阶段正在独占工作区，请等待完成。')
    }
    if (current && (!singleAllowed(current, args.action) || current.single && args.outcome === 'skip')) {
      throw new WorkflowError('独立阶段不能调整或跳过主流程。需要停止时发送 /pause。')
    }
    if (args.action === 'intake') {
      const result = await resolveIntake({ workspace, book: requests, args, current, exec, ask, required,
        validateQueue: (queue, named) => prepareQueue(queue, required, null, loadPresets(workspace), named, workspace), validateTriage: input => triageResult(input, required) })
      if (result.relation === 'reshape' && current && !needsTriage(current)) {
        const reason = result.request.slice(0, 1600)
        const instruction = stageInstruction(result.request, result.command)
        const replan = instruction || result.command || args.change === 'replan' || /(?:重评|重新(?:评估|编排|规划)).*(?:工作流|阶段|计划|风险)/u.test(result.request)
        if (replan && !changeTypes.includes(args.change)) {
          if (current.recoveryChange || current.unitWave || current.pending || current.takeover || current.retained?.length) {
            return { ...result, notice: '请先完成当前审批、批次或变更恢复，再请求调整后续阶段。' }
          }
          if (instruction) {
            if (current.planBlock || current.reassessment) throw new WorkflowError('请先处理已提出的重评方案。')
            const before = current.plan
            const revision = revisePlan(current, { ...before.assessment, ...instruction }, workspace)
            if (revision.add.some(id => !instruction.add.includes(id))) throw new WorkflowError('需要额外前置阶段，请一并指明或请求重新编排。')
            revision.plan.userAdded = [...new Set([...(current.plan.userAdded ?? []), ...instruction.add])].filter(id => !instruction.skip.includes(id))
            applyRevision(current, revision)
            event(current, '按用户指令调整后续阶段', session, { reason, before, add: revision.add, skip: revision.skip })
            const inverse = [revision.add.length && '--skip ' + revision.add.join(','), revision.skip.length && '--add ' + revision.skip.join(',')].filter(Boolean)
            result.notice = inverse.length ? '已按要求调整。进入相关阶段前可撤销：/aidlc compose ' + inverse.join(' ') : '指定的阶段已经符合要求。'
          } else {
            current.reassessment = { change: 'replan', reason }
            event(current, '用户请求重评后续阶段', session, { reason })
            result.notice = '请核对实际产物和审批记录，重新评估剩余阶段。'
          }
        } else {
          const change = changeTypes.includes(args.change) ? args.change : 'scope'
          const prior = current.recoveryChange
          if (prior) current.additionalChanges = [...new Set([...(current.additionalChanges ?? []), change])]
          current.recoveryChange = prior ? { ...prior, reason: [prior.reason, reason].join('\n').slice(-1600) } : { change, reason }
          delete current.reassessment
          event(current, '用户调整范围或要求', session, { change, request: result.request })
          result.notice = '已暂停旧授权，按变化影响复核计划和证据。'
        }
        store.commit(state, current)
      }
      return result
    }
    if (args.action === 'remember' && args.revision === undefined) {
      const { notice } = await remember(workspace, args.learning, exec)
      return { notice }
    }
    if (args.action === 'architecture') return architecture.explore(workspace, args, exec)
    if (args.action === 'rank_architecture') return architecture.rank(workspace, args, exec, Boolean(task))
    if (args.action === 'next') {
      if (pending?.intent === 'consultation' && !args.requestId && args.request === undefined) {
        return { kind: 'start', intent: pending.intent, triageCall: { action: 'next', requestId: pending.id } }
      }
      if (pending) {
        const step = entryStep(pending, current)
        if (step && !(step.kind === 'proposal' && args.requestId)) return compactReceipt(step, session)
      }
      if (args.request !== undefined || args.requestId) {
        const request = required(args.request ?? pending?.text, '待分流请求', 120_000)
        const knowledge = taskKnowledge(await domainSnapshot(workspace, exec), { request })
        const ref = pending ? { requestId: pending.id } : {}
        const invalidPresets = []
        const presets = loadPresets(workspace, invalidPresets, ctx.logger)
        const preview = { kind: 'triage', preview: true, intent: pending?.intent, request, playbook: { check: triageRule },
          outputs, routes: routeChoices(), presets, ...(invalidPresets.length && { invalidPresets }), ...(pending && requestCalls(pending)),
          fallback: '无合适路线时用 clarifyCall 补问关键缺口，多个独立目标用 composeCall 组合已有路线，咨询或无需实施用 closeCall。不得硬套路线。',
          projectKnowledge: knowledge.index, domainEvidence: knowledge.excerpts,
          learnings: (await readLearnings(ctx, artifactTarget, workspace, exec.signal)).slice(0, 12),
          ...(!task && !pending?.explicit && pending?.intent !== 'consultation' && {
            nextCall: { action: 'start', ...ref, assessment: assessmentTemplate(), ...(request.length <= 4000 && { request }), route: '', title: '', triage: triageTemplate() },
            queueCall: { action: 'start', ...ref, ...(request.length <= 4000 && { request }), queue: [] } }) }
        return directive({ preview }, args)
      }
      if (current?.plan.reuse?.length && !current.recoveryChange) {
        try {
          checkEvidence(workspace, current.plan)
        } catch (error) {
          ctx.logger.warn('复用证据核验失败\n%s', error.stack)
          return { kind: 'recovery', notice: error.message, nextCall: { action: 'recover_change', taskId: current.id,
            revision: current.revision, change: 'evidence', reason: error.message, reuse: current.plan.assessment.reuse } }
        }
      }
      const snapshot = await status(workspace, state, session, exec)
      if (current && book.feedback?.length) snapshot.feedback = book.feedback
      if (pending) snapshot.intake = pending
      const result = stageDirective(snapshot, args)
      if (state.isolatedTasks.length) result.isolatedTasks = state.isolatedTasks.slice(0, 4)
      return result
    }
    if (args.action === 'status') {
      const snapshot = await status(workspace, state, session, exec)
      if (pending) snapshot.intake = { requestId: pending.id, state: pending.state, intent: pending.intent }
      if (book.deferred.length) snapshot.deferred = book.deferred.map(item => ({ requestId: item.id, summary: item.text.slice(0, 100),
        nextCall: { action: 'next', requestId: item.id } }))
      return snapshot
    }
    if (args.action === 'read_details') return readDetails(workspace, state, session, args, exec)
    if (args.action === 'start') {
      if (commandMessageId) {
        const existing = Object.values(state.tasks).find(item => item.startMessageId === commandMessageId)
        if (existing) return taskView(existing)
      }
      if (task) throw new WorkflowError('这个工作区有进行中的任务，请先暂停，再开始另一项。')
      if (args.queue !== undefined) {
        const result = await confirmQueue(state, args, exec)
        if (result.queueId && pending) requests.finish(chat, 'started')
        return result
      }
      const selected = args.reviewId !== undefined || args.candidateId !== undefined
        ? await architecture.select(workspace, args, exec) : undefined
      if (selected) args = { ...selected, assessment: args.assessment }
      if (!Object.hasOwn(routes, args.route)) throw new WorkflowError('请选择 bugfix、feature、refactor 或 express。')
      const request = required(args.request, '任务描述', 120_000)
      const title = required(args.title, '任务标题', 100)
      const intake = args.triage === undefined ? undefined : triageResult(args.triage, required)
      if (intake && intake.state !== 'ready-for-agent') throw new WorkflowError('分流未就绪，请先处理待补问题或人工决定。')
      if (pending && (!intake || pending.route && pending.route !== args.route)) throw new WorkflowError('请按原始路线和分流结论启动。')
      if (intake && ((args.route === 'bugfix') !== (intake.category === 'bug') ||
        (args.route === 'refactor') !== (intake.category === 'refactor'))) throw new WorkflowError('意图与指定预设冲突，请先澄清。')
      let plan = compose(args.route, args.assessment, { workspace, presets: loadPresets(workspace), named: pending?.scope ?? pending?.route })
      if (pending?.proposal?.plan && JSON.stringify(plan) !== JSON.stringify(pending.proposal.plan)) throw new WorkflowError('预设已变化，请重新提交编排建议。')
      const directRequest = !plan.manual && intake && pending?.explicit && !pending.answers.length && pending.messageId && !pending.unverified && pending.text === request &&
        args.assessment.authorization?.trim() === request && !selected
      let saveAs
      if (!directRequest) {
        const canKeep = plan.trimmed?.length && !plan.trimmed.some(id => args.assessment.excluded?.includes(id))
        const start = selected?.conflict ? '重议并开始' : '开始'
        const choices = [[start, '批准本次工作流。'],
          ...(canKeep ? [['保留原预设', '不裁剪阶段，保留强制要求并按原预设启动。']] : []),
          ...(plan.custom && !plan.fold && !plan.reuse ? [['批准并保存为预设', '仅保存阶段和深度，不保存本次授权。']] : []),
          ['调整计划', '保留原请求，重新评估。'], ['先聊聊', '不启动任务。']]
        const answer = await ask(exec, selected?.conflict ? '重议冲突的 ADR 并启动重构？' : '启动' + routeLabels[args.route] + '：' + title + '？',
          choices, request + '\n\n' + planText(plan))
        if (answer.choice === '调整计划') {
          if (pending) {
            assertCurrent(requests, chat, pending)
            delete pending.proposal
            pending.state = 'previewed'
            requests.save(chat)
          }
          return { kind: 'waiting', reason: 'edit_plan', notice: '请核对调整意见后重新提交方案。', comment: answer.comment,
            ...(pending && requestCalls(pending)) }
        }
        if (canKeep && answer.choice === '保留原预设') {
          plan = compose(args.route, { ...args.assessment, applicability: [], skip: [], fold: [], reuse: [] },
            { workspace, named: plan.named, presets: loadPresets(workspace) })
        } else if (answer.choice === '批准并保存为预设') {
          const label = await ask(exec, '为项目预设命名', [['使用填写的名称', '在补充说明中填写英文小写名称。'], ['取消', '暂不启动。']], planText(plan))
          if (label.choice !== '使用填写的名称') return { kind: 'waiting', reason: 'scope_name' }
          saveAs = required(label.comment, '预设名称', 48)
        } else if (answer.choice !== start) {
          if (pending && requests.get(chat) === pending) requests.finish(chat, 'declined')
          return { notice: '尚未启动研发流程。', ...view(state, session) }
        }
        await selected?.verify()
      }
      if (pending) assertCurrent(requests, chat, pending)
      checkEvidence(workspace, plan)
      if (saveAs) savePreset(workspace, saveAs, plan)
      const created = newTask({ title, request, route: args.route, plan }, session)
      if (pending) {
        created.requestId = pending.id
        created.startMessageId = pending.messageId
      }
      if (commandMessageId) created.startMessageId = commandMessageId
      event(created, '启动任务', session, { source: pending?.explicit ? '用户斜杠命令' : '对话确认', approval: directRequest ? '免确认启动' : '用户确认' })
      if (intake) recordTriage(created, session, intake)
      state.tasks[created.id] = created
      exec.signal.throwIfAborted()
      store.commit(state, created)
      if (pending) requests.finish(chat, 'started')
      return taskView(created)
    }
    if (args.action === 'resume') {
      const selected = state.tasks[required(args.taskId, '任务编号', 100)]
      if (!selected && !task) {
        const root = Object.values(state.tasks).find(item => item.queuePlan?.some(row => row.id === args.taskId))
        if (root && queueView(state, root.id).resumeCall?.taskId === args.taskId) {
          const answer = await ask(exec, '恢复中断的任务队列？', [['恢复', '从下一项就绪任务继续。'], ['稍后处理', '保留当前状态。']], queueDetail(root.queuePlan))
          if (answer.choice !== '恢复') return { notice: '队列仍未恢复。' }
          return taskView(startNext(state, root.id, session, store, event))
        }
      }
      if (!selected || !Object.hasOwn(state.tasks, args.taskId) || selected.status === 'completed') {
        throw new WorkflowError('没有对应的待恢复任务。')
      }
      if (task && task !== selected) throw new WorkflowError('请先暂停这个工作区中的当前任务。')
      if (current === selected) return taskView(selected)
      if (selected.queueId) {
        const queue = queueView(state, selected.queueId)
        if (queue.status === 'paused' && selected.blockedReason) throw new WorkflowError('请先恢复队列中主动暂停的任务。')
      }
      const stage = stageOf(selected)
      const answer = await ask(exec, `恢复研发任务：${selected.title}？`,
        [['恢复', '在当前对话接着处理该任务。'], ['稍后处理', '保留当前状态。']],
        `当前阶段：${stage.id} ${stage.name}` + (selected.resumeCheck
          ? '\n独立阶段 ' + selected.resumeCheck.stage + ' 已结束。恢复时重新核验审批依据，有变化将回到最早受影响的阶段。' : ''))
      if (answer.choice !== '恢复') return { notice: '任务仍未恢复。' }
      if (selected.owner !== session) delete selected.takeover
      selected.owner = session
      if (selected.single?.main) {
        selected.single.main.owner = session
        delete selected.single.main.startMessageId
      }
      selected.status = 'active'
      delete selected.blockedReason
      let notice = selected.resumeCheck && await recheckMain(workspace, selected, exec)
      const basis = selected.pending?.source
        ? { source: selected.pending.source, plan: selected.pending.plan, implementation: selected.pending.implementation }
        : selected.acceptedVerification
      if (basis && !notice) {
        try {
          if (basis.plan) await verifyPlan(workspace, selected, exec.signal)
          const implementation = basis.implementation ?? selected.implementation
          if (basis.source !== await sourceVersionFor(workspace, implementation, exec.signal)) {
            notice = '已恢复任务。工作区代码与原审批依据不同，请重新提交计划或测试结果。'
          }
        } catch (error) {
          ctx.logger.warn('恢复时核对审批依据失败\n%s', error instanceof Error ? error.stack : String(error))
          exec.signal.throwIfAborted()
          notice = error instanceof WorkflowError ? error.message : '已恢复任务，但审批依据无法核验。'
        }
      }
      event(selected, '恢复任务', session, { stage: stageOf(selected).id, approval: answer.choice,
        plan: basis?.plan, source: basis?.source, reason: notice })
      store.commit(state, selected)
      return { ...taskView(selected), ...(notice ? { notice } : {}) }
    }
    if (current && args.taskId !== undefined && args.taskId !== current.id && args.action !== 'report') {
      throw new WorkflowError('taskId 与当前对话的任务不一致，请调用 next 获取当前任务和最新修订。')
    }
    if (current && (current.recoveryChange || current.reassessment || current.planBlock) &&
        !['pause','recover_change','recompose','signal_change','discard_unit_wave'].includes(args.action)) {
      throw new WorkflowError('请先按 next 处理尚未确认的变更或重新编排。')
    }
    if (current && !['pause','signal_change','recompose','recover_change','rewind','discard_unit_wave'].includes(args.action)) {
      checkEvidence(workspace, current.plan)
    }
    if (args.action === 'report') {
      args = reportCoordinates(args)
      if (args.outcome === 'skip') {
        if (!current) throw new WorkflowError('当前对话没有进行中的研发任务。')
        if (args.taskId !== undefined || args.revision !== undefined) {
          throw new WorkflowError('跳过请使用最新 skipCall，只填写 reason。')
        }
        const stage = stageOf(current)
        if (args.stage === undefined && stage.optional && !current.pending) {
          const hold = held(current, 'skip')
          if (hold) return { ...hold, taskId: current.id, stage: stage.id, revision: current.revision }
          throw Object.assign(new WorkflowError('跳过需要明确指定当前阶段，请使用返回的阶段编号。'),
            { code: 'missing_skip_stage' })
        }
        args = { ...args, taskId: current.id, revision: current.revision }
        // 重放已完成的跳过时，按原修订核对报告，避免推进后续阶段。
        if (args.stage !== stage.id) {
          const replayed = Object.entries(current.reports ?? {}).some(([revision, key]) =>
            key === reportKey({ ...args, revision: Number(revision) }))
          if (replayed) return { ...taskView(current), replayed: true }
        }
      }
      const target = state.tasks[args.taskId]
      if (!target || target.owner !== session) throw new WorkflowError('报告的 taskId 不属于当前对话，请使用 nextCall 的 reportId。')
      if (!['submit', 'skip'].includes(args.outcome)) throw new WorkflowError('报告缺少有效的 outcome，请使用 nextCall 的 reportId。')
      const key = reportKey(args)
      if (target.reports?.[args.revision] === key) {
        return { ...taskView(target), replayed: true }
      }
      if (needsTriage(target)) throw new WorkflowError('请先按 next 完成需求分流。')
      if (target !== current) throw new WorkflowError('任务已结束或暂停，请重新查询 next。')
      if (current.pending) return taskView(current)
      if (args.outcome === 'skip') assertSubmissionState(current, args)
      if (args.stage === stageOf(current).id) {
        const hold = held(current, args.outcome)
        if (hold && !hold.recheckable) return { ...hold, taskId: current.id, revision: current.revision }
        exec.report = { key, revision: args.revision, task: current, outcome: args.outcome, input: args }
      }
      if (args.outcome === 'submit') assertSubmissionState(current, args)
      current.reports ??= {}
      // 仅在阶段结果落盘时记录，校验失败允许按原修订重提。
      args = { ...args, action: args.outcome }
    }
    if (!current) throw new WorkflowError('当前对话没有进行中的研发任务。')
    if (['signal_change','recover_change','save_scope','recompose'].includes(args.action)) {
      if (current.id !== args.taskId || current.revision !== args.revision || needsTriage(current)) {
        throw new WorkflowError('请使用分流完成后的当前修订。')
      }
      if (args.action === 'signal_change') {
        if (current.recoveryChange || current.planBlock) throw new WorkflowError('请先处理已登记的变化。')
        if (args.change === 'covered') return { notice: '已覆盖的工作不触发重评。用户需要调整时再重新编排。' }
        if (!changeTypes.includes(args.change)) throw new WorkflowError('请说明影响计划的变化类型。')
        current.recoveryChange = { change: args.change, reason: required(args.reason, '变化依据', 1600) }
        delete current.reassessment
        event(current, '登记变更影响', session, current.recoveryChange)
        store.commit(state, current)
        return { kind: 'recovery', nextCall: taskView(current).stageCalls.recover_change }
      }
      if (args.action === 'recover_change') {
        if (!current.recoveryChange && args.change === 'evidence' && current.plan.reuse?.length) {
          current.recoveryChange = { change: 'evidence', reason: required(args.reason, '证据变化', 1600) }
        }
        const change = current.recoveryChange
        if (!change || args.change !== change.change) throw new WorkflowError('请按 next 处理已登记的变更。')
        const excludedPaths = args.excludedPaths ?? current.excludedPaths ?? []
        if (!Array.isArray(excludedPaths) || excludedPaths.some(path => !isProjectPath(path))) throw new WorkflowError('排除范围须为工作区相对路径。')
        if (!['scope','expand'].includes(change.change) && current.excludedPaths?.some(path => !excludedPaths.includes(path))) {
          throw new WorkflowError('不能借变更恢复撤销既有排除范围。扩大授权需单独提交范围变更。')
        }
        const before = current.plan
        const revision = recoverPlan(current, change.change, workspace, args.reuse)
        revision.plan.assessment.excludedPaths = excludedPaths
        const detail = [change.reason, '补做及复核 ' + revision.reopen.join('、'), '禁止修改 ' + (excludedPaths.join('、') || '无'),
          current.unitWave && '终止本批授权，保留工作树现场。', '重新批准编码计划后才能实施。', planText(revision.plan)].filter(Boolean).join('\n')
        const answer = await ask(exec, '确认变更影响和恢复方案？', [['批准','归档受影响产物并复核。'],['拒绝','不恢复旧授权，保留现场。']], detail)
        if (answer.choice !== '批准') {
          current.planBlock = change.reason
          event(current, '暂缓变更恢复', session, { ...change, approval: answer.choice, comment: answer.comment })
        } else {
          checkEvidence(workspace, revision.plan)
          const archive = await archiveRevision(ctx, workspace, current, revision.reopen, exec)
          event(current, '定向恢复', session, { ...change, archive, before, reopen: revision.reopen, excludedPaths,
            unitWave: current.unitWave, approval: answer.choice })
          current.scopeChange = change
          if (change.change !== 'evidence') {
            current.originalRequest ??= current.request
            current.request += '\n变更要求：' + change.reason
          }
          current.excludedPaths = excludedPaths
          delete current.recoveryChange
          delete current.recoveryAssessment
          delete current.additionalChanges
          delete current.reassessment
          delete current.blockedRisk
          delete current.planBlock
          delete current.unitWave
          delete current.takeover
          applyRevision(current, revision)
        }
        store.commit(state, current)
        return { ...taskView(current), notice: current.planBlock ? '旧授权仍暂停，请复核变更。' : '已按影响范围恢复，保留已有代码。' }
      }
      if (current.pending || current.unitWave || current.takeover || current.recoveryChange) throw new WorkflowError('请先完成待处理事项。')
      if (args.action === 'save_scope') {
        if (current.plan.fold || current.plan.reuse) throw new WorkflowError('含本次承接或证据的计划不能直接保存为独立预设。')
        const name = required(args.scopeName, '预设名称', 48)
        const answer = await ask(exec, '保存为项目预设 ' + name + '？', [['保存', '复用阶段和执行深度。'], ['取消', '不保存。']], planText(current.plan))
        if (answer.choice !== '保存') return { notice: '未保存预设。' }
        return { saved: savePreset(workspace, name, current.plan) }
      }
      const reason = required(args.reason, '重新编排的证据', 1600)
      if (!current.reassessment) throw new WorkflowError('仅在用户要求重评剩余计划时调用 recompose。')
      const gaps = priorRiskGaps(current, args.assessment)
      if (gaps.length) {
        const { project, rationale, scores, evidence, confirmRequirements = false } = args.assessment
        current.recoveryAssessment = { project, rationale, scores, evidence, confirmRequirements }
        current.recoveryChange = { change: 'risk', reason }
        delete current.reassessment
        event(current, '重评发现缺失的强制输入或审批', session, { gaps, reason, assessment: current.recoveryAssessment })
        store.commit(state, current)
        return { kind: 'recovery', notice: '原计划保持不变，须单独确认补做 ' + gaps.join('、'),
          nextCall: taskView(current).stageCalls.recover_change }
      }
      const revision = revisePlan(current, args.assessment, workspace)
      if (revision.skip.some(id => current.plan.userAdded?.includes(id))) throw new WorkflowError('用户点名增加的阶段只能由用户直接撤销。')
      if (!revision.changed) {
        if (current.planBlock) throw new WorkflowError('尚未满足已发现的强制约束，请调整方案。')
        checkEvidence(workspace, revision.plan)
        delete current.reassessment
        current.plan = revision.plan
        event(current, '重新评估无变化', session, { reason, assessment: current.plan.assessment })
        store.commit(state, current)
        return { ...taskView(current), notice: '阶段与审批要求未变化，继续原计划。' }
      }
      const { plan, add, skip, gates, reopen } = revision
      if (current.blockedRisk && (current.blockedRisk.mandatory.some(id => !plan.stages.includes(id)) ||
          current.blockedRisk.gates.some(id => !plan.gates[id]))) {
        throw new WorkflowError('请保留已识别的必选阶段和审批要求。')
      }
      const detail = [reason, '新增 ' + add.join('、'), '移除 ' + skip.join('、'), '审批变化 ' + gates.join('、'),
        '补做或复核 ' + reopen.join('、'), planText(plan)].join('\n')
      const answer = await ask(exec, '调整当前工作流？', [['批准', '保留已有代码和有效成果。'], ['调整', '重新提出方案。'], ['拒绝', '保留原计划。']], detail)
      const before = current.plan
      if (answer.choice === '调整' || !answer.choice) current.reassessment = { change: current.reassessment?.change ?? 'scope', reason: answer.comment || reason }
      else delete current.reassessment
      if (answer.choice === '批准') {
        await verifyArtifacts(ctx, workspace, Object.values(current.artifacts).flat(), exec.signal)
        checkEvidence(workspace, plan)
        applyRevision(current, revision)
        delete current.planBlock
        delete current.blockedRisk
      } else if (answer.choice === '拒绝' && (plan.mandatory.some(id => !before.stages.includes(id) || reopen.includes(id) && add.includes(id)) || gates.some(id => plan.gates[id]))) {
        current.planBlock = reason
        current.reassessment = { change: 'replan', reason }
        current.blockedRisk = { mandatory: plan.mandatory, gates: Object.keys(plan.gates).filter(id => plan.gates[id]) }
      }
      event(current, '重新编排', session, { approval: answer.choice ?? '未确认', reason, comment: answer.comment, add, skip, reopen, before, plan })
      store.commit(state, current)
      return { ...taskView(current), notice: current.planBlock ? '风险约束未满足，请调整方案后重新编排。' : answer.choice === '批准' ? '已调整计划。' : '保留原计划。' }
    }
    if (args.action === 'triage') {
      if (!needsTriage(current) || args.taskId !== current.id || args.revision !== current.revision || current.pending) {
        throw new WorkflowError('请使用当前任务入口的分流调用，已分流的任务无需重复处理。')
      }
      if (args.queue !== undefined) return confirmQueue(state, args, exec, current)
      const triage = triageResult(args.triage, required)
      recordTriage(current, session, triage)
      if (current.queueId && triage.state !== 'ready-for-agent') {
        return blockTask(state, current, triage.question ?? triage.summary, exec)
      }
      store.commit(state, current)
      if (triage.state !== 'ready-for-agent') {
        return { kind: current.status === 'paused' ? 'parked' : 'waiting', reason: triage.state,
          taskId: current.id, revision: current.revision, committed: true, triage, notice: triage.question ?? triage.summary }
      }
      return taskView(current)
    }
    if (needsTriage(current) && ['submit', 'check_codekb', 'analyze_reverse'].includes(args.action)) {
      throw new WorkflowError('请先按 next 完成需求分流。')
    }
    if (!exec.report && args.action === 'submit') {
      const hold = held(current, args.action)
      if (hold && !hold.recheckable) return { ...hold, taskId: current.id, revision: current.revision }
    }
    if (args.action === 'block_task') {
      if (!current.queueId || current.id !== args.taskId || current.revision !== args.revision
        || current.pending || current.unitWave || current.takeover) {
        throw new WorkflowError('请使用队列当前任务的最新修订，审批或工作单元尚未结束时不能切换。')
      }
      return blockTask(state, current, required(args.reason, '阻塞原因', 1600), exec)
    }
    if (args.action === 'record_decisions') {
      if (current.route !== 'express' || stageOf(current).id !== '2.5' || current.pending ||
        args.taskId !== current.id || args.revision !== current.revision) {
        throw new WorkflowError('请用快速路线 2.5 当前修订的 record_decisions 调用。')
      }
      current.expressDecisions = recordDecisions(current.expressDecisions, args.decisions, required)
      event(current, '更新快速路线业务决定', session, { stage: '2.5', questions: args.decisions.map(item => item.id) })
      store.commit(state, current)
      return taskView(current)
    }
    if (args.action === 'explore_interfaces') {
      if (stageOf(current).id !== '1.5' || current.pending || args.taskId !== current.id || args.revision !== current.revision) {
        throw new WorkflowError('请使用 next 返回的当前 1.5 接口探索参数。')
      }
      const fact = required(args.fact, '接口设计约束和调用方', 6000)
      const knowledge = await domainSnapshot(workspace, exec)
      const brief = JSON.stringify({ fact, request: current.request, requirements: current.artifacts['1.3'].map(file => file.path),
        projectKnowledge: taskKnowledge(knowledge, current, undefined, { text: fact }) })
      return exploreInterfaces(readOnlyAgents, brief, exec)
    }
    if (args.action === 'retain_requirement_doc') {
      if (stageOf(current).id !== '1.3' || current.pending || args.taskId !== current.id || args.revision !== current.revision) {
        throw new WorkflowError('请使用 next 返回的当前 1.3 访谈工具参数。')
      }
      return domainEdits.retain(workspace, state, current, args, exec)
    }
    if (args.action === 'review' && args.taskId !== undefined
      && (args.taskId !== current.id || args.revision !== undefined && args.revision !== current.revision)) {
      throw new WorkflowError('待确认任务已变化，请重新查询 next。')
    }
    if (args.action === 'upgrade_route') {
      if (!canUpgradeRoute(current) || args.taskId !== current.id || args.revision !== current.revision) {
        throw new WorkflowError('请使用已分流的 express 任务当前修订的 upgrade_route 调用。正在执行的工作单元须先结束。')
      }
      const reason = required(args.reason, '升级原因', 1600)
      const stage = stageOf(current).id
      const plan = compose('feature', args.assessment, { named: 'feature', workspace })
      const index = current.triage.mode === 'light' && plan.stages[0] === '1.1' && !plan.mandatory.includes('1.1') ? 1 : 0
      const target = plan.stages[index]
      const question = `将「${current.title}」从 express 升级为 feature？`
      const detail = `${reason}\n\n从 ${stage} 转到 ${target}。保留任务、文档和已有代码，按更新后的流程复核需求、计划和验证结果。\n${planText(plan)}`
      const answer = await ask(exec, question, [['升级', '在当前任务继续完整流程。'], ['保留快速路线', '保持原阶段和进度。']],
        detail, { intent: { kind: 'approval', approve: '升级', reject: '保留快速路线', display: { question: { en: question }, detail: { en: detail } } } })
      if (answer.choice !== '升级') return { ...taskView(current), notice: '未升级，保留当前快速路线和进度。' }

      // 只沿用任务身份、分流和历史，防止同编号阶段复用轻量计划、写入权限或验证证据。
      const { id, title, request, intentDirectory, owner, startMessageId, revision, history, triage,
        expressDecisions, automaticRepair, learningProposals, learningCandidate } = current
      const upgraded = { id, title, request, intentDirectory, owner, startMessageId, revision, history, triage,
        scopeChange: current.scopeChange, excludedPaths: current.excludedPaths,
        requestId: current.requestId, queueId: current.queueId, queuePlan: current.queuePlan, queueRequest: current.queueRequest,
        expressDecisions, automaticRepair, learningProposals, learningCandidate,
        status: 'active', route: 'feature', plan, index, artifacts: {},
        routeUpgrade: { historyIndex: history.length, reason, preparation: current.preparation,
          files: Object.values(current.artifacts).flat().map(file => file.path) } }
      event(upgraded, '路线升级', session, { stage, reason, approval: answer.choice, summary: `express → feature，进入 ${target}` })
      store.commit(state, upgraded)
      return taskView(upgraded)
    }
    if (args.action === 'pause') {
      if (args.taskId !== undefined && args.taskId !== current.id) throw new WorkflowError('要暂停的任务与当前对话的任务不一致。')
      if (!commandMessageId) {
        const stage = stageOf(current)
        const question = current.queueId ? '暂停整个任务队列？' : `暂停研发任务：${current.title}？`
        const detail = `当前阶段 ${stage.id} ${stage.name}。暂停会保存进度及待确认产物，并允许在普通对话执行独立操作。`
        const answer = await ask(exec, question,
          [['暂停', '保存当前进度并暂停。'], ['继续任务', '保持任务进行中。']], detail,
          { intent: { kind: 'approval', approve: '暂停', reject: '继续任务',
            display: { question: { en: question }, detail: { en: detail }, approve: { zh: '暂停', en: 'Pause' } } } })
          .catch(error => {
            exec.signal.throwIfAborted()
            if (error?.code === 'ASK_CANCELLED') {
              ctx.logger.warn('暂停确认已取消\n%s', error.stack ?? String(error))
              return { choice: null }
            }
            ctx.logger.warn('无法完成暂停确认\n%s', error instanceof Error ? error.stack : String(error))
            return { error: '无法完成暂停确认，任务仍在进行中。你可以发送 /pause 直接暂停当前任务。' }
          })
        if (answer.error) return { ...taskView(current), error: answer.error }
        if (answer.choice !== '暂停') return { ...taskView(current), notice: '本次没有暂停任务。' }
      }
      exec.signal.throwIfAborted()
      current.status = 'paused'
      delete current.takeover
      event(current, '暂停任务', session, { stage: stageOf(current).id, approval: '暂停',
        source: commandMessageId ? '用户斜杠命令' : '插件暂停确认' })
      store.commit(state, current)
      return taskView(current)
    }
    if (args.action === 'rewind') {
      if (args.taskId !== undefined && args.taskId !== current.id) throw new WorkflowError('要回退的任务与当前对话的任务不一致。')
      const redoTriage = args.stage === '1.1' && isLightweight(current)
      const route = stagesFor(current)
      const index = redoTriage ? 0 : route.findIndex(stage => stage.id === args.stage)
      if (index < 0 || index > current.index) throw new WorkflowError('请选择本路线当前或已执行的阶段。')
      const reason = required(args.reason, '回退原因')
      const answer = await recoveryQuestion(exec, `回退到 ${route[index].id} ${route[index].name}？`,
        [['回退', '保留已有文件，重新打开该阶段。'], ['留在当前阶段', '继续当前任务。']], reason)
      if (answer.choice !== '回退') {
        event(current, '保留当前阶段', session, { stage: stageOf(current).id, approval: answer.choice, decision: answer.decision, reason })
        store.commit(state, current)
        return { notice: '仍在当前阶段。可按当前授权继续，或提交局部修订。', decision: answer.decision, ...taskView(current) }
      }
      const taskPlanBeforeRewind = current.planDigest
      const sourceBeforeRewind = current.acceptedVerification?.source ?? current.pending?.source
      resetStages(current, route, index, redoTriage)
      event(current, '回退阶段', session, { stage: args.stage, reason, approval: answer.choice,
        plan: taskPlanBeforeRewind, source: sourceBeforeRewind })
      store.commit(state, current)
      return taskView(current)
    }
    if (args.action === 'amend_plan') return amendPlan(workspace, state, current, args, exec)
    if (args.action === 'recover_verification') {
      if (current.unitWave && !current.unitWave.landed) throw new WorkflowError('请先完成当前批次的实施与合入。')
      return recoverVerification(workspace, state, current, args, exec)
    }
    if (args.action === 'review') return review(workspace, current, exec)
    const stage = stageOf(current)
    if (args.action === 'choose_construction_mode') {
      if (!canChooseMode(current, stage) || current.id !== args.taskId || stage.id !== args.stage || current.revision !== args.revision) {
        throw new WorkflowError('请使用当前功能开发主任务的最新构建确认模式入口。')
      }
      const previous = constructionMode(current, stage)
      const answer = await recoveryQuestion(exec, '本任务的构建设计如何确认？', [
        ['逐阶段确认', '在每个适用的设计阶段生成正式产物前核对摘要。'],
        ['自主执行', '省去构建设计摘要确认，仍需澄清业务分歧并按风险审批。'],
      ], [current.title + ' · ' + stage.id + ' ' + stage.name,
        previous === 'unset' ? '首次选择' : '当前模式为' + (previous === 'autonomous' ? '自主执行' : '逐阶段确认'),
        '仅影响本任务 2.1～2.4 的设计摘要。可在构建期间切换。独立评审、编码计划审批和测试验收规则保持不变。'].join('\n'))
      if (!answer.choice) return { kind: 'waiting', reason: 'construction_mode', id: current.id, taskId: current.id,
        revision: current.revision, constructionMode: previous, notice: '未选择，构建确认模式保持不变。' }
      event(current, '选择构建确认模式', session, { stage: stage.id, approval: answer.choice, comment: answer.comment })
      store.commit(state, current)
      return { ...taskView(current), notice: '本任务已选择' + answer.choice + '。', nextCall: { action: 'next' } }
    }
    if (args.action === 'submit' && constructionMode(current, stage) === 'unset') throw new WorkflowError(chooseModeNotice)
    if (args.action === 'confirm_summary') {
      const result = await confirmSummary({ task: current, stage, args,
        read: () => summaryText(workspace, current, stage),
        ask: (question, choices, detail) => recoveryQuestion(exec, question, choices, detail),
        record(type, details) {
          if (stage.id === '1.2' && current.stageLeads) delete current.stageLeads[stage.id]
          event(current, type, session, details)
          store.commit(state, current)
        } })
      if (!result.confirmed) return { kind: 'waiting', reason: 'summary_changes', ...result, revision: current.revision,
        notice: result.feedback || '未确认生成。请先取得具体修改意见，更新回答后重新确认。', nextCall: { action: 'next' } }
      return { ...taskView(current), ...result, nextCall: { action: 'next' } }
    }
    if (args.action === 'begin_fix') {
      if (stage.id !== '2.6' || !needsFixEvidence(current) || current.id !== args.taskId || current.revision !== args.revision) {
        throw new WorkflowError('请使用当前修复任务的 begin_fix 登记证据。')
      }
      await verifyPlan(workspace, current, exec.signal)
      const source = await sourceVersionFor(workspace, current.implementation, exec.signal)
      const blocked = reproductionBlock(reproductionFor(current, source))
      if (blocked) throw new WorkflowError(blocked)
      const reason = required(args.reason, '根因和复现证据，未复现时请提供独立的现场依据')
      const runs = reproductionIds(current.implementation).map(id => current.verification[id])
      current.fixEvidence = { source, reason, runs }
      // 修复前基线不能充当修复后的验收结果。
      current.verification = {}
      event(current, '确认修复依据', session, { stage: stage.id, reason, source, evidence: runs })
      store.commit(state, current)
      return taskView(current)
    }
    if (args.action === 'record_diagnosis') {
      if (stage.id !== '2.6' || current.pending || current.revision !== args.revision || !current.implementation?.diagnosis) {
        throw new WorkflowError('请在 2.6 使用当前修订和已批准的系统诊断计划。')
      }
      await verifyPlan(workspace, current, exec.signal)
      const source = await sourceVersionFor(workspace, current.implementation, exec.signal)
      const reproduction = reproductionFor(current, source)
      current.diagnosis = recordDiagnosis(current, reproduction, args.diagnosis)
      event(current, reproduction.phase === 'hypotheses' ? '登记诊断假设' : '核对诊断预测', session,
        { stage: stage.id, diagnosis: current.diagnosis })
      store.commit(state, current)
      return taskView(current, source)
    }
    if (stage.lightweight && args.action === 'analyze_reverse') throw new WorkflowError('轻量任务直接查证源码或查询 CodeKB，无需提交逆向报告。')
    if (args.action === 'run_write_command') {
      if (stage.lightweight) throw new WorkflowError('轻量任务请用文件工具实施。')
      assertRefactorTests(workspace, current)
      if (!isVerificationStage(stage.id) || current.pending || current.unitWave && !current.takeover || current.revision !== args.revision) {
        throw new WorkflowError('请在代码生成或构建与测试阶段使用当前修订，并先处理待确认事项或并行批次。')
      }
      await verifyPlan(workspace, current, exec.signal)
      const implementation = current.implementation
      const command = implementation.writeCommands?.find(item => item.id === args.writeCommandId)
      if (!command) throw new WorkflowError('没有对应的获批写入命令，请通过 amend_plan 提交具体命令和文件范围。')
      for (const path of command.paths) {
        if (current.refactorBaseline?.tests.some(test => test.path === path)) {
          throw new WorkflowError('获批命令不能改写重构基线测试。')
        }
        if (!allowsWriteCommandPath(current, stage.id, path)) {
          throw new WorkflowError(`当前阶段未授权写入 ${path}，请先确认受影响单元或补批范围。`)
        }
        approvedPath(workspace, path)
      }
      const snapshot = await sourceFor(workspace, implementation, exec.signal)
      const { outputs } = await runIsolatedWrite(ctx, workspace, command, snapshot, exec)
      await verifyPlan(workspace, current, exec.signal)
      if (snapshot.version !== await sourceVersionFor(workspace, implementation, exec.signal)) {
        throw new WorkflowError('执行写入命令期间源码已发生变化，请重新运行。')
      }
      const targets = []
      for (const file of outputs) {
        const target = await artifactTarget(ctx, workspace, file.path, exec.signal)
        const stat = await ctx.fs.stat(target, exec.signal)
        if (stat && stat.type !== 'file') throw new WorkflowError(`写入目标 ${file.path} 必须是普通文件。`)
        const old = stat ? await ctx.fs.readText(target, exec.signal) : undefined
        if (old !== file.text) targets.push({ ...file, target, expected: stat
          ? { kind: 'replaceIfVersion', version: stat.version } : { kind: 'createIfAbsent' } })
      }
      const applied = []
      const policy = ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session })
      try {
        for (const { path, target, text, expected } of targets) {
          await ctx.fs.writeText(target, text, expected, exec.signal, policy)
          applied.push(path)
        }
      } finally {
        if (applied.length) {
          delete current.acceptedVerification
          event(current, '应用获批写入命令', session, { stage: stage.id, id: command.id, source: snapshot.version,
            paths: applied, partial: applied.length !== targets.length })
          store.commit(state, current)
        }
      }
      return { notice: applied.length ? '已写回获批文件，请在修改后的源码上重新验证。' : '获批文件内容相同。',
        changedPaths: applied, ...taskView(current) }
    }
    if (args.action === 'note_memory' || args.action === 'propose_learning') {
      if (args.revision !== current.revision || (args.stage !== undefined && args.stage !== stage.id
        && !(args.action === 'propose_learning' && args.stage === current.learningCandidate?.stage))) {
        throw new WorkflowError('阶段观察和经验提议需要使用当前修订及有效阶段。')
      }
      if (args.action === 'note_memory') {
        const { topic } = args.observation ?? {}
        if (!observationTopics.includes(topic)) throw new WorkflowError('请选择有效的阶段观察类别。')
        const text = required(args.observation?.text, '阶段观察', 1800)
        await stageMemory(ctx, artifactTarget, workspace, stageMemoryPath(current, stage), exec, { topic, text })
        return taskView(current)
      }
      const draft = learningDraft(args.learning)
      if (!stagesFor(current).slice(current.index).some(step => step.gate)) {
        throw new WorkflowError('后续没有阶段审批，请用 remember 确认并保存经验。')
      }
      const id = digest(JSON.stringify(draft))
      if (current.learningProposals?.some(proposal => proposal.id === id)
        || current.history.some(item => item.id === id && ['保存研发经验', '不保留研发经验'].includes(item.type))) return taskView(current)
      const sourceStage = args.stage ?? stage.id
      current.learningProposals = [...(current.learningProposals ?? []), { ...draft, id, stage: sourceStage }]
      if (current.learningCandidate?.stage === sourceStage) delete current.learningCandidate
      event(current, '提议保留研发经验', session, { stage: sourceStage, id })
      store.commit(state, current)
      return taskView(current)
    }
    if (args.action === 'set_repair_mode') {
      if (typeof args.automatic !== 'boolean' || current.revision !== args.revision) {
        throw new WorkflowError('请选择回退模式并使用当前任务修订号。')
      }
      const choice = args.automatic ? '允许自动回退' : '恢复逐次确认'
      const answer = await ask(exec, '设置本任务的测试失败回退方式？',
        [[choice, '控制编码验证修复和测试失败回退。编码时同一问题最多自动修复两次，验证计划最多自动修订三轮。测试失败最多自动回退三次。'], ['保留现状', '继续使用当前方式。']])
      if (answer.choice !== choice) return taskView(current)
      current.automaticRepair = args.automatic
      event(current, '确认回退方式', session, { stage: stage.id, approval: choice })
      store.commit(state, current)
      return taskView(current)
    }
    if (args.action === 'run_verification') {
      if (!isVerificationStage(stage.id)) throw new WorkflowError('仅在 2.6 代码生成或 2.7 构建与测试阶段执行验证。')
      if (current.pending) throw new WorkflowError('已有待确认事项，请先调用 review。')
      if (args.revision !== current.revision) throw new WorkflowError(`验证需要 revision: ${current.revision}，请使用 status 的 stageCalls.run_verification。`)
      await verifyPlan(workspace, current, exec.signal)
      const establish = current.route === 'refactor' && !current.refactorBaseline
      if (establish) {
        if (stage.id !== '2.6' || args.checkId) throw new WorkflowError('重构前请一次运行全部基线检查。')
        const initial = await sourceFor(workspace, current.implementation, exec.signal)
        const changes = await changedSourceFiles(workspace, current, initial, exec.signal)
        const tests = refactorTests(workspace, current)
        if (changes.some(file => !tests.some(test => test.path === file.path && file.operation === 'created'))) {
          throw new WorkflowError('建立基线前原实现或已有测试发生变化，请核对源码。')
        }
      } else assertRefactorTests(workspace, current)
      const checks = current.implementation.checks.filter(check => check.command
        && (establish || stage.id === '2.7' || check.kind !== 'suite')
        && (args.checkId === undefined || check.id === args.checkId))
        .sort((a, b) => Number(a.kind === 'suite') - Number(b.kind === 'suite'))
      if (!checks.length) throw new WorkflowError('当前阶段没有匹配的可执行验证目标。')
      const blocked = checks.filter(check => {
        const previous = current.verification?.[check.id]
        return previous?.plan === current.planDigest && ['environment', 'sandbox'].includes(previous.cause)
      })
      if (blocked.length) {
        throw new WorkflowError(`验证目标 ${blocked.map(check => check.id).join('、')} 存在环境或沙箱阻塞。请先读取输出并使用 recover_verification 记录处理措施后重跑，或使用 amend_plan 修订配置。`)
      }
      const results = await verifyCommands(workspace, current, checks, exec, { askForEscalation: true })
      if (establish && outcomeOf(results) === 'passed' && results.every(run => run.callId && run.current !== false)) {
        current.refactorBaseline = { plan: current.planDigest, tests: refactorTests(workspace, current),
          source: await sourceVersionFor(workspace, current.implementation, exec.signal), evidence: results }
        event(current, '建立重构行为基线', session, { stage: stage.id, ...current.refactorBaseline })
        delete current.verification
        delete current.requiredReruns
      }
      store.commit(state, current)
      return { ...taskView(current), verification: withVerificationOutput(results, exec) }
    }
    let cachedScan
    if (args.action === 'analyze_reverse' || args.action === 'discover_practices') {
      const reverse = args.action === 'analyze_reverse'
      const supplemental = reverse && reverseStages.has(stage.id)
      if ((!supplemental && stage.id !== (reverse ? '1.1' : '1.2')) || args.revision !== current.revision || current.pending
        || (args.taskId !== undefined && args.taskId !== current.id)) {
        throw new WorkflowError('请使用当前阶段返回的协作调用。')
      }
      const scope = reverse ? scanScope(args.scan) : undefined
      const fact = supplemental ? required(args.fact, '专项逆向问题', 3000) : undefined
      if (scope) {
        const root = await artifactTarget(ctx, workspace, scope.reposPath === '.' ? '' : scope.reposPath, exec.signal)
        if ((await ctx.fs.stat(root, exec.signal))?.type !== 'directory') throw new WorkflowError('扫描范围的仓库目录不存在。')
      }
      const existing = supplemental && (current.reverseReports?.[stage.id]?.path ?? focusedReport(current))
      if (existing) {
        const knowledge = taskKnowledge(await domainSnapshot(workspace, exec), current, undefined, { paths: scope.paths, text: fact })
        return readOnlyAgents.run('复用专项报告，只补查所问事实。' + JSON.stringify({ existing, fact, scope, projectKnowledge: knowledge }), exec)
      }
      const checkpoint = !reverse && summaryGate(workspace, current, stage)
      if (checkpoint && checkpoint.ready && !checkpoint.confirmed) {
        throw new WorkflowError('实践问题文件已存在，请先核对回答并调用 confirm_summary，不要覆盖原答。')
      }
      const analysis = supplemental ? { ...reverseStage, files: [reverseFile] } : checkpoint
        ? { ...stage, files: stage.files.filter(name => (name !== checkpoint.file) === checkpoint.confirmed) } : stage
      const collaborators = args.collaborators ?? (assignment(analysis.id, current.route).support.length > 0 && !analysis.files.includes(reverseFile))
      const brief = JSON.stringify({ scope, fact,
        ...(checkpoint && { instruction: checkpoint.confirmed ? '按已确认的回答生成其余文件，不得改写问题记录。' : '仅收集事实、问题和依据，只交付问题文件，不生成其余产物。',
          confirmedAnswers: checkpoint.confirmed ? summaryText(workspace, current, stage) : undefined, points: checkpoint.points }),
        request: current.request, triage: current.triage, artifacts: analysis.files,
        projectKnowledge: taskKnowledge(await domainSnapshot(workspace, exec), current, undefined, { paths: scope?.paths }),
        writing: (await writingRules(workspace, current, analysis, exec.signal)).filter(rule => analysis.files.includes(rule.name)), upstream: current.artifacts })
      const { documents: generated, ...report } = await readOnlyAgents.lead(analysis.id, brief, exec, collaborators)
      if (checkpoint && checkpoint.source !== summaryGate(workspace, current, stage).source) throw new WorkflowError('实践问题已变化，请重新核对。')
      const documents = checkpoint ? generated.filter(doc => analysis.files.includes(doc.name)) : generated
      if (documents.length !== analysis.files.length || !analysis.files.every(name =>
        documents.some(doc => doc?.name === name && typeof doc.content === 'string' && doc.content.trim()))) {
        throw new WorkflowError('阶段负责人未交付全部指定产物，请重试。')
      }
      const files = await writeArtifacts(ctx, workspace, current, documents.map(({ name, content }) => ({ name, content })), exec)
      if (checkpoint && !checkpoint.confirmed) {
        event(current, '实践问题查证', session, { stage: stage.id, files, summary: report.evidence })
        store.commit(state, current)
        return { ...taskView(current), ...report, nextCall: { action: 'next' } }
      }
      if (supplemental) {
        current.reverseReports ??= {}
        current.reverseReports[stage.id] = { fact, scope, path: files[0].path }
      } else {
        if (reverse) {
          current.scanRepoPath = scope.reposPath
          current.scanScope = scope
          const scan = current.codebaseScan
          if (scan && (scan.reposPath !== scope.reposPath || JSON.stringify(scan.paths) !== JSON.stringify(scope.paths))) {
            delete current.codebaseScan
          }
        }
        current.stageLeads ??= {}
        current.stageLeads[stage.id] = { collaborators, files }
      }
      event(current, supplemental ? '补充专项逆向' : '阶段负责人交付', session,
        { stage: stage.id, collaborators, files, summary: report.evidence, scope, fact })
      store.commit(state, current)
      return { ...taskView(current), ...report }
    }
    if (args.action === 'check_codekb') {
      if ((stage.id !== '1.1' && !reverseStages.has(stage.id)) || args.revision !== current.revision || current.pending
        || (args.taskId !== undefined && args.taskId !== current.id)) {
        throw new WorkflowError('请在逆向、需求分析、领域设计或编码计划阶段使用当前修订核对知识库。')
      }
      const scope = scanScope(args.scan)
      const scan = await identifyCodebase(ctx, workspace, scope, exec.signal)
      if (scan) cachedScan = await codekb.read(workspace, scan, reverseStage.files, exec)
      // 专项报告包含任务特有的变更影响，只复用已核验的技术事实，不跨任务发布报告。
      if (stage.id !== '1.1' || stage.files.includes(reverseFile)) {
        return { taskId: current.id, revision: current.revision, matched: Boolean(cachedScan),
          files: cachedScan?.docs.map(doc => doc.path) ?? [], notice: cachedScan
            ? '按需读取快照并核对当前问题。查询不推进阶段。' : '无可复用快照。可直接查证，必要时调用 analyze_reverse。' }
      }
      current.scanRepoPath = scope.reposPath
      current.codebaseScan = scan
      current.scanScope = scope
      if (!cachedScan) {
        if (current.stageLeads) delete current.stageLeads[stage.id]
        event(current, '检查仓库知识库', session, { stage: stage.id,
          reason: scan ? '没有覆盖本次范围的已核验分析。' : '当前仓库无法建立可复用的代码基线。' })
        store.commit(state, current)
        return { notice: '仓库知识库未覆盖本次范围。调用 analyze_reverse 生成完整分析。', ...taskView(current) }
      }
      args = { ...args, action: 'submit', stage: stage.id,
        summary: '自动复用覆盖本次范围且与当前代码基线一致的仓库知识库。' }
    }
    if (args.action === 'remember') {
      if (args.revision !== current.revision) throw new WorkflowError('经验记录需使用当前任务修订号。')
      const learnedAt = current.learningCandidate?.stage ?? stage.id
      const { saved, scope, notice } = await remember(workspace, args.learning, exec, { sourceTask: current.id, stage: learnedAt })
      if (saved?.created) {
        delete current.learningCandidate
        event(current, '保存研发经验', session, { stage: learnedAt, scope, path: saved.path, id: saved.id })
        store.commit(state, current)
      }
      return { notice, ...taskView(current) }
    }
    if (['dispatch_unit', 'dispatch_units', 'integrate_units', 'discard_unit_wave'].includes(args.action)) {
      if (stage.id !== '2.6' || current.pending || current.revision !== args.revision) {
        throw new WorkflowError('请在代码生成阶段使用当前任务修订号管理工作单元。')
      }
      await verifyPlan(workspace, current, exec.signal)
      if (current.takeover) throw new WorkflowError('已授权接管，请先调用 complete_unit 登记当前单元。')
      const save = (type, details) => {
        event(current, type, session, { stage: stage.id, ...details })
        store.commit(state, current)
      }
      const paths = Object.values(current.artifacts).flat().map(file => resolve(workspace, file.path))
      const context = { paths, diagnosis: current.diagnosis, reproduction: current.unitWave?.reproduction, domainSnapshot: await domainSnapshot(workspace, exec),
        repair: current.repairInProgress ? current.repairs.at(-1) : undefined,
        feedback: current.codingFeedback, learnings: (await readLearnings(ctx, artifactTarget, workspace, exec.signal)).slice(0, 12) }
      if (args.action.startsWith('dispatch_') || args.action === 'integrate_units') {
        const { missing } = taskKnowledge(context.domainSnapshot, current).index
        if (missing?.length) throw new WorkflowError('请恢复或复核缺失的领域引用：' + missing.join('、'))
      }
      const run = async (slot, input = context) => {
        const worker = cycle => unitExecution.runWorker(current, workspace, slot, { ...input, cycle }, exec)
        const id = slot.scope.id
        const prior = slot.cycles ?? current.cycles?.filter(entry => current.implementation.checks.some(c =>
          c.id === entry.id && (c.unitId ?? 'task') === id))
        const revising = current.implementation.tdd && prior?.length && prior.every(c => c.done)
          && (input.feedback || input.repair)
        const item = current.implementation.tdd && !revising
          ? await runCycles({ slot, workspace, task: current, foreground, exec, worker, logger: ctx.logger,
            record(proof, cycles, revision) {
              current.unitWave.items.find(entry => entry.id === id).cycles = cycles
              if (revision) save('自动修订验证计划', { unit: id, revision })
              else if (proof) save('TDD 执行检查', { unit: id, evidence: proof })
              else store.commit(state, current)
            } })
          : await worker()
        if (revising) item.cycles = prior
        if (item.outcome === 'completed') await unitExecution.collect(workspace, item, exec.signal)
        return item
      }
      const reviewItem = async (item, snapshot, manifest) => {
        const files = item.tree ? item.changes : JSON.parse(manifest.content).files
        const evidence = { unit: item.id, directory: item.tree?.cwd ?? workspace, files, cycles: item.cycles,
          checks: current.implementation.checks.filter(c => c.unitId === item.id), domainInput: item.domainInput,
          source: item.tree ? digest(JSON.stringify(files)) : snapshot.version }
        const result = await reviewWithRecovery(state, current, stage, [{ name: '单元实施说明', content: item.summary }], exec, evidence)
        if (!result) return []
        const blockers = result.findings.filter(entry => entry.severity === 'blocking')
        item.review = result
        save('单元独立评审', { unit: item.id, source: result.fingerprint, summary: result.state, findings: result.findings })
        return blockers
      }
      const finishItem = (item, checks, results) => {
        const unit = current.units?.find(entry => entry.id === item.id)
        if (item.cycles) current.cycles = [...(current.cycles ?? []).filter(c => !item.cycles.some(entry => entry.id === c.id)), ...item.cycles]
        if (unit) {
          unit.completion = item.summary
          unit.verification = results.filter(result => checks.some(check => check.id === result.id && check.unitId === item.id))
          if (item.outcome === 'skipped') unit.skipped = true
          else delete unit.skipped
        } else current.codingDone = item.outcome
        event(current, item.outcome === 'skipped' ? '工作单元已跳过' : '工作单元已合入', session,
          { stage: stage.id, unit: item.id, summary: item.summary, evidence: unit?.verification })
      }
      const checksFor = items => current.implementation.checks.filter(check => items.length && check.command &&
        (check.kind === 'typecheck' || items.some(item => item.id === check.unitId)))
      const land = async item => {
        requireCycles(current, item.id, item.cycles)
        await verifyPlan(workspace, current, exec.signal)
        const snapshot = await sourceFor(workspace, current.implementation, exec.signal)
        const manifest = await changeManifest(workspace, current, snapshot, exec.signal)
        const blockers = await reviewItem(item, snapshot, manifest)
        if (blockers.length) return false
        if (snapshot.version !== await sourceVersionFor(workspace, current.implementation, exec.signal)) return false
        const merged = await unitExecution.integrate(workspace, [item], exec, current, context)
        if (merged?.revised) return false
        const checks = checksFor([item])
        const results = await verifyCommands(workspace, current, checks, exec)
        if (outcomeOf(results) !== 'passed') {
          item.earlyFailure = true
          save('滚动合入验证未通过', { unit: item.id, evidence: results })
          return false
        }
        finishItem(item, checks, results)
        return true
      }
      if (args.action.startsWith('dispatch_')) {
        if (current.unitWave) throw new WorkflowError('请先合入或处理上一批单元实现。')
        const blocked = skippedDependency(current)
        if (blocked) throw new WorkflowError(blocked)
        assertRefactorTests(workspace, current)
        if (current.route === 'refactor' && !current.refactorStarted) {
          if (current.refactorBaseline.source !== await sourceVersionFor(workspace, current.implementation, exec.signal)) {
            throw new WorkflowError('重构实施前源码已变化，请重新核对基线。')
          }
          current.refactorStarted = true
        }
        if (!canDispatchUnits(current)) throw new WorkflowError('当前没有待派发单元。')
        const reproduction = reproductionFor(current, current.route === 'bugfix'
          ? await sourceVersionFor(workspace, current.implementation, exec.signal) : undefined)
        const missingProof = reproductionBlock(reproduction)
        if (missingProof) throw new WorkflowError(missingProof)
        if (reproduction) context.reproduction = reproduction
        const slots = await unitExecution.dispatch(workspace, current, context, exec, args.action === 'dispatch_units')
        const mode = slots.length > 1 ? 'parallel' : 'serial'
        const units = slots.map(slot => slot.scope.id)
        // 修复前的结果只作复现依据，不能充当修复后的验收证据。
        if (reproduction) {
          for (const id of reproductionIds(current.implementation)) delete current.verification[id]
        }
        current.unitWave = { mode, units, reproduction, items: slots.map(({ scope, tree }) =>
          ({ id: scope.id, scope, tree, outcome: 'interrupted', summary: '未取得完整回执，请先核对现场。' })) }
        save('派发编码单元', { units, mode, reproduction, paths: slots.map(slot => slot.tree?.cwd ?? workspace) })
        await runFrontier(current, slots, run, land, save, ctx.logger, item => unitExecution.cleanup(workspace, [item], exec.signal))
        save('编码子代理返回', { units: current.unitWave.items.map(({ id, summary, outcome, errors, domainSuggestions, domainInput }) =>
          ({ id, summary, outcome, errors: errors ?? [], ...(domainInput && { domainInput }), ...(domainSuggestions && { domainSuggestions }) })) })
        exec.signal.throwIfAborted()
        if (current.unitWave.items.every(item => item.outcome === 'completed')) {
          return { mode, notice: mode === 'serial' ? '已按串行方式调度，请调用 integrate_units 核对并验证。' : '请调用 integrate_units 评审合入。', ...taskView(current) }
        }
      }
      const wave = current.unitWave
      if (!wave) throw new WorkflowError('没有可恢复的批次，请检查任务版本与已有成果。')
      if (args.action === 'discard_unit_wave') {
        const reason = required(args.reason, '撤销原因')
        const answer = await ask(exec, '停止本批次并保留已有改动？', [['保留现场并停止', '不回滚或删除任何工作区内容。'], ['继续处理', '继续当前批次。']], reason)
        if (answer.choice === '保留现场并停止') {
          delete current.unitWave
          save('保留待合入现场', { units: wave.units, reason })
        }
        return taskView(current)
      }
      if (!wave.items) throw new WorkflowError('批次缺少实施记录，请先核对现场，再用 discard_unit_wave 保留现场并重新派发。')
      for (const [index, item] of wave.items.entries()) {
        if (item.outcome === 'completed' || item.outcome === 'skipped') continue
        const unavailable = item.outcome === 'unavailable' && !current.implementation.tdd
        const question = item.failure ? '验证未通过，请核对失败证据。' : item.outcome === 'conflict' ? '实施与已有决定冲突，请先核对依据。需要重议时请暂停并回退到对应阶段。'
          : unavailable ? '开发子代理调用失败，如何处理？' : '编码任务未完成，如何处理？'
        const answer = await ask(exec, question,
          item.outcome === 'conflict' ? [['暂停', '保留现场，交由主对话澄清冲突。'], ['重试', '按现有决定重新核对，不能擅自覆盖。']]
            : unavailable ? [['授权主代理接管', '仅接管本次单元的批准范围。'], ['暂缓', '保留现场，稍后重新派发。']]
            : item.failure ? [['修订计划', '保留已有改动，返回编码计划核对检查方式。'], ['重试', '已处理现场问题，重新验证此项。'], ['暂停', '保留全部现场。']]
            : [['重试', '仅重新派发此单元。'], ...(current.implementation.tdd ? [] : [['跳过', '注明原因，保留已有改动。']]), ['暂停', '保留全部现场。']],
          [item.id, item.summary, item.tree?.cwd].filter(Boolean).join('\n'))
        if (!answer.choice) return { ...taskView(current), kind: 'waiting', notice: '尚未取得处理决定。' }
        if (current.implementation.tdd && ['跳过', '授权主代理接管'].includes(answer.choice)) {
          throw new WorkflowError('TDD 需要逐项执行，不能跳过或以接管摘要代替证据。')
        }
        if (answer.choice === '修订计划' && item.failure) {
          return { ...taskView(current), notice: '请按 nextCall 回退修订，保留已有文件。', nextCall: {
            action: 'rewind', taskId: current.id, stage: '2.5', reason: item.summary } }
        }
        if (answer.choice === '授权主代理接管') {
          current.takeover = { id: item.id, owner: session, cwd: item.tree?.cwd ?? workspace, plan: current.planDigest }
          save('授权主代理接管', { unit: item.id, approval: answer.choice, path: current.takeover.cwd })
          return { notice: '仅在指定目录完成本单元，然后调用 complete_unit。', ...taskView(current) }
        }
        if (answer.choice === '跳过') {
          item.outcome = 'skipped'
          item.summary = '用户跳过：' + (answer.comment || item.summary)
        } else if (answer.choice === '重试') {
          const retry = { ...context, domainSnapshot: await domainSnapshot(workspace, exec) }
          if (item.outcome === 'conflict') retry.feedback = { conflict: item.summary, clarification: answer.comment, review: context.feedback }
          wave.items[index] = await run(item, retry)
        } else {
          current.status = 'paused'
          if (item.outcome !== 'conflict') item.outcome = 'interrupted'
        }
        save('编码异常处理', { unit: item.id, approval: answer.choice, reason: item.summary, comment: answer.comment || undefined })
        if (!['completed', 'skipped'].includes(wave.items[index].outcome)) return taskView(current)
      }
      const active = wave.items.filter(item => item.outcome === 'completed')
      for (const item of wave.items) requireCycles(current, item.id, item.cycles)
      const snapshot = await sourceFor(workspace, current.implementation, exec.signal)
      const manifest = await changeManifest(workspace, current, snapshot, exec.signal)
      if (!wave.landed && current.units?.length > 1) {
        for (const item of active) {
          const prior = item.review?.findings.filter(entry => entry.severity === 'blocking')
          const blockers = prior?.length ? prior : await reviewItem(item, snapshot, manifest)
          if (blockers.length) {
            const count = (item.revisions ?? 0) + 1
            const updated = count < assignment(stage.id, current.route).reviewer.maxIterations ? await run(item, { ...context, feedback: blockers }) : { ...item, outcome: 'failed', summary: '单元评审连续存在阻断问题。' }
            wave.items[wave.items.indexOf(item)] = { ...updated, revisions: count }
            save('单元评审退修', { unit: item.id, reason: blockers.map(entry => entry.finding).join('；') })
            return { ...taskView(current), notice: '已退修，请继续处理批次。' }
          }
        }
      }
      if (snapshot.version !== await sourceVersionFor(workspace, current.implementation, exec.signal)) {
        throw new WorkflowError('单元评审期间源码变化，请重新核对。')
      }
      const snapshotAfterMerge = wave.landed
      if (!wave.landed) {
        const merged = await unitExecution.integrate(workspace, active, exec, current, context)
        if (merged?.revised) {
          save('冲突已处理，待重新评审', { unit: merged.revised })
          return { ...taskView(current), notice: '冲突处理结果须重新评审，再次调用 integrate_units。' }
        }
        wave.landed = true
        save('批次已合入待验证', { units: wave.units })
      }
      const checks = checksFor(active)
      if (!wave.verificationStarted && active.some(item => item.earlyFailure)) {
        const pending = checks.filter(check => !active.some(item => item.earlyFailure && item.id === check.unitId)
          && check.kind !== 'typecheck')
        if (pending.length) await verifyCommands(workspace, current, pending, exec)
        wave.verificationStarted = true
      }
      const verifiedSnapshot = wave.verificationStarted && !snapshotAfterMerge
        ? await sourceFor(workspace, current.implementation, exec.signal) : snapshot
      const results = wave.verificationStarted
        ? resultsFor(current, check => verificationSource(current, verifiedSnapshot, check, stage.id), checks)
        : checks.length ? await verifyCommands(workspace, current, checks, exec) : []
      wave.verificationStarted = true
      if (checks.length && outcomeOf(results) !== 'passed') {
        store.commit(state, current)
        return { ...taskView(current), verification: withVerificationOutput(results, exec),
          kind: 'waiting', notice: '改动已合入，验证未通过。按 nextActions 诊断后调用 recover_verification。' }
      }
      for (const item of wave.items) finishItem(item, checks, results)
      delete current.unitWave
      delete current.codingFeedback
      store.commit(state, current)
      await unitExecution.cleanup(workspace, active, exec.signal)
      return taskView(current)
    }
    if (args.action === 'complete_unit') {
      const item = current.unitWave?.items?.find(unit => unit.id === current.takeover?.id)
      if (stage.id !== '2.6' || current.revision !== args.revision || !item || args.unitId !== item.id
        || item.outcome !== 'unavailable' || current.takeover.owner !== session || current.takeover.plan !== current.planDigest) throw new WorkflowError('仅在用户授权接管后可登记该单元，请使用派发入口。')
      await verifyPlan(workspace, current, exec.signal)
      item.summary = required(args.summary, '单元改动和验证证据', 6000)
      await unitExecution.collect(workspace, item, exec.signal)
      item.outcome = 'completed'
      delete current.takeover
      event(current, '接管实施完成', session, { stage: stage.id, unit: item.id, summary: item.summary })
      store.commit(state, current)
      return taskView(current)
    }
    if (args.action === 'skip') {
      if (!stage.optional || args.stage !== stage.id || args.revision !== current.revision) {
        throw new WorkflowError('只有当前适用性可选且修订一致的阶段才能跳过。')
      }
      const reason = required(args.reason, '跳过原因')
      if (stage.id === '1.7') {
        const report = await phaseReport(workspace, current, 'inception', exec, reason)
        current.artifacts[stage.id] = await writeArtifacts(ctx, workspace, current, [report], exec)
      }
      if (exec.report) current.reports[exec.report.revision] = exec.report.key
      advance(current, session, { skipped: true, reason })
      store.commit(state, current)
      return taskView(current)
    }
    if (args.action !== 'submit') throw new WorkflowError('未识别的研发流程操作。')
    assertSubmissionState(current, args)
    if (current.route === 'express' && stage.id === '2.5') requireDecisions(current.expressDecisions)
    if (isVerificationStage(stage.id)) assertRefactorTests(workspace, current)
    if (stage.id === '2.6') {
      await verifyPlan(workspace, current, exec.signal)
      if (needsFixEvidence(current)) throw new WorkflowError('请先按 next 完成缺陷复现和根因登记。')
      const blocked = skippedDependency(current)
      if (blocked) throw new WorkflowError(blocked)
      if (current.unitWave || canDispatchUnits(current)) throw new WorkflowError('请先派发开发子代理并完成批次合入验证。')
      const outstanding = (current.units ?? []).filter(unit => !unit.completion)
      if (outstanding.length) throw new WorkflowError(`请派发剩余工作单元：${outstanding.map(unit => unit.id).join('、')}。`)
    }
    if (['1.1', '1.2'].includes(stage.id) && !cachedScan && !current.stageLeads?.[stage.id]) {
      throw new WorkflowError('请先调用 ' + (stage.id === '1.1' ? 'analyze_reverse' : 'discover_practices') + ' 获取阶段负责人产物。')
    }
    const submission = await submissionInput(current, stage, args, async name => {
      const directory = editableDirectory(current, stage)
      if (!directory) throw new WorkflowError('当前阶段无法提交产物。')
      const path = join(directory, name)
      const info = regularFileInfo(workspace, path)
      if (!info) return undefined
      if (info.size > 640_000) throw new WorkflowError(`产物文件 ${path} 超出大小限制。`)
      const target = await artifactTarget(ctx, workspace, path, exec.signal)
      return ctx.fs.readText(target, exec.signal)
    }, cachedScan)
    const questionFile = summaryFile(current, stage)
    const checkpoint = questionFile && summaryStatus(current, stage, submission.docs.find(doc => doc.name === questionFile)?.content)
    const { issues } = submission
    if (checkpoint && !checkpoint.confirmed) issues.push(new WorkflowError('正式产物生成前请先调用 confirm_summary 确认当前问题文件的摘要。'))
    let { docs } = submission
    if (exec.report) {
      exec.report.files = submissionFiles(stage, current.route).map(file => file.name)
      exec.report.fingerprints = Object.fromEntries(docs.map(doc => [doc.name, digest(doc.content.trim())]))
    }
    const selection = {}
    let domainReferences
    if (!stage.lightweight && stage.id !== '3.1') {
      const rules = await writingRules(workspace, current, stage, exec.signal)
      const context = await upstreamDocuments(workspace, current, exec.signal)
      if (exec.report) {
        exec.report.writing = rules
        exec.report.expectedTraceability = requiredCoverage(stage.id, context)
      }
      if (stage.id === '2.5') selection.teamTdd = requiresTdd(context.get('team-practices.md') ?? '')
      let graph
      if (stage.id === '1.3') graph = decisionGraph(docs.find(doc => doc.name === interviewFile)?.content ?? '', current.request)
      issues.push(...submissionDocumentIssues({ stage: stage.id, docs, rules, context, graph,
        future: current.single ? [] : stagesFor(current).slice(current.index + 1).map(step => step.id), parseYaml }))
      for (const rule of rules.filter(rule => rule.labels)) {
        const doc = docs.find(doc => doc.name === rule.name)
        if (!doc) continue
        try {
          selection.decisions = readDecisions(doc, rule.labels)
        } catch (error) {
          if (!(error instanceof WorkflowError)) throw error
          issues.push(error)
        }
      }
      if (!issues.length && (graph || stage.id === '1.6')) {
        const knowledge = await domainSnapshot(workspace, exec)
        selection.fingerprint = knowledge.fingerprint
        try {
          if (graph) {
            const { knowledgeActions, references } = resolveKnowledgeActions(graph, current.history, knowledge)
            for (const item of knowledgeActions) {
              issues.push(new WorkflowError(item.decisionId + ' 关联文档待复核：' + item.key + '。' + item.reason + '，请按 knowledgeActions 处理。'))
            }
            const trace = JSON.parse(docs.find(doc => doc.name === 'traceability.json').content)
            selection.bindings = requirementBindings(trace.ids, graph, references, knowledge)
            domainReferences = references
          } else {
            selection.units = workUnits(docs.find(doc => doc.name === 'unit-of-work-dependency.md').content, parseYaml)
            validateUnitDomains(selection.units, current.domainBindings, knowledge.index)
            validateSlices(selection.units)
            if (current.testDecisions) {
              const covered = new Set(selection.units.flatMap(unit => unit.acceptance))
              const missing = acceptanceFor(current).filter(item => !covered.has(item))
              if (missing.length) throw new WorkflowError('单元 acceptance 缺少已确认的可观察结果：' + missing.join('、'))
            }
          }
        } catch (error) {
          if (!(error instanceof WorkflowError)) throw error
          issues.push(error)
        }
      }
    } else {
      for (const doc of docs.filter(doc => doc.name.endsWith('.json'))) {
        try {
          JSON.parse(doc.content)
        } catch (error) {
          issues.push(new WorkflowError(`${doc.name}：JSON 格式错误，请先修正文档。`, { cause: error }))
        }
      }
    }
    let scopes
    let implementation
    if (stage.id === '2.5') {
      const unitPlan = docs.find(doc => doc.name === 'unit-execution-plan.json')
      scopes = await unitScopes(unitPlan, current.units ?? [], ctx.logger, issues)
      if (args.implementation) {
        const planText = docs.find(doc => doc.name === 'code-generation-plan.md')?.content ?? ''
        const input = !stage.hasRequirements ? prepareLightweight(current, args.implementation) : args.implementation
        implementation = implementationPlan(input, { ...current, tddRequired: selection.teamTdd || requiresTdd(planText) }, scopes, issues)
        if (current.plan.high.includes('ve') && !implementation.checks?.some(check => check.command)) {
          issues.push(new WorkflowError('验证不确定性高，计划至少需要一项可执行检查，并说明验证缺口。'))
        }
        verifyImplementationPaths(workspace, current, implementation, [], issues)
      }
    }
    if (exec.report && issues.length) {
      for (const issue of issues) ctx.logger.warn('预检发现问题\n%s', issue.stack)
      return { issues: issues.map(issue => issue.message), issueKeys: issues.map(issue => issue.issueKey ?? null),
        revision: current.revision, id: current.id }
    }
    assertSubmissionIssues(issues)
    const summary = args.summary.trim()
    if (stage.id === '3.1') docs.push({ name: '发布计划.md', content: renderReleasePlan(current, args.release) })
    if (stage.lightweight) {
      if (stage.id === '2.5') {
        current.preparation = summary
        current.risk = args.implementation.risk?.trim()
        if (current.route === 'express') docs.push(requirementsDocument(current, summary, implementation))
      } else if (stage.id === '2.7') {
        docs.push({ name: 'test-results.md', content: '# 测试报告\n\n' + current.title + '\n' })
        await verifyArtifacts(ctx, workspace, current.artifacts['2.6'], exec.signal)
      }
    } else await stageMemory(ctx, artifactTarget, workspace, stageMemoryPath(current, stage), exec)
    if (['2.6', '2.7', '3.1'].includes(stage.id)) await verifyPlan(workspace, current, exec.signal)
    if (stage.id === '3.1' && (current.acceptedVerification?.plan !== current.planDigest
      || current.acceptedVerification?.source !== await sourceVersionFor(workspace, current.implementation, exec.signal))) {
      throw new WorkflowError('当前代码没有匹配的测试验收，请回退至构建与测试并重新验收。')
    }
    if (['2.5', '2.6', '2.7', '3.1'].includes(stage.id)) {
      const approvedInputs = ['1.3', '2.5', '2.7'].flatMap(id => current.artifacts[id] ?? [])
      // 测试失败时保留的报告允许在本阶段重跑，离开本阶段后才把它当作已验收输入。
      const unapproved = stage.id === '2.7' ? current.artifacts['2.7'] ?? [] : []
      await verifyArtifacts(ctx, workspace, approvedInputs.filter(file => !unapproved.includes(file)), exec.signal)
    }
    let evidence
    let followUp
    let repair
    let outcome
    let source
    if (['2.6', '2.7'].includes(stage.id)) requireCycles(current)
    let lightweightManifest
    if (stage.lightweight && stage.id === '2.6') {
      const snapshot = await sourceFor(workspace, current.implementation, exec.signal, current.diagnosis?.probeTag)
      source = snapshot.version
      lightweightManifest = await changeManifest(workspace, current, snapshot, exec.signal)
      docs.push(changeDocument(current, summary, lightweightManifest))
    }
    if (stage.id === '2.7') {
      source = (await sourceFor(workspace, current.implementation, exec.signal, current.diagnosis?.probeTag)).version
      evidence = resultsFor(current, source)
      outcome = outcomeOf(evidence)
      if (current.route === 'refactor' && (outcome === 'unverified' || args.test?.acceptFailure || evidence.some(run =>
        !run.callId || run.current === false || current.refactorBaseline.evidence.some(before => before.callId === run.callId)))) {
        throw new WorkflowError('重构必须按原检查重新验证，不得复用实施前的结果或接受新增回归。')
      }
      if (stage.lightweight) {
        if (current.implementationSource !== source) throw new WorkflowError('实施后源码已变化，请回退到 2.6 重新核对实际改动。')
        if (evidence.some(run => run.command && (run.current === false || (!run.callId && !run.detail)))) {
          throw new WorkflowError('请先使用 run_verification 对当前版本运行已登记的检查。')
        }
        if (!current.plan.stages.includes('3.1') && (outcome !== 'failed' || args.test?.acceptFailure)) assertSubmissionIssues(releaseIssues(args.release))
      }
      if (args.test?.outcome && args.test.outcome !== outcome) {
        throw new WorkflowError(`本次验证判定为「${testLabels[outcome]}」，请按当前验证记录提交。`)
      }
      if (outcome === 'unverified' || args.test?.acceptFailure) followUp = required(args.test?.followUp, '发布前补验安排')
      if (args.test?.acceptFailure && (outcome !== 'failed' || !evidence.some(run => run.outcome === 'failed' && run.current !== false && run.callId))) {
        throw new WorkflowError('只有当前源码的真实失败才可请求人工接受。请重新验证失效的目标。')
      }
      if (args.test?.failure && outcome !== 'failed') throw new WorkflowError('失败诊断只适用于真实失败的验证目标。')
      if (outcome === 'failed') repair = repairCandidate(current, args.test?.failure, evidence)
      const results = docs.find(doc => doc.name === 'test-results.md')
      let conclusion = `## 插件记录的验证结论\n\n${testLabels[outcome]}\n${summary}\n`
      if (followUp) conclusion += `\n发布前补验：${followUp}\n`
      conclusion += `\n代码版本 ${source}\n编码计划 ${current.planDigest}\n\n` + evidence.map(run =>
        `- ${run.id} · ${run.target} · ${run.cwd} · ${run.command ?? '人工补验'} · ${testLabels[run.outcome]}${run.callId ? ` · ${run.callId}` : ''}`).join('\n') + '\n'
      generatedSection(results, conclusion + coverageReport(current, evidence) + renderRepairLog(current.repairs, repair)
        + diagnosisReport(current, evidence, args.test?.diagnosis))
      if (stage.lightweight && !current.plan.stages.includes('3.1') && outcome !== 'failed') {
        current.testRisk = followUp ? { outcome, summary, followUp, checks: evidence.filter(run => run.outcome !== 'passed') } : undefined
        docs.push({ name: '发布计划.md', content: renderReleasePlan(current, args.release) })
      }
    }
    if (stage.id === '2.5') {
      const repair = current.repairInProgress && current.repairs?.at(-1)
      if (repair && (implementation.paths.some(path => !repair.scope?.includes(path))
        || repair.checks?.some(previous => !implementation.checks.some(check => JSON.stringify(check) === JSON.stringify(previous)))
        || JSON.stringify(implementation.generatedPaths) !== JSON.stringify(repair.generatedPaths)
        || JSON.stringify(implementation.sourceRoots ?? []) !== JSON.stringify(repair.sourceRoots ?? []))) {
        throw new WorkflowError('定向回退须遵循原验证目标、生成物范围和受影响的编码文件。如需扩大范围，请人工回退编码计划。')
      }
      if (repair) {
        const completed = new Set((current.units ?? []).filter(unit => unit.completion).map(unit => unit.id))
        implementation.unitPaths.push(...repair.unitPaths.filter(unit => completed.has(unit.id)))
      }
    }
    const foldedRelease = stage.id === '2.7' && current.plan.fold?.some(row => row.from === '3.1')
    if (foldedRelease && !stage.lightweight && (outcome !== 'failed' || args.test?.acceptFailure)) {
      assertSubmissionIssues(releaseIssues(args.release))
      docs.push({ name: '发布计划.md', content: renderReleasePlan(current, args.release) })
    }
    const fulfilled = (outcome !== 'failed' || args.test?.acceptFailure) &&
      fulfillmentDocument(current.plan, stage.id, args.fulfillments, docs, summary)
    if (fulfilled) docs.push(fulfilled)
    let peerReview
    let checkNotices
    let checksDigest
    let sensorResults
    if (outcome !== 'failed' || args.test?.acceptFailure) {
      const configured = await qualityChecks(ctx, artifactTarget, workspace, stage, exec.signal, parseYaml)
      checksDigest = digest(JSON.stringify(configured))
      const applicable = applicableChecks(configured, docs)
      const commandChecks = applicable.filter(check => check.kind === 'command')
      let commandsAuthorized = commandChecks.every(check => current.implementation?.checks.some(item =>
        item.command === check.command && item.cwd === '.' && item.timeoutMs === (check.timeoutMs ?? 120_000)))
      if (!commandsAuthorized) {
        const answer = await ask(exec, '允许执行本阶段的项目质量检查命令？',
          [['执行检查', '按 DSH 工具权限运行这些确切命令。'], ['暂不执行', '这些命令记为未验证。']],
          commandChecks.map(check => `${check.id}（工作区根目录） ${check.command}`).join('\n'))
        commandsAuthorized = answer.choice === '执行检查'
        event(current, '质量检查命令授权', session,
          { stage: stage.id, approval: answer.choice, configuration: checksDigest, checks: commandChecks })
        store.commit(state, current)
      }
      const checkRunner = commandsAuthorized ? foreground : null
      const writeChecks = await evaluateChecks(applicable.filter(check => check.fireOn === 'write'), docs, workspace, exec, checkRunner)
      const { reviewer: policy } = stageAssignment(stage, current)
      // 多单元已在合入前逐一评审。跨单元验证由 2.7 执行。
      if (policy && !(stage.id === '2.6' && current.units?.length > 1)) {
        const versioned = implementation ?? current.implementation
        const snapshot = versioned && await sourceFor(workspace, versioned, exec.signal, current.diagnosis?.probeTag)
        const manifest = snapshot && current.sourceBaseline && await changeManifest(workspace, current, snapshot, exec.signal)
        const reviewEvidence = { ...(current.risk && { riskFocus: current.risk }), checks: versioned?.checks, cycles: current.cycles, source: snapshot?.version, files: manifest && JSON.parse(manifest.content).files,
          unit: stage.id === '2.6' && !(current.units?.length > 1) ? current.units?.[0]?.id ?? 'task' : undefined,
          diagnosis: ['2.6', '2.7'].includes(stage.id) ? current.diagnosis : undefined, verification: evidence ?? Object.values(current.verification ?? {}), risk: current.testRisk }
        peerReview = await reviewWithRecovery(state, current, stage, docs, exec, reviewEvidence, selection)
        if (snapshot && !source) source = snapshot.version
        if (snapshot && snapshot.version !== await sourceVersionFor(workspace, versioned, exec.signal)) {
          throw new WorkflowError('评审期间源码发生变化，请重新核对后提交。')
        }
        const blocking = peerReview?.findings.filter(finding => finding.severity === 'blocking') ?? []
        if (!blocking.length) refusals.delete(reviewKey(current))
        if (blocking.length) {
          const key = reviewKey(current)
          const rounds = (refusals.get(key)?.rounds ?? 0) + 1
          refusals.set(key, { rounds, count: rounds >= policy.maxIterations ? 2 : 1, codes: ['review_finding'], targets: [],
            reason: '独立评审已达 ' + policy.maxIterations + ' 轮，仍有阻断问题。', repeated: blocking.map(item => item.finding).slice(0, 8) })
          if (stage.id === '2.6') {
            current.codingFeedback = blocking
            delete current.codingDone
            const affected = blocking.map(finding => current.implementation.unitPaths.filter(unit =>
              unit.paths.some(path => finding.artifact === path || finding.artifact.startsWith(path + '/'))))
            const known = affected.every(matches => matches.length)
            for (const unit of current.units ?? []) {
              if (unit.skipped || known && !affected.some(matches => matches.some(match => match.id === unit.id))) continue
              delete unit.completion
              delete unit.verification
            }
            event(current, '代码评审退修', session, { stage: stage.id, reason: blocking, source: peerReview.fingerprint })
            store.commit(state, current)
            const hold = held(current, 'submit')
            if (hold) return { ...hold, taskId: current.id, revision: current.revision, committed: true }
            return { ...taskView(current), notice: directCoding(current)
              ? '独立评审发现阻断问题，请按具体意见修复后重新提交。' : '独立评审发现阻断问题，重新派发开发子代理修复。' }
          }
          const instruction = stage.id === '1.3' ? '请回到访谈，查证事实或向用户追问，更新文件后重新提交' : '请调整产物后重新提交'
          if (exec.report) {
            exec.report.blocking = blocking
            exec.report.source = source ?? digest(JSON.stringify(docs))
          }
          throw new WorkflowError(`独立评审指出以下问题，${instruction}：\n` + blocking.map(finding =>
            `${finding.id} ${finding.artifact}：${finding.finding}。处理建议：${finding.remedy}`).join('\n'))
        }
      }
      const gateChecks = await evaluateChecks(applicable.filter(check => check.fireOn === 'gate'), docs, workspace, exec, checkRunner)
      const checks = [...writeChecks, ...gateChecks]
      if (checks.length) {
        sensorResults = checks
        const blocked = checks.filter(check => check.severity === 'blocking' && check.outcome !== '通过')
        let override = false
        if (blocked.length && blocked.every(check => check.allowOverride)) {
          const answer = await ask(exec, '阶段质量检查有阻断项，如何处理？',
            [['修复后重试', '先处理阻断项，再提交。'], ['覆盖本次检查', '记录本次例外，按原有流程继续。']],
            blocked.map(check => `${check.id}：${check.detail}`).join('\n'))
          override = answer.choice === '覆盖本次检查'
          if (override) {
            event(current, '确认质量检查例外', session, { stage: stage.id, approval: answer.choice,
              plan: current.planDigest, source, configuration: checksDigest, inputDigest: digest(JSON.stringify(docs)), checks: blocked })
            store.commit(state, current)
          }
        }
        checkNotices = checks.filter(check => check.outcome !== '通过')
          .map(check => `质量检查 ${check.id}：${check.outcome}${check.severity === 'blocking' && override ? '（用户已覆盖）' : ''}。`)
        const report = { name: stage.lightweight ? stage.id + '-阶段质量检查.md' : '阶段质量检查.md', content: renderChecks(checks, override) }
        if (blocked.length && !override) {
          if (exec.report) exec.report.source = source ?? digest(JSON.stringify(docs))
          const files = await writeArtifacts(ctx, workspace, current, [report], exec)
          event(current, '阶段质量检查阻断', session, { stage: stage.id, files, checks })
          store.commit(state, current)
          return { error: '阶段质量检查存在阻断项，请修复后重新提交。',
            ...(exec.report && { issueKeys: blocked.map(check => 'quality.' + check.id) }),
            issues: blocked.map(check => `${check.id}：${check.detail}`),
            checks: withVerificationOutput(checks, exec), ...taskView(current) }
        }
        docs.push(report)
      }
    }
    if (peerReview) docs.push({ name: '阶段评审记录.md', content: renderReview(peerReview) })
    if (stage.id === '1.7' || stage.id === '3.1') {
      docs.push(await phaseReport(workspace, current, stage.id === '1.7' ? 'inception' : 'construction', exec))
    }
    if (stage.id === '1.6') {
      current.units = selection.units
    }
    let reusedFolder
    let sharedFiles = []
    if (stage.id === '1.1' && !stage.files.includes(reverseFile) && current.codebaseScan) {
      const recorded = current.codebaseScan
      const checked = await identifyCodebase(ctx, workspace, recorded, exec.signal)
      if (checked?.fingerprint === recorded.fingerprint && checked?.directory === recorded.directory) {
        const scanDocs = docs.filter(doc => stage.files.includes(doc.name))
        const snapshot = cachedScan ?? await codekb.publish(workspace, recorded, scanDocs, exec)
        reusedFolder = snapshot.folder
        sharedFiles = snapshot.docs.map(({ path, sha256 }) => ({ path, sha256 }))
        docs = docs.filter(doc => !stage.files.includes(doc.name))
        docs.push({ name: 'codekb-reference.md', content: `# 仓库知识库引用\n\n${snapshot.folder}\n` })
      } else if (cachedScan) {
        throw new WorkflowError('仓库代码已变化，请重新核对仓库知识库。')
      }
    }
    if (stage.id === '3.1' && current.acceptedVerification.source
      !== await sourceVersionFor(workspace, current.implementation, exec.signal)) {
      throw new WorkflowError('准备发布计划时受检代码发生变化，请重新验收。')
    }
    if (isVerificationStage(stage.id) && current.sourceBaseline && !(stage.lightweight && stage.id === '2.7')) {
      const snapshot = await sourceFor(workspace, current.implementation, exec.signal)
      if (source && source !== snapshot.version) throw new WorkflowError('提交期间代码已变化，请重新验证。')
      const manifest = lightweightManifest ?? await changeManifest(workspace, current, snapshot, exec.signal)
      docs = docs.filter(doc => doc.name !== manifest.name)
      docs.push(manifest)
    }
    if (implementation) {
      const baseline = await sourceFor(workspace, implementation, exec.signal)
      const latest = baseline.version
      if (stage.lightweight) docs.push({ name: 'source-baseline.json', content: JSON.stringify(baseline.records) })
      if (source && source !== latest) throw new WorkflowError('评审后源码已变化，请重新提交编码计划。')
      source = latest
    }
    if (stage.lightweight && stage.id === '2.7' && source !== await sourceVersionFor(workspace, current.implementation, exec.signal)) {
      throw new WorkflowError('验证后源码已变化，请重新核对结果。')
    }
    checkEvidence(workspace, current.plan)
    const files = [...sharedFiles, ...await writeArtifacts(ctx, workspace, current, docs, exec)]
    exec.signal.throwIfAborted()
    if (exec.report) current.reports[exec.report.revision] = exec.report.key
    if (outcome === 'failed' && args.test?.acceptFailure) {
      current.artifacts[stage.id] = files
      const answer = await recoveryQuestion(exec, stage.lightweight ? '保留失败结论和补验要求，结束本次任务？' : '接受本次测试失败并进入结果验收？',
        [['接受测试失败', stage.lightweight ? '在发布计划中保留风险，实际发布前需补验。' : '保留原失败结果与处理安排，随后另行验收。'], ['留在测试阶段', '继续修复或重跑。']],
        [summary, followUp, ...evidence.filter(run => run.outcome === 'failed').map(run => `${run.id} · ${run.callId ?? '需重跑'}`)].join('\n'))
      event(current, answer.choice === '接受测试失败' ? '同意接受真实测试失败' : '保留当前验证阶段', session,
        { stage: stage.id, decision: answer.decision, approval: answer.choice, source, plan: current.planDigest, evidence, followUp, files })
      store.commit(state, current)
      if (answer.choice !== '接受测试失败') return { notice: '仍在构建与测试阶段，可处理失败项后重跑。', ...taskView(current) }
      if (source !== await sourceVersionFor(workspace, current.implementation, exec.signal)) {
        throw new WorkflowError('确认风险期间源码发生变化，请重新验证。')
      }
    } else if (outcome === 'failed') {
      current.artifacts[stage.id] = files
      event(current, '测试失败', session, { stage: stage.id, summary, evidence, files, ...(repair ? { repair } : {}) })
      store.commit(state, current)
      if (current.single) return { notice: '测试未通过。可以诊断或重跑，跨阶段修复前先终止独立执行。', ...taskView(current) }
      if (!repair?.fix) return { notice: '测试未通过。可读取输出后诊断、重跑、修订计划，或请求人工接受真实失败。', ...taskView(current) }
      return reopenOrStay(workspace, state, current, repair, files, evidence, source, exec)
    }
    if (stage.lightweight && stage.id === '2.7' && (outcome !== 'passed' || checkNotices?.length)) {
      stage.gate = '测试结果验收'
    }
    if (stage.lightweight && !stage.gate) {
      if (stage.id === '2.5') {
        current.implementation = implementation
        current.sourceBaseline = files.find(file => file.path.endsWith('/source-baseline.json'))
        current.planDigest = approvalDigest(implementation, files)
      } else if (stage.id === '2.6') {
        current.implementationSource = source
        delete current.codingFeedback
      } else if (stage.id === '2.7') {
        if (outcome === 'failed') {
          current.testRisk = { outcome, summary, followUp, checks: evidence.filter(run => run.outcome !== 'passed') }
          files.push(...await writeArtifacts(ctx, workspace, current,
            [{ name: '发布计划.md', content: renderReleasePlan(current, args.release) }], exec))
        }
        current.acceptedVerification = { outcome, source, plan: current.planDigest }
        delete current.repairInProgress
      }
    }
    if (stage.gate) {
      current.pending = { files, summary, ...(selection.decisions && { decisions: selection.decisions }), ...(domainReferences && { domainReferences, domainBindings: selection.bindings }), inputs: { implementation: args.implementation, test: args.test, fulfillments: args.fulfillments, release: args.release }, ...(implementation === undefined ? {} : { scopes, implementation, source }),
        ...(checksDigest === undefined ? {} : { checksDigest, checkNotices }),
        ...(peerReview ? { review: peerReview } : {}), ...(stage.id === '2.7' ? { outcome, evidence, source, plan: current.planDigest } : {}), ...(followUp ? { followUp } : {}) }
      event(current, '待确认', session, { stage: stage.id, files, checks: sensorResults })
      store.commit(state, current)
      return review(workspace, current, exec)
    }
    current.artifacts[stage.id] = files
    advance(current, session, { files, checks: sensorResults, ...(stage.lightweight && { summary, source, evidence, outcome, followUp }), ...(reusedFolder ? { codekb: reusedFolder, reused: Boolean(cachedScan) } : {}) })
    store.commit(state, current)
    return taskView(current)
  }

  async function execute(args, execution, commandMessageId) {
    let workspace
    let acquired = false
    let previousRevision
    let previousTaskId
    let previousTask
    let exec
    let session
    try {
      if (args?.queue !== undefined && !['start', 'triage'].includes(args.action) && !(args.action === 'intake' && args.resolution === 'compose')) {
        throw new WorkflowError('队列只能在研发请求首次分流时确认。')
      }
      if ((args?.reference || args?.disclosure) && (args.action !== 'status' || (args.reference && args.disclosure))) throw new WorkflowError('参考表和披露查询须分别使用 status。')
      if (!actions.includes(args?.action) && !(commandMessageId && ['single','end_single'].includes(args?.action))) throw new WorkflowError('未识别的研发流程操作。')
      if (!execution.agent || !execution.agent.session.id || execution.agent.session.header.origin === 'subagent') {
        throw new WorkflowError('研发流程只能在用户的主对话中执行。')
      }
      session = String(execution.agent.session.id)
      const signal = AbortSignal.any([execution.signal, lifetime.signal])
      exec = { ...execution, signal }
      signal.throwIfAborted()
      if (args.action === 'read_verification_output') {
        return foreground.readOutput(exec.agent, required(args.callId, '验证调用编号', 100), args.stream, args.offset)
      }
      const cwd = await ctx.workingDirectory.ensure(exec.agent, signal)
      workspace = ctx.fs.processPath(await ctx.fs.resolve(cwd, { signal }))
      if (!isAbsolute(workspace)) throw new WorkflowError('当前工作区必须位于本地文件系统。')
      if (args.action === 'status' && args.disclosure === true) return disclosureStatus(exec.agent.session)
      if (args.action === 'status' && args.reference === true) {
        const invalidPresets = []
        const presets = loadPresets(workspace, invalidPresets, ctx.logger)
        return pageDirective({ kind: 'reference', tables: workflowReference(), presets, invalidPresets },
          args, {}, { action: 'status', reference: true })
      }
      const chat = execution.agent.session
      const book = requests.data(chat, workspace)
      if (args.action === 'next') exec.entryState = store.load(workspace)
      const tasks = exec.entryState ? Object.values(exec.entryState.tasks) : []
      if (args.action === 'next') requests.recover(chat, tasks)
      let pending = book.open
      if (!pending && args.action === 'next' && !args.requestId && args.request && !args.offset) {
        const current = tasks.find(task => task.status === 'active' && task.owner === session)
        if (current) pending = requests.routeUnrecognized(chat, current, args.request)
      }
      if (!pending && !commandMessageId && args.action === 'next' && !args.requestId && !args.offset && !book.deferred.length
        && !tasks.some(task => task.status === 'active')) {
        pending = requests.fallback(chat, args.request === undefined ? undefined : required(args.request, '待分流请求', 120_000))
      }
      if (args.action === 'next' && !pending && book.deferred.length && !args.request && !args.offset
        && !tasks.some(task => task.status === 'active')) {
        pending = requests.take(chat, args.requestId ?? book.deferred[0].id)
      }
      if (pending && args.requestId === undefined && (args.action === 'intake' ||
        args.action === 'start' && pending.proposal && args.proposalId === digest(JSON.stringify(pending.proposal)))) {
        args = { ...args, requestId: pending.id }
      }
      if (args.action === 'intake' && pending && args.requestId === pending.id && args.resolution === undefined) {
        const calls = requestCalls(pending)
        const candidate = pending.state === 'routing' ? { action: 'intake', requestId: pending.id, resolution: 'relate', relation: '' }
          : calls.proposeCall ?? calls.closeCall
        return { kind: 'correct', committed: false, missingFields: ['resolution'], issues: ['缺少分流动作 resolution，请按意图选择返回的调用。'],
          nextCall: candidate, ...calls }
      }
      if (args.proposalId && (!args.requestId || args.action !== 'start')) throw new WorkflowError('请使用对应分流提案的启动指令。')
      if (args.requestId !== undefined && args.requestId !== pending?.id) {
        if (args.action === 'start') {
          const started = Object.values(store.load(workspace).tasks).find(task => task.owner === session && task.requestId === args.requestId)
          if (started) return compactReceipt({ ...taskView(started), replayed: true, committed: false }, session)
        }
        throw new WorkflowError('分流请求已过期，请重新调用 next。')
      }
      if (pending && !pending.explicit && pending.intent !== 'consultation' && args.action === 'start' && args.reviewId && args.candidateId && !pending.taskId) {
        requests.finish(chat, 'architecture')
        pending = undefined
      }
      if (pending && !commandMessageId) {
        if (args.action === 'start' && (args.reviewId !== undefined || args.candidateId !== undefined)) {
          throw new WorkflowError('架构体检和当前研发请求须分别确认，不能混用。')
        }
        exec.intake = pending
        if (args.request !== undefined && (typeof args.request !== 'string' || args.request.trim() !== pending.text)) throw new WorkflowError('请求与真人原文不一致，请按 triageCall 重新分流。')
        if (pending.intent === 'consultation' && !['next', 'intake', 'read_details', 'status'].includes(args.action)) throw new WorkflowError('只读查证不能启动或推进任务。')
        if (args.action === 'start') {
          if (!pending.checked) throw new WorkflowError(firstCall)
          if (!['previewed', 'proposed'].includes(pending.state)) {
            throw new WorkflowError('请先按 triageCall 调用 td_aidlc 的 next，带入原始请求完成分流。')
          }
          if (!args.requestId && !args.request) throw new WorkflowError('请携带分流请求编号或原文。')
          if (pending.explicit && !pending.proposal) throw new WorkflowError('请先按 proposeCall 或 composeCall 推荐路线。')
          if (pending.route && args.queue && args.queue[0]?.route !== pending.route) throw new WorkflowError('队列首项须保留指定路线。')
          if (args.proposalId !== (pending.proposal && digest(JSON.stringify(pending.proposal)))) throw new WorkflowError('分流提案已过期，请重新调用 next。')
          if (pending.proposal) {
            if (!args.requestId || args.route || args.queue || args.triage || args.title || args.assessment) throw new WorkflowError('请原样使用已推荐方案的 nextCall。')
            args = { ...args, ...pending.proposal }
          }
          args = { ...args, requestId: pending.id, request: pending.text }
        } else if (!['next', 'intake', 'status', 'read_details', 'pause', 'resume', 'architecture', 'rank_architecture'].includes(args.action)) {
          throw new WorkflowError(pending.state === 'routing' ? '请先通过 next 判断请求归属。' : beforeStart)
        }
      }
      if (!['next', 'status', 'read_details', 'architecture', 'rank_architecture'].includes(args.action)) {
        if (ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session }).mode === 'read-only') {
          throw new WorkflowError('只读会话只能查看研发流程状态。')
        }
        if (busy.has(workspace)) throw new WorkflowError('这个工作区已有研发流程操作正在处理，请等待它完成。')
        busy.add(workspace)
        acquired = true
        const owned = Object.values(store.load(workspace).tasks).filter(task => task.owner === session && task.status === 'active')
        const active = owned.length === 1 ? owned[0] : undefined
        previousTask = active
        previousRevision = active?.revision
        previousTaskId = active?.id
        if (active && !args.reportId && args.outcome !== 'skip' && (args.taskId === undefined || args.taskId === active.id)) {
          const template = args.action === 'set_repair_mode' ? { revision: active.revision } : taskView(active).stageCalls?.[args.action]
          const submitting = ['report', 'submit'].includes(args.action)
          if (template && (!submitting || args.stage === stageOf(active).id)) {
            args = { ...args }
            if (args.taskId === undefined && template.taskId !== undefined) args.taskId = active.id
            if (args.revision === undefined && template.revision !== undefined) args.revision = active.revision
            if (args.action === 'analyze_reverse' && args.scan === undefined && active.scanScope && stageOf(active).id === '1.1') {
              args.scan = active.scanScope
            }
          }
        }
        if (active && (args.action === 'submit' || args.action === 'report') && args.reportId === undefined
          && args.outcome !== 'skip' && (args.stage === undefined || args.revision === undefined)) {
          const correction = submissionCorrection(taskView(active), args)
          if (correction) return held(active, 'submit') ?? correction
        }
      }
      const result = await handle(workspace, args, exec, commandMessageId)
      if (pending && requests.get(chat) === pending) {
        if (args.action === 'next' && !result.error && result.kind !== 'correct') {
          const changed = !pending.checked
          const previousState = pending.state
          pending.checked = true
          if ((args.request || args.requestId) && (result.kind === 'triage' && result.preview || result.kind === 'continue' && !result.nextCall)) {
            if (pending.state !== 'proposed') pending.state = 'previewed'
          }
          if (changed || previousState !== pending.state) requests.save(chat)
        }
        if (args.action === 'resume' && result.status === 'active') requests.finish(chat, 'resumed')
      }
      if (args.action === 'next' || result.reason === 'refusal_limit') return result
      if (previousTask && result.id === previousTask.id && (result.status === 'completed'
        || result.stage?.id && result.stage.id !== stageOf(previousTask).id)) {
        for (const outcome of ['submit', 'skip']) refusals.delete(targetKey(previousTask, outcome))
        refusals.delete(reviewKey(previousTask))
      }
      if (result.status === 'active' && result.memoryPath && !result.error) {
        try {
          await stageMemory(ctx, artifactTarget, workspace, result.memoryPath, exec)
        } catch (error) {
          ctx.logger.warn('任务状态已经提交，阶段日志初始化失败\n%s', error instanceof Error ? error.stack : String(error))
          result.notice = [result.notice, '任务状态已保存，阶段日志暂未初始化。'].filter(Boolean).join(' ')
        }
      }
      if (result.revision !== undefined && acquired) result.committed = result.id !== previousTaskId || result.revision !== previousRevision
      if (exec.report && (result.error || result.issues?.length)) {
        return correction(exec.report, result, session)
      }
      if (exec.report) refusals.delete(targetKey(previousTask, exec.report.outcome))
      else if (previousTask && args.action === 'submit' && !result.error) {
        refusals.delete(targetKey(previousTask, args.action))
      }
      if (result.lastSingle && result.lastSingle.revision === result.revision && !result.single) {
        return { kind: 'done', taskId: result.id, single: result.lastSingle, committed: !result.replayed,
          artifacts: result.lastSingle.files, ...(result.status === 'paused' && {
            notice: '独立阶段已结束。等待用户继续主任务，恢复时核验原审批依据。',
            resumeCall: { action: 'resume', taskId: result.id } }) }
      }
      // 仅由本次已提交的结束或阻塞触发调度。重放、查询、人工暂停都不推进队列。
      if (result.queueId && (result.status === 'completed' || result.blockedReason)) {
        const state = store.load(workspace)
        const finished = state.tasks[result.id]
        const progress = previousTaskId === result.id && !result.replayed && result.committed
          && finished?.revision === result.revision && finished.owner === session
        if (progress) startNext(state, result.queueId, session, store, event)
        const queue = queueView(state, result.queueId)
        const active = queue.items.find(item => item.status === 'active')
        const continuing = active && state.tasks[active.taskId].owner === session
        if (queue.status !== 'completed') return compactReceipt({
          kind: continuing ? 'queue_next' : 'parked', committed: Boolean(progress), taskId: result.id, queueId: result.queueId,
          ...(result.replayed && { replayed: true }), ...(result.notice && { notice: result.notice }),
          queue, ...(continuing && { nextCall: { action: 'next' } }),
          ...(result.status === 'completed' && { artifacts: result.artifacts, testRisk: result.testRisk }),
        }, session)
        result.queue = queue
      }
      if (args.action === 'report') {
        const receipt = { committed: !result.replayed && result.committed === true,
          ...(result.replayed && { replayed: true }), ...(result.notice && { notice: result.notice }) }
        if (result.pending) return { ...receipt, kind: 'waiting', reason: 'approval', taskId: result.id,
          revision: result.revision, reviewCall: { action: 'review', taskId: result.id, revision: result.revision } }
        if (result.status === 'completed') return { ...receipt, kind: 'done', taskId: result.id, ...(result.queue && { queue: result.queue }), artifacts: isLightweight(result)
          ? Object.values(result.artifacts).flat().filter(file => file.path.endsWith('.md')) : result.artifacts['3.1'] ?? result.artifacts['2.7'],
          ...(isLightweight(result) && { outcome: result.decisions.findLast(event => event.stage === '2.7' && event.outcome)?.outcome ?? null, testRisk: result.testRisk }) }
        if (result.status === 'paused') return { ...receipt, kind: 'parked', taskId: result.id }
        const snapshot = await status(workspace, store.load(workspace), session, exec)
        if (snapshot.active && !snapshot.active.pending && !snapshot.active.stage.intake) {
          const upcoming = teamKnowledge.resolve(workspace, chat, knowledgeScope(snapshot.active, snapshot.active.stage))
          if (upcoming.step) {
            const header = { taskId: snapshot.active.id, revision: snapshot.active.revision }
            return { ...receipt, ...pageDirective({ ...upcoming.step, ...header, request: snapshot.active.request }, {}, header) }
          }
        }
        return { ...receipt, ...stageDirective(snapshot, {}) }
      }
      return compactReceipt(result, session)
    } catch (error) {
      ctx.logger.warn('研发流程操作失败\n%s', error?.cause ? inspect(error, { depth: 5 }) : error instanceof Error ? error.stack : String(error))
      if (execution.signal.aborted) execution.signal.throwIfAborted()
      const expected = error instanceof WorkflowError
      const result = { error: expected ? error.message : '研发流程操作失败。请查看 DSH Host 日志。',
        errorCode: expected ? error.code ?? 'workflow_input' : 'host_failure', committed: false }
      if (expected) {
        result.issues = error.cause instanceof AggregateError ? error.cause.errors.map(issue => issue.message) : [error.message]
      }
      if (acquired) {
        try {
          const tasks = store.load(workspace).tasks
          const persisted = tasks[previousTaskId] ?? Object.values(tasks).find(task => task.owner === session && task.status === 'active')
          const active = persisted && taskView(persisted)
          if (active && (args.taskId === undefined || args.taskId === active.id)) {
            const { stage, revision, stageCalls, artifactDirectory } = active
            const committed = active.id !== previousTaskId || revision !== previousRevision
            Object.assign(result, { stage, revision, stageCalls, committed, ...(artifactDirectory ? { artifactDirectory } : {}) })
            if (args.revision !== undefined && args.revision !== revision && !committed) result.errorCode = 'stale_revision'
            if (expected && !committed && !['report', 'submit'].includes(args.action)) {
              const template = stageCalls?.[args.action]
              result.nextCall = result.errorCode === 'stale_revision' ? { action: 'next' }
                : args.action.startsWith('dispatch_') && stageCalls?.integrate_units ? stageCalls.integrate_units
                  : template ?? { action: 'next' }
              if (template?.scan && (!args.scan?.reposPath || !args.scan?.paths?.length)) {
                result.missingFields = [!args.scan?.reposPath && 'scan.reposPath', !args.scan?.paths?.length && 'scan.paths'].filter(Boolean)
              }
              if (args.action === 'discard_unit_wave' && !args.reason?.trim()) result.missingFields = ['reason']
            }
          }
        } catch (stateError) {
          ctx.logger.warn('无法读取提交退回后的任务状态\n%s', stateError instanceof Error ? stateError.stack : String(stateError))
        }
      }
      if (['report', 'next'].includes(args?.action)) {
        if (!expected || args.action === 'next') return { ...compactReceipt(result, session), kind: 'error' }
        if (exec?.report && !result.committed && result.errorCode !== 'stale_revision') {
          if (exec.report.blocking) {
            result.issueKeys = exec.report.blocking.map(item => 'review.' + item.artifact)
            result.issues = exec.report.blocking.map(item => `${item.id} ${item.artifact}：${item.finding}。处理建议：${item.remedy}`)
          }
          return correction(exec.report, result, session)
        }
        const { error, ...receipt } = compactReceipt(result, session)
        const nextCall = receipt.errorCode === 'missing_skip_stage' && receipt.stageCalls?.skip
          ? { ...receipt.stageCalls.skip, reason: args.reason ?? '' } : { action: 'next' }
        return { ...receipt, kind: 'correct', nextCall }
      }
      return compactReceipt(result, session)
    } finally {
      if (acquired) busy.delete(workspace)
    }
  }

  // 只接受进入本轮的真人原始消息，模型工具不能声明免确认执行。
  ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
    const decision = await next()
    if (decision.kind !== 'enter' || signal.aborted) return decision
    if (agent.session.header?.origin === 'subagent') return decision
    const sent = messages.findLast(message => message.source?.kind === 'user' && message.id
      && decision.messages.some(item => item.id === message.id && item.source?.kind === 'user'))
    const admitted = Boolean(sent)
    const text = admitted ? sent.content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim() : ''
    if (admitted) {
      stageOnly.delete(agent.session)
      guidance.delete(agent.session)
      architectureSessions.delete(agent.session)
    }
    if (/^\/architecture(?:\s|$)/u.test(text)) architectureSessions.add(agent.session)
    if (architectureSessions.has(agent.session)) {
      // 后续工具步骤继续只读，不注入已有研发任务的推进指令。
      if (!admitted) {
        const step = guidance.get(agent.session) ?? { kind: 'architecture' }
        const knowledge = teamKnowledge.get(agent.session)
        const team = knowledge?.operation === 'architecture' ? knowledge.selected : []
        const extra = missingGuidance(agent.session, decision.messages, { ...step, team, inline: knowledge?.inline })
        return extra ? appendGuide(decision, extra) : decision
      }
      requests.accept(agent.session, String(sent.id), text)
      const instruction = { id: randomUUID(), role: 'user', source: { kind: 'skill-invocation', name: skill.name, form: 'instructions' },
        content: [{ type: 'text', text: skill.content + '\n' + missingGuidance(agent.session, decision.messages, { kind: 'architecture' }) + '\n本轮只执行 /architecture，停止在候选报告。' }] }
      return { ...decision, messages: [...decision.messages, instruction] }
    }
    const cwd = ctx.workingDirectory.get?.(agent.session)
    let active
    let paused
    try {
      if (cwd) {
        const tasks = Object.values(store.load(realpathSync(cwd)).tasks)
        active = tasks.find(task => task.owner === String(agent.session.id) && task.status === 'active')
        requests.recover(agent.session, tasks)
        if (!active && /^(?:继续|恢复)(?:主任务|原任务)?[。！!]?$/u.test(text) && !requests.get(agent.session)) {
          const candidates = tasks.filter(task => task.owner === String(agent.session.id) && task.status === 'paused' && task.resumeCheck)
          if (candidates.length === 1) paused = candidates[0]
        }
      }
    } catch (error) {
      ctx.logger.warn('恢复研发指引失败\n%s', error instanceof Error ? error.stack : String(error))
    }
    if (paused) {
      return appendGuide(decision, '用户要求继续主任务。只调用 td_aidlc(' +
        JSON.stringify({ action: 'resume', taskId: paused.id }) + ')，待真人确认并核验审批依据后再按回执执行。')
    }
    const command = admitted && stageCommand(text)
    if (command) {
      if (!command.request) {
        stageOnly.add(agent.session)
        const stage = stageSkill(command.stage)
        const shown = decision.messages.some(message => message.source?.kind === 'skill-invocation' && message.source.name === stage.name)
        return appendGuide(decision, '本轮仅查看阶段指引，不启动或推进工作流。' + (shown ? '' : '\n' + stage.content))
      }
      const result = await execute({ action: 'single', ...command }, { agent, signal }, String(sent.id))
      if (result.kind !== 'single_started') stageOnly.add(agent.session)
      return appendGuide(decision, result.kind === 'single_started'
        ? skill.content + '\n独立阶段已启动。原已批计划限定源码改动范围，目标冲突时停止。只调用 td_aidlc({"action":"next"}) 核对本次编号及工作范围，完成后停下。\n' + JSON.stringify(result)
        : '未启动独立阶段，说明原因并停下。' + JSON.stringify(result))
    }
    if (stageOnly.has(agent.session)) return decision
    if (active?.single && text === '/pause') {
      const result = await execute({ action: 'end_single' }, { agent, signal }, String(sent.id))
      stageOnly.add(agent.session)
      return appendGuide(decision, '按终止回执告知用户并停下。' + JSON.stringify(result))
    }
    const resume = /^(?:继续|放弃本次)(提交|跳过)[。！!]?$/u.exec(text)
    if (active && resume) {
      refusals.delete(targetKey(active, resume[1] === '跳过' ? 'skip' : 'submit'))
      if (resume[1] === '提交') refusals.delete(reviewKey(active))
    }
    if (admitted && !active?.single && !(active && resume)) {
      requests.accept(agent.session, String(sent.id), text, active)
      if (text === '/pause') {
        await execute({ action: 'pause' }, { agent, signal }, String(sent.id))
        return decision
      }
    }
    const observed = guidance.get(agent.session)
    if (!active && !requests.get(agent.session) && !requests.data(agent.session).deferred.length && !observed) return decision
    const pending = requests.get(agent.session)
    const content = pending?.intent === 'candidate' && !pending.explicit && pending.state === 'received' && !pending.checked
      ? '结合本轮真人原话和上下文判断意图。普通问答直接回答，咨询和只读分析不得推进研发。可能涉及实施、故障、目标变化时，先调用 td_aidlc({"action":"next"})，按分流指令查证，明确授权后才能实施。'
      : workflowInstruction(agent.session, pending ? undefined : active, decision.messages)
      ?? (admitted && pending ? '本轮有新的研发输入，先调用 td_aidlc({"action":"next"})，按最新分流指令处理。' : undefined)
    const stage = active && stageOf(active)
    const step = observed ? { ...observed } : (pending ? { kind: ({ routing: 'routing', proposed: 'proposal', 'needs-info': 'waiting' })[pending.state] ?? 'start' } : active && {
      kind: active.recoveryChange ? 'recovery' : active.reassessment ? 'recompose'
        : active.pending ? 'review' : stage.intake ? 'triage' : 'run_stage',
      single: Boolean(active.single),
      stage: stage.id, route: active.route, lightweight: stage.lightweight, queueId: active.queueId,
      depth: active.plan.depth, mode: stage.id === '2.6' && (directCoding(active) || active.takeover) ? 'inline' : undefined,
    })
    const knowledge = teamKnowledge.get(agent.session)
    const operation = step?.kind === 'triage' && step.preview ? 'preview' : step?.kind
    if (step && knowledge && (operation === 'select_knowledge' || knowledge.operation === operation)) {
      step.team = knowledge.selected
      step.inline = knowledge.inline
    }
    if (active && !pending && step?.kind === 'run_stage' && stage.id === step.stage) {
      if (knowledge && knowledge.key === JSON.stringify([realpathSync(cwd), knowledgeScope(active, stage).key])) {
        step.team = knowledge.selected
      }
      step.taskId = active.id
      step.route = active.route
      step.constructionMode = constructionMode(active, stage)
      step.riskTopics = riskTopics(active)
      step.depth = active.plan.depth
      if (stage.id === '2.6') step.mode = directCoding(active) || active.takeover ? 'inline' : 'subagent'
    }
    const extra = step && missingGuidance(agent.session, decision.messages, step)
    const body = [content, extra].filter(Boolean).join('\n\n')
    return body ? appendGuide(decision, body) : decision
  }, { global: true })

  function appendGuide(decision, content) {
    const instruction = { id: randomUUID(), role: 'user', source: { kind: 'skill-invocation', name: skill.name, form: 'instructions' },
      content: [{ type: 'text', text: content }] }
    return { ...decision, messages: [...decision.messages, instruction] }
  }

  ctx.effect(() => () => lifetime.abort())
  ctx.effect(() => ctx.systemPrompt.section({
    name: `${name}:routing`, order: 100, interpolate: false, text: description,
    retirement: '公司研发流程插件的对话路由规则已停用。',
  }))
  ctx.on('tools/result', (exec, result) => {
    foreground.observe(exec, result)
    patches.observe(exec, result)
  }, { global: true })
  ctx.effect(() => ctx.tools.guard(execution => {
    if (stageOnly.has(execution.agent?.session) && !['read','grep','glob','readonly_bash','run_code','structured_output'].includes(execution.name)) {
      return '本轮仅查看阶段指引或报告阻断原因，禁止修改或推进。'
    }
    if (!architectureSessions.has(execution.agent?.session)) return
    if (['read', 'read_image', 'grep', 'glob', 'readonly_bash', 'run_code', 'structured_output'].includes(execution.name)) return
    if (execution.name === toolName && ['architecture', 'rank_architecture', 'read_details', 'status'].includes(execution.arguments?.action)) return
    return '架构体检仅允许只读查证和候选排序。请先展示报告，等待用户选择。'
  }))
  ctx.effect(() => ctx.tools.guard(reviewer.denial))
  ctx.effect(() => ctx.tools.guard(readOnlyAgents.denial))
  ctx.effect(() => ctx.tools.guard(unitExecution.denial))
  async function executeArtifactCommand(call, exec) {
    const { workspace, plan, id, revision, owner } = call
    const applied = []
    let locked = false
    try {
      if (busy.has(workspace)) throw new WorkflowError('阶段正在更新，请等待完成后再修改。')
      busy.add(workspace)
      locked = true
      function checkState() {
        const task = store.load(workspace).tasks[id]
        const policy = ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session })
        if (!task || task.owner !== owner || String(exec.agent.session.id) !== owner || task.revision !== revision
          || editableDirectory(task, stageOf(task)) !== plan.cwd || !policy || policy.mode === 'read-only') {
          throw new WorkflowError('阶段、审批或写入权限已变化，请重新读取当前任务。')
        }
        const checkpoint = summaryGate(workspace, task, stageOf(task))
        if (checkpoint && !checkpoint.confirmed && plan.paths.some(path => basename(path) !== checkpoint.file)) {
          throw new WorkflowError('问题文件已变化，请重新确认摘要。')
        }
        return policy
      }
      checkState()
      const originals = new Map()
      const records = new Map()
      for (const path of new Set([...plan.inputs, ...plan.paths])) {
        const info = regularFileInfo(workspace, path)
        if (info?.size > 640_000) throw new WorkflowError('阶段文件过大，请用文件工具分段处理。')
        const target = await artifactTarget(ctx, workspace, path, exec.signal)
        const stat = await ctx.fs.stat(target, exec.signal)
        if (plan.inputs.includes(path)) {
          if (!stat) throw new WorkflowError('请先创建 ' + path + ' 再修改。')
          records.set(path, ['文件'])
        }
        originals.set(path, { target, version: stat?.version, text: stat && await ctx.fs.readText(target, exec.signal) })
      }
      const { outputs, stdout, stderr, exitCode } = await runIsolatedWrite(ctx, workspace, plan, { records }, exec)
      for (const { text } of outputs) {
        if (text.length > 160_000) throw new WorkflowError('阶段产物超过 160000 字符，请缩小修改范围。')
      }
      for (const [path, { target, version, text }] of originals) {
        regularFileInfo(workspace, path)
        const stat = await ctx.fs.stat(target, exec.signal)
        if (stat?.version !== version || (stat && await ctx.fs.readText(target, exec.signal) !== text)) {
          throw new WorkflowError('文件已在其他地方修改，请重新读取 ' + path)
        }
      }
      for (const { path, text } of outputs) {
        const original = originals.get(path)
        if (text === original.text) continue
        const policy = checkState()
        regularFileInfo(workspace, path)
        const expected = original.version === undefined ? { kind: 'createIfAbsent' } : { kind: 'replaceIfVersion', version: original.version }
        await ctx.fs.writeText(original.target, text, expected, exec.signal, policy)
        applied.push(path)
      }
      const value = { kind: 'foreground', cwd: join(workspace, plan.cwd), exitCode, timedOut: false, aborted: false,
        signal: null, timeoutMs: 120_000, stdout, stderr, changedPaths: applied,
        sandbox: { mode: 'workspace-write', enforcement: 'full', denied: false } }
      return { isError: false, value, content: [{ type: 'text', text: [exitCode === 1 ? '已写回阶段产物，检索无匹配。' : '已核对阶段产物。', ...applied, stdout?.text, stderr?.text].filter(Boolean).join('\n') }] }
    } catch (error) {
      ctx.logger.warn('阶段文档隔离修改失败\n%s\n入参 %s\n已写回 %s', error.stack, JSON.stringify(plan), JSON.stringify(applied))
      const message = (error instanceof WorkflowError ? error.message : '无法安全写回阶段文档。')
        + (applied.length ? '已修改：' + applied.join('、') + '。' : '') + '请先用 read 核对，再用 edit 修改剩余文件。'
      return { isError: true, error: { message }, content: [{ type: 'text', text: message }] }
    } finally {
      if (locked) busy.delete(workspace)
    }
  }

  ctx.on('tools/execute', async (execution, next) => {
    const writing = destinations(execution).length || execution.name === 'bash'
    const cwd = writing && execution.agent && ctx.workingDirectory.get?.(execution.agent.session)
    if (!cwd) return executeHostTool(execution, next)
    const workspace = realpathSync(cwd)
    writes.set(workspace, (writes.get(workspace) ?? 0) + 1)
    try {
      return await executeHostTool(execution, next)
    } finally {
      const left = writes.get(workspace) - 1
      if (left) writes.set(workspace, left)
      else writes.delete(workspace)
    }
  }, { global: true })

  async function executeHostTool(execution, next) {
    if (domainEdits.has(execution.token)) {
      try {
        return await domainEdits.execute(execution, next)
      } catch (error) {
        ctx.logger.warn('领域文档编辑失败\n%s', error instanceof Error ? error.stack : String(error))
        const message = error instanceof WorkflowError ? error.message : '无法完成领域文档编辑，请核对文件与任务状态。'
        return { isError: true, error: { message }, content: [{ type: 'text', text: message }] }
      }
    }
    const patch = patchCalls.get(execution.token)
    if (patch) {
      const original = await next()
      return patches.recover(execution, original, async path => {
        const { workspace, targets, revision, id } = patch
        const task = store.load(workspace).tasks[id]
        if (!targets.includes(path) || !task || task.revision !== revision || task.pending || task.status !== 'active'
          || task.owner !== String(execution.agent.session.id) || busy.has(workspace)) return
        const local = relative(workspace, resolve(workspace, path))
        const info = regularFileInfo(workspace, local)
        if (!info || info.size > 640_000) return
        const target = await artifactTarget(ctx, workspace, local, execution.signal)
        return { path: local, text: await ctx.fs.readText(target, execution.signal) }
      })
    }
    const call = artifactCalls.get(execution.token)
    if (call) return executeArtifactCommand(call, execution)
    const readonly = readonlyCalls.get(execution.token)
    if (!readonly) return next()
    const { description, ...args } = readonly
    const result = await readonlyTool.execute(args, execution)
    if (result.error) return { isError: true, error: { message: result.error },
      content: [{ type: 'text', text: result.error }] }
    const { cwd, exitCode, timedOut, stdout, stderr, denied, stdoutTruncated, stderrTruncated } = result
    const value = { kind: 'foreground', cwd, exitCode, timedOut, aborted: false, signal: null, timeoutMs: 30_000,
      stdout: { text: stdout, truncated: stdoutTruncated }, stderr: { text: stderr, truncated: stderrTruncated },
      sandbox: { mode: 'read-only', enforcement: 'full', denied } }
    const status = timedOut ? '只读终端超时' : `只读终端退出状态 ${exitCode}`
    return { isError: false, value, content: [{ type: 'text', text: [description, status, stdout, stderr].filter(Boolean).join('\n') }] }
  }
  ctx.effect(() => ctx.tools.guard(execution => {
    const agent = execution.agent
    if (!agent) return undefined
    const pending = requests.get(agent.session)
    const viewing = execution.name === 'str_replace_editor' && execution.arguments?.command === 'view'
    // run_code 只承载 PTC 调用，实际工具仍会逐个通过守卫。
    if (execution.name === 'plugin_manager' && execution.arguments?.action === 'list_plugins') return undefined
    if (pending && !['run_code', toolName].includes(execution.name)) {
      if (!pending.checked && !['read','grep','glob','readonly_bash'].includes(execution.name)) return firstCall
      if (execution.name === 'bash' && execution.host === undefined && typeof execution.token === 'symbol') {
        const readonly = readonlyBashArgs(execution.arguments)
        if (readonly) {
          readonlyCalls.set(execution.token, readonly)
          return undefined
        }
      }
      if (!ordinaryTools.has(execution.name) && !viewing) return beforeStart
    }
    const asking = execution.name === 'ask_user_question' && Array.isArray(execution.arguments?.questions)
    if ((!asking && ordinaryTools.has(execution.name)) || viewing) return undefined
    try {
      const cwd = ctx.workingDirectory.get?.(agent.session)
      if (!cwd) return undefined
      const workspace = realpathSync(cwd)
      const state = store.load(workspace)
      const tasks = Object.values(state.tasks)
      if (state.blockedOwners.has(String(agent.session.id)) && !asking) return isolated
      if (state.isolatedTasks.length && destinations(execution).some(path =>
        state.isolatedTasks.some(item => item.intentDirectory === workflowDestination(path, workspace)?.intent))) {
        return '该任务已隔离，请保留原件并通过 status 查看原因。'
      }
      const task = tasks.find(task => task.status === 'active' && task.owner === String(agent.session.id))
      if (!task && tasks.some(item => item.status === 'active' && item.single) &&
          !unitExecution.allowedTools(agent.session.id) && !foreground.permits(execution) && !asking) {
        return '独立阶段正在独占工作区，请等待完成。'
      }
      if (task && !task.pending && !needsTriage(task) && (asking || destinations(execution).length || execution.name === 'bash' && !readonlyBashArgs(execution.arguments))) {
        const knowledge = teamKnowledge.resolve(workspace, agent.session, knowledgeScope(task, stageOf(task)))
        if (knowledge.step) return '请先调用 next 核对团队知识的适用条件。'
      }
      if (asking) {
        if (task?.route === 'express' && stageOf(task).id === '2.5' && !task.pending) {
          return questionDenial(expressGraph(task.expressDecisions), execution.arguments.questions)
        }
        if (!task || stageOf(task).id !== '1.3' || task.pending || !task.intentDirectory) return undefined
        const path = join(editableDirectory(task, stageOf(task)), interviewFile)
        const info = regularFileInfo(workspace, path)
        if (!info || info.size > 640_000) return '请先写入有效的需求澄清文件，再用 next 核对可答题。'
        const graph = decisionGraph(readFileSync(join(workspace, path), 'utf8'), task.request)
        return questionDenial(graph, execution.arguments.questions)
      }
      const targets = destinations(execution)
      const localPaths = targets.map(path => relative(workspace, resolve(workspace, path)))
      if (localPaths.some(path => /^aidlc\/scopes(?:\/|$)/u.test(path))) return '请使用工作流确认卡或 save_scope 保存项目预设。'
      if (task && (task.planBlock || task.reassessment || task.recoveryChange)) return '实施授权已暂停，请先按 next 处理变更。'
      if (task?.excludedPaths?.length && overlaps(localPaths, task.excludedPaths)) return '用户已排除此路径，禁止修改。'
      if (localPaths.some(managedKnowledge)) {
        if (agent.session.header?.origin === 'subagent') return '共享领域资料只允许主对话维护。'
        if (task) {
          if (targets.length !== 1 || targets[0].split(/[\\/]/u).includes('..')) return '请单独使用 write 或 edit 维护领域资料。'
          return domainEdits.prepare(execution, workspace, task, localPaths[0])
        }
      }
      if (!task) {
        const shellWrite = execution.name === 'bash' && /(?:^|[;&|]\s*|\s)(?:rm|mv|cp|tee|touch|apply_patch|sed\s+-i|perl\s+-pi)\s|(?:^|[^&])>{1,2}\s*[^&\s]/u.test(execution.arguments?.command ?? '')
        const businessWrite = shellWrite && !readonlyBashArgs(execution.arguments) || localPaths.some(path => isProjectPath(path) && /(?:^|\/)(?:src|app|lib|test|tests)\/|\.(?:[cm]?[jt]sx?|vue|svelte|css|scss|html|java|kt|py|go|rs|rb|php|swift|sql|c|cpp|cs|h|sh)$/iu.test(path))
        if (businessWrite && agent.session.header?.origin !== 'subagent' && requests.fallback(agent.session)) return firstCall
        const protectedFiles = tasks.flatMap(item => item.pending?.files ?? [])
        if (protectedFiles.length && destinations(execution).some(path =>
          protectedFiles.some(file => resolve(workspace, path) === resolve(workspace, file.path)))) {
          return '该产物正在等待审批，已冻结。请在任务对话中要求修改。'
        }
        return undefined
      }
      checkEvidence(workspace, task.plan)
      if (foreground.permits(execution)) return undefined
      if (execution.name === 'subagent') {
        if (task.unitWave) return '当前有待处理的并行批次，请使用 stageCalls.integrate_units 或 stageCalls.discard_unit_wave。'
        const stage = stageOf(task).id
        if (needsTriage(task)) return '需求分流请由主对话只读查证，按 next 完成分流。'
        if (stage === '1.1' && !task.pending) return '请使用 stageCalls.analyze_reverse 调度逆向子代理，主对话也可使用 readonly_bash 盘点。'
        if (stage === '1.5' && !task.pending) return '需要比较接口方案时请使用 stageCalls.explore_interfaces。'
        if (stage === '1.3' && !task.pending) return '需求事实由主对话以产品角色直接只读查证。'
        if (stage === '2.6' && !task.pending && canDispatchUnits(task)) {
          return '请使用 td_aidlc 的 stageCalls.dispatch_unit 串行派发，或使用 stageCalls.dispatch_units 调度并行工作树。'
        }
        return '当前阶段请在主对话完成盘点。' + readOnlyGuidance
      }
      const stage = stageOf(task)
      if (constructionMode(task, stage) === 'unset' && (targets.length ||
          execution.name === 'bash' && !readonlyBashArgs(execution.arguments))) return chooseModeNotice
      if (isVerificationStage(stage.id) && !task.pending && (execution.name === 'bash' || destinations(execution).length)) {
        if (busy.has(workspace)) return '研发流程正在校验或更新状态，请等待完成后再写入。'
        for (const file of assertPlan(task)) {
          // 大型仓库的基线在验证和提交时核对，避免每次编辑都同步读取整个清单。
          if (stage.lightweight && file.path === task.sourceBaseline.path) continue
          if (!matchesArtifact(readFileSync(approvedPath(workspace, file.path), 'utf8'), file.sha256)) return '批准后的编码计划已变更，请回退编码计划。'
        }
      }
      const takeover = task.takeover
      const implementing = stage.id === '2.6' && !task.pending && takeover?.owner === task.owner
        && takeover.plan === task.planDigest && task.unitWave?.items?.some(item => item.id === takeover.id
          && item.outcome === 'unavailable' && (item.tree?.cwd ?? workspace) === takeover.cwd)
      if (!implementing && execution.name === 'bash' && execution.host === undefined && typeof execution.token === 'symbol') {
        const readonly = readonlyBashArgs(execution.arguments)
        if (readonly) {
          readonlyCalls.set(execution.token, readonly)
          return undefined
        }
        const directory = editableDirectory(task, stage)
        const plan = directory && artifactBashPlan(execution.arguments, workspace, directory,
          new Set(submissionFiles(stage, task.route).map(file => file.name)))
        if (plan) {
          if (busy.has(workspace)) return '阶段正在更新，请等待完成后再修改。'
          const policy = ctx.get('sandboxPolicy')?.resolve({ session: agent.session })
          if (!policy || policy.mode === 'read-only') return '当前会话只允许读取，无法修改阶段文档。'
          for (const path of [...plan.inputs, ...plan.paths]) regularFileInfo(workspace, path)
          const checkpoint = summaryGate(workspace, task, stage)
          if (checkpoint && plan.paths.some(path => basename(path) !== checkpoint.file) &&
              (!checkpoint.confirmed || plan.paths.some(path => basename(path) === checkpoint.file))) return '请单独更新问题文件并用 confirm_summary 确认后再生成正式产物。'
          artifactCalls.set(execution.token, { plan, workspace, id: task.id, revision: task.revision, owner: task.owner })
          return undefined
        }
      }
      if (stage.id === '3.1' && (targets.some(path => basename(path) === '发布计划.md')
        || (execution.name === 'bash' && !readonlyBashArgs(execution.arguments)
          && execution.arguments?.command?.includes('发布计划.md')))) {
        const hold = held(task, 'submit')
        if (hold) return hold.notice
        const call = taskView(task).stageCalls.report
        if (call) return '发布计划.md 由插件自动生成，无需手工写入。请保留已有内容，在以下调用中填写 summary 和 release：td_aidlc(' + JSON.stringify(call) + ')。'
      }
      if (implementing && (execution.name === 'bash' || targets.length)) {
        const root = task.takeover.cwd
        if (task.excludedPaths?.length && (execution.name === 'bash' ||
            overlaps(targets.map(path => relative(root, resolve(workspace, path))), task.excludedPaths))) return '请用文件工具并遵守用户排除范围。'
        if (targets.some(path => !localFile(root, relative(root, resolve(workspace, path))))) return '仅允许修改已接管单元的工作区。'
        if (execution.name === 'bash' && root !== workspace) return '接管独立工作树时请用文件工具，避免修改原工作区。'
        if (execution.name === 'bash') return undefined
      }
      if (!targets.length || execution.host !== undefined) {
        if (execution.name === 'bash' && execution.host === undefined) return shellDenial(task, execution.arguments)
        return '当前工具没有可核对的本地文件操作范围。请使用只读终端、文件工具或获批的验证入口。'
      }
      const artifactDirectory = editableDirectory(task, stage)
      const artifactNames = artifactDirectory ? new Set(submissionFiles(stage, task.route).map(file => file.name)) : null
      const checkpoint = summaryGate(workspace, task, stage)
      if (checkpoint && targets.some(path => artifactNames?.has(basename(path)) && basename(path) !== checkpoint.file) &&
          (!checkpoint.confirmed || targets.some(path => basename(path) === checkpoint.file))) return '请单独更新问题文件并用 confirm_summary 确认后再生成正式产物。'
      let projectWrite = false
      for (const path of targets) {
        const folder = workflowDestination(path, workspace)
        if (folder?.intent === task.intentDirectory) {
          const local = relative(workspace, resolve(workspace, path)).split(sep).join('/')
          if (!artifactDirectory || local.slice(0, local.lastIndexOf('/')) !== artifactDirectory
            || path.split(/[\\/]/u).includes('..')) return '仅可编辑当前阶段未冻结的产物，请通过 td_aidlc 的 report 提交。'
          if (!artifactNames.has(basename(local))) return '文件名必须是本阶段定义的产物。'
          if (busy.has(workspace)) return '研发流程正在校验或更新状态，请等待完成后再写入。'
          regularFileInfo(workspace, local)
          continue
        }
        if (folder) return 'TD-DLC 阶段产物请通过 td_aidlc 的 report 提交。'
        projectWrite = true
      }
      if (!projectWrite && execution.name === 'apply_patch' && typeof execution.token === 'symbol'
        && execution.arguments.sandbox_permissions === undefined && execution.arguments.justification === undefined) {
        patchCalls.set(execution.token, { workspace, targets, revision: task.revision, id: task.id })
      }
      if (projectWrite && task.route === 'refactor' && stage.id === '2.6' && !task.pending) {
        const tests = task.implementation.checks.map(c => c.testPath).filter(Boolean)
        if (!task.refactorBaseline && execution.name === 'write' && localPaths.every(path =>
          tests.includes(path) && !lstatSync(approvedPath(workspace, path), { throwIfNoEntry: false }))) return undefined
        if (localPaths.some(path => tests.includes(path))) return '重构不能改写既有基线测试。'
      }
      if (projectWrite && directCoding(task) && stage.id === '2.6') {
        if (needsFixEvidence(task)) return '请先完成复现检查并通过 begin_fix 登记修复依据。'
        if (!localPaths.every(path => localFile(workspace, path)
          && task.implementation.paths.some(root => path === root || path.startsWith(root + '/')))) {
          return '仅可修改本次登记的项目路径。请先核对范围，必要时用 amend_plan 增补文件。'
        }
        return undefined
      }
      if (projectWrite && !implementing && task.implementation?.tdd && isVerificationStage(stage.id)) {
        return '请按 next 返回的入口派发或恢复验证。TDD 禁止主代理接管或跳过。'
      }
      if (projectWrite && !implementing) return isVerificationStage(stage.id) ? '请派发开发子代理实施或修复，主代理未获接管授权。' : '当前阶段未授权修改项目文件。'
    } catch (error) {
      ctx.logger.warn('研发流程写入门禁校验失败\n%s', error instanceof Error ? error.stack : String(error))
      return error instanceof WorkflowError ? error.message : '无法核对已批准的写入范围。'
    }
    return undefined
  }))
  ctx.effect(() => ctx.tools.register(readonlyTool))
  const output = { schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] }
  ctx.effect(() => ctx.tools.register({
    name: toolName,
    description: '公司研发流程。查询预设、角色和阶段用 status 加 reference=true，查看指引披露用 status 加 disclosure=true。/aidlc 自动分流，复制 requestId 和建议调用，intake 提交路线建议、组合方案、补问或已有任务归属。/architecture 用 architecture 只读体检，再用 rank_architecture 排序。研发任务首次调用 {"action":"next"}，按返回的 kind、nextCall 和阶段指引用 report 提交。lightweight 为真时自动生成文档，无固定阶段审批。',
    parameters, output,
    async execute(args, execution) {
      const result = await execute(args, execution)
      const chat = execution.agent?.session
      if (result.kind && !result.instruction) {
        const instruction = {
          correct: '先核对 issues，有 details 时读完整回执，一次修正全部问题，按 nextCall 重报。不得原样重试或重复已提交操作。',
          waiting: '停止推进，说明等待原因。仅按回执提供的条件和入口恢复。',
          parked: '任务已停放，等待真人要求恢复。',
          done: '汇报交付物、验证结果及未决风险，结束当前流程。',
          occupied: '工作区已有任务，停止推进并说明占用情况。',
        }[result.kind]
        if (instruction) result.instruction = instruction
      }
      if (result.isolatedTasks?.length) result.isolationNotice = '保留隔离原件，当前任务被隔离时用 status 查看目录和原因并停下，健康任务按当前指令继续。'
      if (args?.action === 'status' && (args.reference || args.disclosure)) return result
      if (chat) {
        if (result.kind === 'continue') {
          guidance.set(chat, result.guidance)
        } else if (['done','parked','occupied'].includes(result.kind)) guidance.delete(chat)
        else if (result.kind) guidance.set(chat, guidanceContext(result))
        else if (result.status || result.active) guidance.delete(chat)
      }
      return result
    },
  }))
}
