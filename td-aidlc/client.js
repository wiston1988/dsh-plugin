window.__ModuleLoader__.load({
  id: 'td-aidlc',
  factory(require) {
    const { createElement: h, useState, useSyncExternalStore } = require('react')
    const { Button, MarkdownDelegateProvider, MarkdownText } = require('@deepseek-ai/dsh-client-ui-primitives/client')
    const labels = {
      zh: {
        aidlc: '识别研发需求并推荐路线', architecture: '只读架构体检，发现并排序重构机会', feature: '功能开发', bugfix: '修复已知缺陷并验证回归', refactor: '重构现有代码并验证行为不变', express: '需求明确的小范围改动',
        approval: '研发流程审批', options: '审批选项', comment: '审批说明（选填）', submit: '提交',
        submitFailed: '提交失败，请重试。', openFailed: '无法打开文件，请检查该文件是否仍在工作区。',
        copy: '复制', copied: '已复制', code: '代码块', wrap: '自动换行', unwrap: '关闭自动换行', footnotes: '脚注',
      },
      en: {
        aidlc: 'AI-DLC', architecture: 'architecture', feature: 'Develop a feature', bugfix: 'Fix a known defect and verify the fix', refactor: 'refactor', express: 'Make a small, well-defined change',
        approval: 'Workflow approval', options: 'Approval options', comment: 'Approval comment (optional)', submit: 'Submit',
        submitFailed: 'Submission failed. Please try again.', openFailed: 'Could not open the file. Check that it is still in the workspace.',
        copy: 'Copy', copied: 'Copied', code: 'Code block', wrap: 'Wrap lines', unwrap: 'Unwrap lines', footnotes: 'Footnotes',
      },
    }
    const names = ['aidlc', 'feature', 'bugfix', 'express', 'refactor', 'architecture']

    function ApprovalCard({ pending, openFile, locale, t }) {
      useSyncExternalStore(listener => locale.subscribe(listener), () => locale.getSnapshot().active)
      const markdownLabels = {
        code: {
          copyLabel: t('copy'),
          copiedLabel: t('copied'),
          toolbarLabels: { codeLabel: t('code'), wrapLabel: t('wrap'), unwrapLabel: t('unwrap') },
        },
        footnotes: t('footnotes'),
      }
      const [question] = pending.questions
      const snapshot = useSyncExternalStore(pending.subscribe, pending.getSnapshot)
      const [selected, setSelected] = useState('')
      const [comment, setComment] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const locked = busy || snapshot.closed || snapshot.channel === 'none'

      async function submit(event) {
        event.preventDefault()
        if (locked || !selected) return
        setError('')
        setBusy(true)
        try {
          const custom = comment.trim()
          await pending.answer({ answers: [{ id: question.id, selected: [selected], ...(custom ? { custom } : {}) }] })
          if (snapshot.channel === 'rpc') await pending.dismiss()
        } catch (cause) {
          console.error('提交研发流程审批失败', cause)
          setError('submitFailed')
          setBusy(false)
        }
      }

      function preview(path) {
        try {
          setError('')
          openFile(path)
        } catch (cause) {
          console.error('打开研发流程产物失败', cause)
          setError('openFailed')
        }
      }

      return h('div', { className: 'td-aidlc-review-frame' },
        h('form', { className: 'td-aidlc-review', onSubmit: submit, 'aria-label': t('approval'), 'aria-busy': busy },
          h('div', { className: 'td-aidlc-review-body' },
            h('h2', null, question.question),
            h(MarkdownDelegateProvider, { openFile: preview },
              h(MarkdownText, { text: question.detail, labels: markdownLabels })),
            h('fieldset', { disabled: locked, 'aria-label': t('options') },
              question.options.map(option => h('label', { key: option.label },
                h('input', { type: 'radio', name: question.id, value: option.label,
                  checked: selected === option.label, onChange: () => setSelected(option.label) }),
                h('span', null, option.label, h('small', null, option.description)),
              )),
            ),
            h('label', { className: 'td-aidlc-review-comment' }, t('comment'),
              h('textarea', { rows: 2, disabled: locked, value: comment, onChange: event => setComment(event.target.value) })),
          ),
          h('div', { className: 'td-aidlc-review-footer' }, h('span', { role: 'status' }, error ? t(error) : ''),
            h(Button, { type: 'submit', variant: 'primary', disabled: locked || !selected }, t('submit'))),
        ),
      )
    }

    return {
      inject: ['inputTriggers', 'sessions', 'locale', 'slots', 'sidebarRight'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('td-aidlc', labels))
        const t = ctx.locale.bind('td-aidlc')
        ctx.effect(() => ctx.inputTriggers.registerSource({
          trigger: '/',
          name: 'td-aidlc',
          order: 1,
          async candidates({ sessionId }, { query, position, signal }) {
            if (position !== 'leading' || signal.aborted || ctx.sessions.subagentAddress(sessionId) !== undefined) return []
            const term = query.trim().toLowerCase()
            const all = 'td-aidlc'.includes(term)
            return names.filter(name => all || name.includes(term)).map(name => ({
              name,
              section: 'td-aidlc',
              description: t(name),
            }))
          },
          onPick({ candidate, position }) {
            if (position === 'leading' && names.includes(candidate.name)) return { text: `/${candidate.name} ` }
            return undefined
          },
        }))
        ctx.slots.inject('conversation.composer', () => ctx.slots.register({
          name: 'conversation.composer',
          priority: -100,
          select: ({ pendingInteraction: pending }) => {
            const question = pending?.kind === 'question' && pending.questions?.length === 1 ? pending.questions[0] : null
            if (!question || pending.review !== undefined) return null
            return question.id.startsWith('td-aidlc-review:') ? pending : null
          },
          inject: sessionId => ({
            openFile(path) {
              const segments = path.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/')
              const address = `dsh-resource://file/session/${encodeURIComponent(sessionId)}/${segments}`
              ctx.sidebarRight.openResourceIn(sessionId, address, { destination: 'sidebar' })
            },
          }),
        }, ({ matched, openFile }) => h(ApprovalCard, { key: matched.key, pending: matched, openFile, locale: ctx.locale, t })))
      },
    }
  },
  meta: () => ({ stylesheets: { 'approval.css': { text: () => `
    .td-aidlc-review-frame { display: flex; justify-content: center; padding: 6px calc(var(--dsh-composer-side-clearance, 0px) + 16px) 10px; }
    .td-aidlc-review { display: flex; flex-direction: column; width: 100%; max-width: var(--dsh-chat-content-width, 760px);
      max-height: min(60vh, 520px); border-radius: var(--dsw-radius-xl); background: var(--dsw-specific-input-major);
      color: var(--dsw-alias-label-primary); box-shadow: var(--dsw-elevation-panel); overflow: hidden; }
    .td-aidlc-review-body { overflow: auto; padding: 16px 20px 8px; }
    .td-aidlc-review h2 { margin: 0 0 8px; font-size: 16px; font-weight: 500; }
    .td-aidlc-review fieldset { display: grid; gap: 8px; border: 0; padding: 0; margin: 14px 0; }
    .td-aidlc-review fieldset label { display: flex; align-items: baseline; gap: 8px; cursor: pointer; }
    .td-aidlc-review small { margin-inline-start: 8px; color: var(--dsw-alias-label-secondary); }
    .td-aidlc-review-comment { display: grid; gap: 4px; font-size: 13px; }
    .td-aidlc-review textarea { box-sizing: border-box; width: 100%; resize: vertical; padding: 6px 8px; font: inherit;
      color: inherit; background: transparent; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); }
    .td-aidlc-review-footer { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 20px 12px; }
  ` } } }),
})
