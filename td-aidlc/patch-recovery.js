import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'

// 只在原文中精确定位。即使宿主允许模糊匹配，也不能借此猜测重排位置。
function orderedHunks(before, hunks) {
  const lines = before.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const positions = []
  for (const hunk of hunks) {
    if (hunk.context !== undefined || hunk.isEndOfFile || !hunk.oldLines.length) return
    const [first] = hunk.oldLines
    let start
    for (let i = lines.indexOf(first); i !== -1; i = lines.indexOf(first, i + 1)) {
      if (!hunk.oldLines.every((line, j) => line === lines[i + j])) continue
      if (start !== undefined) return
      start = i
    }
    if (start === undefined) return
    positions.push({ hunk, start, end: start + hunk.oldLines.length })
  }
  positions.sort((a, b) => a.start - b.start)
  if (positions.some((item, i) => i > 0 && item.start < positions[i - 1].end)) return
  return positions.map(item => item.hunk)
}

export async function reorderPatch(parser, input, read) {
  const lines = input.split(/\r?\n/u)
  if (lines.at(-1) === '') lines.pop()
  if (lines[0] !== '*** Begin Patch' || lines.at(-1) !== '*** End Patch') return
  const operations = parser.parsePatch(input)
  const seen = new Set()
  let changed = false
  for (const [index, operation] of operations.entries()) {
    if (operation.kind !== 'update' || operation.moveTo !== undefined) return
    const entry = await read(operation.path)
    if (!entry || seen.has(entry.path)) return
    seen.add(entry.path)
    const before = entry.text.replaceAll('\r\n', '\n')
    const { hunks } = operation
    if (parser.applyHunks(before, hunks).ok) continue
    if (hunks.length < 2 || hunks.some(hunk => lines[hunk.lineNumber - 1] !== '@@')) return
    const sorted = orderedHunks(before, hunks)
    if (!sorted || !parser.applyHunks(before, sorted).ok) return
    const end = (operations[index + 1]?.lineNumber ?? lines.length) - 1
    const blocks = new Map(hunks.map((hunk, i) => [hunk, lines.slice(hunk.lineNumber - 1,
      hunks[i + 1] ? hunks[i + 1].lineNumber - 1 : end)]))
    let offset = hunks[0].lineNumber - 1
    for (const hunk of sorted) {
      for (const line of blocks.get(hunk)) lines[offset++] = line
    }
    changed = true
  }
  if (changed) return lines.join('\n')
}

export function createPatchRecovery(ctx) {
  const pending = new Map()
  let parser
  function observe(exec, result) {
    const retry = pending.get(exec.rootCallId ?? exec.callId)
    if (retry && exec.name === 'apply_patch' && exec.agent === retry.agent && exec.arguments.input === retry.input) {
      retry.result = result
    }
  }

  async function recover(exec, original, read) {
    if (original.error?.info?.code !== 'FS_PATCH_MISMATCH' || !original.isError || exec.signal.aborted
      || pending.has(exec.rootCallId ?? exec.callId) || !ctx.profileContext.installAnchor) return original
    let input
    try {
      const host = createRequire(ctx.profileContext.installAnchor)
      parser ??= createRequire(host.resolve('@deepseek-ai/dsh-tool-fs'))('@deepseek-ai/dsh-fs-patch')
      input = await reorderPatch(parser, exec.arguments.input, read)
    } catch (error) {
      ctx.logger.warn('无法安全重排阶段文档补丁\n%s', error.stack)
      return original
    }
    if (!input || input === exec.arguments.input) return original
    exec.signal.throwIfAborted()
    // 重新走原生工具执行管线，保留权限、版本检查和部分写入结果。
    const id = randomUUID()
    const retry = { input, agent: exec.agent }
    pending.set(id, retry)
    try {
      const ptc = !ctx.tools.get('apply_patch', exec.agent) && ctx.tools.get('run_code', exec.agent)
      const args = ptc ? { description: '按文档顺序重试补丁', code: 'await tools.apply_patch(' + JSON.stringify({ input }) + ')' } : { input }
      const batch = await ctx.tools.execute({ agent: exec.agent, signal: exec.signal,
        calls: [{ type: 'tool-call', id, name: ptc ? 'run_code' : 'apply_patch', arguments: JSON.stringify(args) }] })
      if (retry.result) return retry.result
      const result = batch.results[0]?.result
      if (result && (!ptc || result.isError)) return result
      throw new Error('未收到重排后的补丁执行结果，请重新读取文件核对。')
    } catch (error) {
      ctx.logger.warn('阶段文档补丁重试失败\n%s', error.stack)
      if (retry.result) return retry.result
      throw error
    } finally {
      pending.delete(id)
    }
  }

  return { observe, recover }
}
