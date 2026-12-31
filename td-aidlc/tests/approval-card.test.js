import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

test('编码计划中的命令块能用 DSH Markdown 契约渲染', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let contribution
  const state = []
  let nextState = 0
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(value) {
      const index = nextState++
      state[index] ??= value
      return [state[index], next => { state[index] = next }]
    },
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
  let active = 'zh'
  let dictionaries
  let triggers
  contribution.apply({
    effect: callback => callback(),
    locale: {
      register(_namespace, labels) { dictionaries = labels },
      bind: () => label => dictionaries[active][label],
      getSnapshot: () => ({ active }),
    },
    inputTriggers: { registerSource(source) { triggers = source } },
    sessions: { subagentAddress: () => undefined },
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
  const localizedCard = () => {
    nextState = 0
    return view.type(view.props).children[0]
  }
  const commentField = form => form.children[0].children[3].children[1]
  const chinese = localizedCard()
  assert.equal(chinese.props['aria-label'], '研发流程审批')
  commentField(chinese).props.onChange({ target: { value: '审批草稿' } })
  active = 'en'
  const english = localizedCard()
  assert.equal(english.props['aria-label'], 'Workflow approval')
  assert.equal(english.children[0].children[0].children[0], '编码计划确认')
  assert.equal(english.children[1].children[1].children[0], 'Submit')
  assert.equal(commentField(english).props.value, '审批草稿')
  const candidates = await triggers.candidates({ sessionId: 'session' }, {
    query: 'bugfix', position: 'leading', signal: new AbortController().signal,
  })
  assert.equal(candidates[0].description, 'Fix a known defect and verify the fix')
  active = 'zh'
  const menu = await triggers.candidates({ sessionId: 'session' }, {
    query: '', position: 'leading', signal: new AbortController().signal,
  })
  assert.deepEqual(Array.from(menu, item => item.name), ['aidlc', 'feature', 'bugfix', 'express', 'refactor', 'architecture'])
  assert.equal(triggers.onPick({ candidate: menu[0], position: 'leading' }).text, '/aidlc ')
  const triage = await triggers.candidates({ sessionId: 'session' }, {
    query: 'triage', position: 'leading', signal: new AbortController().signal,
  })
  assert.equal(triage.length, 0)
  const [architecture] = await triggers.candidates({ sessionId: 'session' }, {
    query: 'arch', position: 'leading', signal: new AbortController().signal,
  })
  assert.match(architecture.description, /只读架构体检/)
  assert.equal(triggers.onPick({ candidate: architecture, position: 'leading' }).text, '/architecture ')
})
