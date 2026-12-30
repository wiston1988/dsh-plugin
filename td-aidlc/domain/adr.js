import { WorkflowError } from '../store.js'
import { documentType } from './map.js'

export function replacementOf(path, content) {
  const markers = content.split(/\r?\n/u).filter(line => /^\s*替代决定[：:]/u.test(line))
  if (!markers.length) return
  const old = /^替代决定：(.+)$/u.exec(markers[0])?.[1]
  if (markers.length !== 1 || !old || documentType(old)?.kind !== 'adr' ||
    documentType(old).domain !== documentType(path).domain || old === path) {
    throw new WorkflowError('请单独写一行「替代决定：旧 ADR 完整相对路径」，须在同一领域替代仍有效的决定。')
  }
  return old
}

export function validateAdr(index, path, content) {
  const { key } = documentType(path)
  if (index.adrPaths[key]) throw new WorkflowError('该领域的 ADR 编号已使用：' + key)
  const old = replacementOf(path, content)
  if (old && (!index.adrs.includes(old) || index.supersededBy[old])) throw new WorkflowError('只能替代仍有效的决定。')
  return old
}

export function currentAdr(index, path) {
  const seen = new Set()
  while (index.supersededBy[path]) {
    if (seen.has(path)) throw new WorkflowError('存在循环替代的 ADR：' + path)
    seen.add(path)
    path = index.supersededBy[path]
  }
  return path
}
