import type { Context } from '../../shared/context-types.ts'
import type { SidebarStore, SidebarTab } from '../shell/state.ts'
import { useCallback, useRef, useState, useSyncExternalStore } from 'react'
import { t } from '../locales/index.ts'
import { toggleExpanded } from '../shell/state.ts'
import { useSessionRoot } from '../shell/use-session-root.ts'
import { appendPathToConversation } from '../sidechat/path-in-chat.ts'
import { referenceInChat } from '../sidechat/reference-in-chat.ts'
import design from '../ui/design.module.css'
import { EditorHost } from './editor-host.tsx'
import css from './editor.module.css'

const EMPTY_PATHS: string[] = []
const FILES_VIEW_ORDER = 21
const SESSION_LIMIT = 32

interface ConversationFilesProps {
  ctx: Context
  store: SidebarStore
  sessionId: string
  tabs: Map<string, SidebarTab>
}

function ConversationFiles({ ctx, store, sessionId, tabs }: ConversationFilesProps) {
  const cwd = useSessionRoot(ctx, sessionId)
  const subscribeLocale = useCallback((listener: () => void) => ctx.locale.subscribe(listener), [ctx])
  useSyncExternalStore(subscribeLocale, () => ctx.locale.getSnapshot().active)
  const filesTitle = t('files')
  const subscribe = useCallback((listener: () => void) => store.subscribe(listener), [store])
  const expanded = useSyncExternalStore(subscribe, () => store.getSessionState(sessionId)?.expanded ?? EMPTY_PATHS)
  const revealed = useSyncExternalStore(subscribe, () => store.getSessionState(sessionId)?.revealed ?? EMPTY_PATHS)
  const [tab, setTab] = useState<SidebarTab>(() => tabs.get(sessionId) ?? {
    id: 'dsh-better-sidebar:conversation-files',
    type: 'editor',
    title: filesTitle,
    meta: { treeOpen: true },
  })
  const tabRef = useRef(tab)
  const updateTab = useCallback((patch: Partial<SidebarTab>): void => {
    const next = {
      ...tabRef.current,
      ...patch,
    }
    tabRef.current = next
    tabs.delete(sessionId)
    tabs.set(sessionId, next)
    if (tabs.size > SESSION_LIMIT) {
      const oldest = tabs.keys().next().value
      if (oldest !== undefined)
        tabs.delete(oldest)
    }
    setTab(next)
  }, [sessionId, tabs])
  const editorTab = tab.path || tab.title === filesTitle
    ? tab
    : { ...tab, title: filesTitle }

  return (
    <div className={`${design.surface} ${css.conversationFiles}`} data-dsh-conversation-files="">
      <EditorHost
        ctx={ctx}
        store={store}
        scope={{ sessionId, cwd }}
        tab={editorTab}
        onUpdateTab={updateTab}
        expanded={expanded}
        revealed={revealed}
        onToggleDir={(path) => {
          if (store.getSnapshot().sessionId === sessionId)
            store.reduce(state => toggleExpanded(state, path))
        }}
        onReferenceFile={(path, isDir) => { referenceInChat(ctx, sessionId, path, isDir) }}
        onAddToConversation={(path) => { appendPathToConversation(ctx, sessionId, path) }}
      />
    </div>
  )
}

/** 文件视图使用与 Git 相同的会话视图插槽。Git 的顺序为 20。 */
export function registerConversationFiles(ctx: Context, store: SidebarStore): () => void {
  const tabs = new Map<string, SidebarTab>()
  const name = 'conversation.view'
  return ctx.slots.inject(name, () => ctx.slots.register({
    name,
    id: 'dsh-better-sidebar:files',
    order: FILES_VIEW_ORDER,
    label: () => t('files'),
    registrant: 'dsh-better-sidebar',
  }, ({ sessionId }: { sessionId: string }) => (
    <ConversationFiles key={sessionId} ctx={ctx} store={store} sessionId={sessionId} tabs={tabs} />
  )))
}
