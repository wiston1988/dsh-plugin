import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

test('编码计划中的命令块能用 DSH Markdown 契约渲染', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let contribution
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: value => [value, () => {}],
    useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
  }
  const markdown = props => {
    // DSH 在渲染命令块时读取 labels.code，再将复制按钮文案传给代码块。
    assert.match(props.text, /^    mvn test/m)
    assert.equal(typeof props.labels.code.copyLabel, 'string')
    assert.equal(typeof props.labels.code.copiedLabel, 'string')
    assert.equal(typeof props.labels.footnotes, 'string')
  }
  const primitives = { Button: Symbol(), MarkdownDelegateProvider: Symbol(), MarkdownText: markdown }
  runInNewContext(source, {
    window: { __ModuleLoader__: { load: module => {
      contribution = module.factory(name => name === 'react' ? react : primitives)
    } } },
  })
  let card
  contribution.apply({
    effect: () => {},
    locale: { bind: () => label => label },
    slots: {
      inject: (_name, register) => register(),
      register: (entry, component) => { card = { entry, component } },
    },
  })
  const pending = {
    kind: 'question', key: 'review-1', subscribe: () => () => {}, getSnapshot: () => ({ channel: 'waterfall' }),
    questions: [{ id: 'td-aidlc-review:1', question: '编码计划确认', detail: '验证命令\n\n    mvn test',
      options: [{ label: '确认并继续', description: '批准计划' }] }],
  }
  const matched = card.entry.select({ pendingInteraction: pending })
  assert.equal(matched, pending)
  const view = card.component({ matched })
  let renderedMarkdown = 0
  function render(element) {
    if (!element || typeof element !== 'object') return
    if (element.type === markdown) {
      renderedMarkdown++
      markdown(element.props)
    } else if (typeof element.type === 'function') {
      render(element.type(element.props))
    } else {
      element.children.forEach(child => Array.isArray(child) ? child.forEach(render) : render(child))
    }
  }
  render(view)
  assert.equal(renderedMarkdown, 1)
})
