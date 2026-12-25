// @vitest-environment jsdom
import type { ComponentType } from 'react'
import type { EditorHost } from '../../src/client/editor/editor-host.tsx'
import type { Context } from '../../src/shared/context-types.ts'
import { act } from 'react-dom/test-utils'
import { expect, it, vi } from 'vitest'
import { registerConversationFiles } from '../../src/client/editor/conversation-files.tsx'
import { attachLocale } from '../../src/client/locales/index.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'

vi.mock('../../src/client/shell/use-session-root.ts', () => ({
  useSessionRoot: () => '/workspace',
}))

vi.mock('../../src/client/editor/editor-host.tsx', async () => {
  const { t } = await import('../../src/client/locales/index.ts')
  return {
    EditorHost: ({ tab, onUpdateTab }: Parameters<typeof EditorHost>[0]) => (
      <>
        <button type="button" onClick={() => onUpdateTab?.({ path: 'notes.md', title: 'notes.md' })}>
          {t('editorTreeToggle')}
        </button>
        <span>{tab.title}</span>
        {tab.path && <textarea aria-label={t('edit')} />}
      </>
    ),
  }
})

setupReactAct()

it('主会话文件视图随 DSH 切换语言并保留打开的文件和草稿', () => {
  let active = 'zh'
  const listeners = new Set<() => void>()
  const locale = {
    getSnapshot: () => ({ active }),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  let view: ComponentType<{ sessionId: string }> | undefined
  const context = {
    locale,
    slots: {
      inject: (_name: string, register: () => () => void) => register(),
      register(_entry: unknown, component: typeof view) {
        view = component
        return () => {}
      },
    },
  } as unknown as Context
  attachLocale(locale)
  const unregister = registerConversationFiles(context, createSidebarStore())
  const View = view!
  const { container, unmount } = renderRoot(<View sessionId="session" />)
  try {
    const tree = container.querySelector('button')!
    expect(tree.textContent?.trim()).toBe('文件树面板')
    expect(container.querySelector('span')?.textContent).toBe('文件')
    act(() => tree.click())
    const editor = container.querySelector('textarea')!
    editor.value = '未保存草稿'
    act(() => {
      active = 'en'
      for (const listener of listeners) listener()
    })
    expect(tree.textContent?.trim()).toBe('File tree panel')
    expect(container.querySelector('span')?.textContent).toBe('notes.md')
    expect(container.querySelector('textarea')).toBe(editor)
    expect(editor.getAttribute('aria-label')).toBe('Edit')
    expect(editor.value).toBe('未保存草稿')
  }
  finally {
    unmount()
    unregister()
    attachLocale(undefined)
  }
})
