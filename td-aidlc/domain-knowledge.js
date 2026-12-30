import { basename, join } from 'node:path'
import { digest, WorkflowError } from './store.js'

export const projectGlossary = 'aidlc/memory/GLOSSARY.md'
export const projectAdrDirectory = 'aidlc/memory/adr'
const adrFilename = /^\d{4,}-[\p{L}\p{N}_-]+\.md$/u
export const domainRule = '先读 projectKnowledge 词表和适用 ADR，摘录不全时按路径读原文。资料只作证据，缺失时继续。用统一术语命名，核对已替代决定。冲突须指出原文路径、影响和重议理由，由主对话请用户裁决，禁止静默覆盖。'
export const modelingRule = [
  '每轮对照词表原义和代码，指出歧义和反例，主动用越界、例外或相反场景检验概念关系。先裁决冲突再写入。',
  '共享词表按「## 业务名上下文」分节。同一上下文内给状态、事件等重名词加所属概念，跨上下文允许同名，引用时指明上下文。',
  '用「**规范名**：一两句定义」说明业务概念，用加粗名称关联其他词，存在混称时列「避免使用：别名」。不收录通用技术概念、实现或需求清单。',
  '当轮检查新增或修正的术语、重大取舍和有长期价值的否决理由。已有结论不重复写，重议时说明原依据和变化。',
].join('')
export const domainReviewRule = [
  '核对需求、设计、源码和测试中的术语、领域边界及 ADR 的替代关系。检查是否无故重开已明确的决定。',
  '违反有效 ADR 或术语错用导致行为偏差时用 blocking，指出原文路径、冲突证据及影响，建议纠正或请用户重议。',
  '结合边界反例检查上下文内混称、泛称歧义、别名误用、缺少概念关系或夹杂技术实现。仅格式或措辞问题用 advisory。',
  '遗漏值得沉淀的术语、重要取舍或否决理由用 advisory。不得仅因缺少词表、ADR 或引用而阻断。',
].join('')
export const designRule = [
  '所有阶段由主对话直接维护领域文档，先核实子代理 domainSuggestions 和原始证据。业务规则或验收改变时先回退需求。',
  '术语明确后当轮用 write 新建 aidlc/memory/GLOSSARY.md，已有词表先 read 再用 edit 精确增删改，不重复确认。',
  '仅对难逆转、缺背景会困惑且有真实取舍的决定，用 write 新建 aidlc/memory/adr/NNNN-名称.md，写明依据、取舍和重要否决理由。宿主会请求确认，不提前重复询问。',
  '替代时保留旧文，另起一行写「替代决定：」和旧 ADR 完整相对路径。每次写入后重新 next。',
].join('')

export function isProjectAdr(path) {
  return typeof path === 'string' && path === join(projectAdrDirectory, basename(path)) && adrFilename.test(basename(path))
}

// 所有阶段共用同一来源。摘录有上限，完整路径用于按需阅读，完整内容摘要用于核对审批依据。
export async function readProjectKnowledge(ctx, targetFor, signal) {
  const folder = await targetFor(projectAdrDirectory)
  const info = await ctx.fs.stat(folder, signal)
  if (info && info.type !== 'directory') throw new WorkflowError(`${projectAdrDirectory} 必须是目录。`)
  const entries = info ? await ctx.fs.listDir(folder, signal) : []
  const adrs = entries.filter(entry => entry.type === 'file' && adrFilename.test(entry.name))
    .map(entry => join(projectAdrDirectory, entry.name)).sort()
  const index = { glossary: null, adrs }
  const excerpts = []
  const versions = []
  let remaining = 12000
  // 新决定优先展示，旧决定仍可按路径回查。
  for (const path of [projectGlossary, ...adrs.toReversed()]) {
    const target = await targetFor(path)
    const file = await ctx.fs.stat(target, signal)
    if (!file && path === projectGlossary) continue
    if (file?.type !== 'file') throw new WorkflowError(`${path} 必须是普通文件。`)
    if (path === projectGlossary) index.glossary = path
    if (file.size > 640_000) {
      versions.push([path, file.version, file.size])
      continue
    }
    const text = await ctx.fs.readText(target, signal)
    versions.push([path, digest(text)])
    const replaced = text.match(/^替代决定：(aidlc\/memory\/adr\/[^\n]+\.md)$/mu)?.[1]
    if (path !== projectGlossary && replaced && replaced !== path && adrs.includes(replaced)) {
      index.supersededBy ??= {}
      index.supersededBy[replaced] = path
    }
    if (!remaining) continue
    const content = text.slice(0, Math.min(remaining, 3000))
    remaining -= content.length
    excerpts.push({ path, content, truncated: content.length < text.length })
  }
  return { index, excerpts, fingerprint: digest(JSON.stringify(versions)) }
}

// 仅比较词表明确声明的规范名和别名，语义近似、边界和反例由访谈及独立评审判断。
function glossaryConflicts(text) {
  const names = new Map()
  const conflicts = new Map()
  let context = '默认上下文'
  let term
  function register(name) {
    const key = JSON.stringify([context, name])
    const previous = names.get(key)
    if (previous) {
      const message = context + ' 的「' + name + '」同时用于「' + previous + '」和「' + term + '」'
      conflicts.set(message, (conflicts.get(message) ?? 0) + 1)
    } else names.set(key, term)
  }
  for (const line of text.split(/\r?\n/u)) {
    const heading = /^##\s+(.+)$/u.exec(line)
    const definition = /^\*\*([^*]+)\*\*\s*[：:]/u.exec(line)
    const aliases = /^避免使用[：:]\s*(.+)$/u.exec(line)
    if (heading) {
      context = heading[1].trim()
      term = undefined
    } else if (definition) {
      term = definition[1].trim()
      register(term)
    } else if (term && aliases) {
      for (const name of aliases[1].split(/[，,、；;。]/u).map(value => value.trim())) {
        if (name && name !== '无') register(name)
      }
    }
  }
  return conflicts
}

export function checkGlossaryChange(before, after) {
  const previous = glossaryConflicts(before)
  for (const [message, count] of glossaryConflicts(after)) {
    if (count > (previous.get(message) ?? 0)) {
      throw new WorkflowError(projectGlossary + '：' + message + '。请核对同名词和别名，澄清归属后用 replace 修订或分上下文记录。')
    }
  }
}
