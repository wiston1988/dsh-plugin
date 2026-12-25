import type { FSWatcher, Stats } from 'node:fs'
/**
 * Directory change watching behind the file tree's live refresh.
 *
 * The tree used to go stale the moment anything wrote to disk outside the
 * plugin (a build, a formatter, the model's own `bash`): a folder was listed
 * once, when it was expanded, and never again. DSH 0.1.7 gave its own tree
 * per-directory watching; this plugin owns its tree (it took the `files` kind
 * over), so it needs its own watcher.
 *
 * One connection watches the directories the reader actually has expanded —
 * not the whole workspace — because `fs.watch` is one OS handle per directory
 * and a deep tree would exhaust them. Collapsing a folder or closing the
 * socket releases its handle.
 *
 * A debounced change also drops the host's listing cache for that directory
 * (`invalidateDirectoryCache`), so the re-list the client is about to ask for
 * cannot be answered from a level cached before the change.
 * @module dsh-better-sidebar/fs-watch
 */
import { statSync, unwatchFile, watch, watchFile } from 'node:fs'
import { dirname } from 'node:path'
import { invalidateDirectoryCache } from './fs-tree.ts'

/** How long a burst of filesystem events is folded into a single push. */
const DEBOUNCE_MS = 150

/**
 * Directory watchers one connection may hold. The cap is a resource guard,
 * not a policy: a reader with more than this many folders expanded simply
 * stops gaining new watchers, and collapsing any folder frees a slot.
 */
const MAX_WATCHES = 64

/** One watched directory reporting that its contents changed. */
export interface DirectoryWatchEvent {
  /** The directory's absolute path, as it was registered. */
  dir: string
}

/** One connection's set of directory watchers. */
export interface DirectoryWatchers {
  /**
   * Start watching one directory.
   * @param dir - absolute directory to watch; already-watched paths are a no-op.
   * @returns true when the directory is now watched (or already was).
   */
  add: (dir: string) => boolean
  /**
   * Stop watching one directory; idempotent.
   * @param dir - absolute directory that was passed to {@link add}.
   */
  remove: (dir: string) => void
  /** Stop watching everything. */
  close: () => void
}

/**
 * Create the watcher set of one connection.
 *
 * `fs.watch` reports a directory's own entry list changing, which is exactly
 * what re-listing that directory needs — file CONTENTS changing inside an
 * expanded folder is not observable this way and is not what the tree shows.
 * @param push - called once per debounced burst with the changed directory.
 * @param onError - called when a directory cannot be watched or its watcher
 *   fails; the directory is dropped either way, so the caller only reports it.
 * @returns the connection's watcher set.
 */
export function createDirectoryWatchers(
  push: (event: DirectoryWatchEvent) => void,
  onError: (dir: string, error: unknown) => void,
): DirectoryWatchers {
  const watchers = new Map<string, { watcher: FSWatcher, inode: number, timer: NodeJS.Timeout | undefined }>()

  const drop = (dir: string): void => {
    const entry = watchers.get(dir)
    if (entry === undefined)
      return
    watchers.delete(dir)
    if (entry.timer !== undefined)
      clearTimeout(entry.timer)
    entry.watcher.close()
  }

  const notify = (dir: string): void => {
    const entry = watchers.get(dir)
    // A burst is folded into one push: editors emit several events per save,
    // and the tree re-lists the whole directory either way.
    if (entry === undefined || entry.timer !== undefined)
      return
    entry.timer = setTimeout(() => {
      entry.timer = undefined
      if (!watchers.has(dir))
        return
      // The host's listing cache would otherwise answer the re-list with the
      // pre-change level for up to its TTL. The write routes invalidate
      // themselves; this covers everything that changed BEHIND the plugin
      // (another editor, a build, the model's own bash), which is exactly why
      // the watcher exists.
      invalidateDirectoryCache(dir)
      invalidateDirectoryCache(dirname(dir))
      push({ dir })
      // 目录整体替换后，某些平台的句柄仍绑定在旧目录上。
      try {
        if (statSync(dir).ino === entry.inode)
          return
        drop(dir)
        add(dir)
      }
      catch (error) {
        drop(dir)
        onError(dir, error)
      }
    }, DEBOUNCE_MS)
    // A pending re-list must never hold the host process open.
    entry.timer.unref()
  }

  const add = (dir: string): boolean => {
    if (watchers.has(dir))
      return true
    if (watchers.size >= MAX_WATCHES)
      return false
    try {
      const inode = statSync(dir).ino
      const watcher = watch(dir, { persistent: false })
      watcher.on('change', () => { notify(dir) })
      watcher.on('error', (error) => {
        drop(dir)
        onError(dir, error)
      })
      watchers.set(dir, { watcher, inode, timer: undefined })
      return true
    }
    catch (error) {
      onError(dir, error)
      return false
    }
  }

  return {
    add,
    remove: drop,
    close() {
      for (const dir of [
        ...watchers.keys(),
      ]) drop(dir)
    },
  }
}

/** 预览按文件路径监听，Git 原子替换、删除和重建文件后订阅仍然有效。 */
export function createPreviewWatcher(push: (event: DirectoryWatchEvent) => void): DirectoryWatchers {
  let path: string | undefined
  const onChange = (current: Stats, previous: Stats): void => {
    if (path !== undefined && (
      current.mtimeMs !== previous.mtimeMs || current.ctimeMs !== previous.ctimeMs
      || current.size !== previous.size || current.ino !== previous.ino || current.nlink !== previous.nlink
    )) {
      push({ dir: path })
    }
  }
  const close = (): void => {
    if (path !== undefined) {
      unwatchFile(path, onChange)
      path = undefined
    }
  }
  return {
    add(next) {
      if (path !== next) {
        close()
        watchFile(next, { persistent: false, interval: 1000 }, onChange)
        path = next
      }
      return true
    },
    remove(target) {
      if (path === target)
        close()
    },
    close,
  }
}
