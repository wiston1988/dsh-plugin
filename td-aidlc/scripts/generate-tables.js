import { readFileSync, writeFileSync } from 'node:fs'
import { assignment, defaults, personas, scopes, stages, stageSkillName } from '../engine/catalog.js'
import { dependencies } from '../engine/stage-inputs.js'

const routes = Object.keys(scopes)
const role = id => personas.get(id).name
const row = cells => '| ' + cells.map(cell => String(cell).replaceAll('|', '\\|').replaceAll('\n', ' ')).join(' | ') + ' |'
const table = (headers, rows) => [row(headers), row(headers.map(() => '---')), ...rows.map(row)].join('\n')
const content = [
  '# 研发流程参考表',
  '由 npm run generate:tables 生成。表中为内置预设，当前任务以引擎返回的计划为准。依赖列表示直接输入来源，允许通过已核验的复用或承接满足。',
  table(['预设', '用途', '默认深度'], routes.map(id => [id, scopes[id].label + '。' + scopes[id].description, scopes[id].depth])),
  '## 默认执行矩阵',
  table(['阶段', ...routes], stages.map(s => [s.id + ' ' + s.name, ...routes.map(id => defaults[id].includes(s.id) ? '执行' : '跳过')])),
  '## 阶段职责与独立命令',
  table(['阶段', '职责', '直接依赖', '命令'], stages.map(s => [s.id, s.rule, dependencies[s.id]?.join('、') || '无', '/' + stageSkillName(s)])),
  '## 角色分工',
  '各预设列列出启用的协作角色，仅在该阶段执行时适用。',
  table(['阶段', '负责人', ...routes], stages.map(s => {
    const teams = routes.map(id => assignment(s.id, id))
    return [s.id, role(teams[0].lead), ...teams.map(team => team.support.map(role).join('、') || '无')]
  })),
].join('\n\n')
const target = new URL('../skills/td-aidlc/tables.md', import.meta.url)
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8') !== content + '\n') throw new Error('流程参考表已过期，请运行 npm run generate:tables。')
} else writeFileSync(target, content + '\n')
