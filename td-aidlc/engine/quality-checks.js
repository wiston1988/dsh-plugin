import { join, matchesGlob } from 'node:path'
import { headings } from './artifact-checks.js'
import { WorkflowError } from './store.js'
const kinds = new Set(['artifact', 'heading', 'contains', 'excludes', 'command'])
const sensorId = /^[a-z0-9][a-z0-9-]{0,47}$/

async function readConfig(ctx, targetFor, workspace, path, signal) {
  const target = await targetFor(ctx, workspace, path, signal)
  const stat = await ctx.fs.stat(target, signal)
  if (!stat) return undefined
  if (stat.type !== 'file' || (stat.size ?? 0) > 64_000) throw new WorkflowError(`${path} 必须是小于 64 KB 的配置文件。`)
  return ctx.fs.readText(target, signal)
}

function validateCheck(check) {
  if (typeof check?.id !== 'string' || !sensorId.test(check.id) || !kinds.has(check.kind)
    || !['blocking', 'advisory'].includes(check.severity)
    || (check.allowOverride !== undefined && typeof check.allowOverride !== 'boolean')) {
    throw new WorkflowError('质量检查的编号、类型或严重性无效。')
  }
  if (check.kind === 'command') {
    if (typeof check.command !== 'string' || !check.command.trim() || check.command.length > 4000
      || (check.timeoutMs !== undefined && (!Number.isInteger(check.timeoutMs) || check.timeoutMs < 1000 || check.timeoutMs > 300_000))) {
      throw new WorkflowError(`质量检查 ${check.id} 的命令或超时无效。`)
    }
  } else if (typeof check.artifact !== 'string' || !check.artifact || /[/\\]/.test(check.artifact)
    || (check.kind !== 'artifact' && (typeof check.value !== 'string' || !check.value.trim() || check.value.length > 4000))) {
    throw new WorkflowError(`质量检查 ${check.id} 缺少有效的产物名或检查内容。`)
  }
}

function frontmatter(content, path, parseYaml) {
  const header = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(content)
  if (!header || !parseYaml) throw new WorkflowError(`${path} 需要可解析的 YAML 文件头。`)
  try {
    return parseYaml(header[1])
  } catch (error) {
    throw new WorkflowError(`${path} 的 YAML 文件头无效。`, { cause: error })
  }
}

export async function qualityChecks(ctx, targetFor, workspace, stage, signal, parseYaml) {
  const directory = stage.lightweight ? 'lightweight/' + stage.id : stage.directory
  const path = join('aidlc', 'stages', `${directory}.md`)
  const content = await readConfig(ctx, targetFor, workspace, path, signal)
  if (content === undefined) return []
  const ids = frontmatter(content, path, parseYaml)?.sensors
  if (!Array.isArray(ids) || ids.length > 80 || ids.some(id => typeof id !== 'string' || !sensorId.test(id))
    || new Set(ids).size !== ids.length) throw new WorkflowError(`${path} 的 sensors 必须是互不重复的检查编号列表。`)
  return Promise.all(ids.map(async id => {
    const file = join('aidlc', 'sensors', `aidlc-${id}.md`)
    const text = await readConfig(ctx, targetFor, workspace, file, signal)
    if (text === undefined) throw new WorkflowError(`${path} 引用了缺失的 Sensor ${id}。`)
    const manifest = frontmatter(text, file, parseYaml)
    const fireOn = manifest?.fire_on ?? 'write'
    if (manifest?.id !== id || manifest.kind !== 'deterministic' || !['write', 'gate'].includes(fireOn)
      || !['blocking', 'advisory'].includes(manifest.default_severity)
      || (manifest.matches !== undefined && (typeof manifest.matches !== 'string' || !manifest.matches.trim()))) {
      throw new WorkflowError(`${file} 的编号、触发方式、严重性或匹配条件无效。`)
    }
    const check = { id, kind: manifest.check ?? 'command', fireOn,
      severity: fireOn === 'write' ? 'advisory' : manifest.default_severity,
      matches: manifest.matches, command: manifest.command, artifact: manifest.artifact, value: manifest.value,
      allowOverride: manifest.allow_override,
      timeoutMs: manifest.timeout_seconds === undefined ? undefined : manifest.timeout_seconds * 1000 }
    if (manifest.timeout_seconds !== undefined && !Number.isInteger(manifest.timeout_seconds)) {
      throw new WorkflowError(`${file} 的 timeout_seconds 必须是整数。`)
    }
    validateCheck(check)
    return check
  }))
}

export function describeChecks(checks) {
  return checks.map(({ id, kind, severity, artifact, command, fireOn }) => ({ id, kind, severity, artifact, command, fireOn }))
}

export function applicableChecks(checks, docs) {
  return checks.filter(check => !check.matches || docs.some(doc => (!check.artifact || doc.name === check.artifact)
    && matchesGlob(doc.name, check.matches)))
}

function checkArtifact(check, docs) {
  const content = docs.get(check.artifact)
  if (content === undefined) return { outcome: '失败', detail: `缺少产物 ${check.artifact}。` }
  const rules = {
    artifact: () => true,
    heading: () => headings(content).includes(check.value),
    contains: () => content.includes(check.value),
    excludes: () => !content.includes(check.value),
  }
  return rules[check.kind]()
    ? { outcome: '通过', detail: `已检查 ${check.artifact}。` }
    : { outcome: '失败', detail: `${check.artifact} 未满足 ${check.kind} 检查，配置值为「${check.value}」。` }
}

export async function evaluateChecks(checks, docs, workspace, exec, foreground) {
  const artifacts = new Map(docs.map(doc => [doc.name, doc.content]))
  const results = []
  for (const check of checks) {
    let result
    if (check.kind === 'command' && !foreground) {
      result = { outcome: '未验证', detail: '本次命令尚未获用户授权。' }
    } else if (check.kind === 'command') {
      const run = await foreground.execute({
        command: check.command, description: `阶段质量检查 ${check.id}`, workdir: workspace, timeoutMs: check.timeoutMs ?? 120_000,
      }, exec)
      result = { outcome: run.exitCode === null ? '未验证' : run.exitCode === 0 ? '通过' : '失败', detail: run.detail,
        ...(run.callId ? { callId: run.callId } : {}) }
    } else {
      result = checkArtifact(check, artifacts)
    }
    results.push({ id: check.id, fireOn: check.fireOn, severity: check.severity, allowOverride: check.allowOverride === true, ...result })
  }
  return results
}

export function renderChecks(results, override) {
  return ['# 阶段质量检查', '', ...(override ? ['处理：用户确认覆盖本次未通过的阻断检查。', ''] : []),
    ...results.flatMap(check => [`## ${check.id} · ${check.outcome}`, '', `${check.severity === 'blocking' ? '阻断' : '建议'}检查`, '', check.detail, '']),
  ].join('\n')
}
