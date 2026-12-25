import type { ReactNode } from 'react'
import type { DiffFile, DiffRow, FoldSegment, ParsedDiff } from './rows.ts'
import clsx from 'clsx'
/**
 * A full unified-diff document (one changed file, or every file of a commit
 * patch): collapsible per-file headers — source files open by default, tests
 * / docs / generated files stay folded — each expanded file rendering through
 * the shared {@link DiffRows} (so git diffs get the same rewrite tinting,
 * intra-line highlights, syntax colors and hunk folds as session-op diffs).
 * Untracked files produce no `git diff` output; the caller passes their
 * content to render as a full-file addition instead.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { fileLanguageExtension } from '../../shared/file-language.ts'
import { builtinFileIcon } from '../explorer/file-icons.tsx'
import { t } from '../locales/index.ts'
import { StatusBadge } from '../ui/index.ts'
import { DiffRows } from './diff-rows.tsx'
import css from './diff.module.css'
import { langOfPath } from './highlight.ts'
import { diffStats, displayPath, parseUnifiedDiff, unifiedSegments, untrackedFile } from './rows.ts'

const TEST_PATH = /(^|\/)(?:__tests__|tests?|specs?|fixtures?|mocks?|snapshots?)(?:\/|$)|\.(?:test|spec)\.[^/]+$/i
const DOC_PATH = /(^|\/)(?:docs?|documentation)(?:\/|$)|(^|\/)(?:readme|changelog|contributing|license|authors|notice)(\.[^/]*)?$/i
const GENERATED_PATH = /(^|\/)(?:dist|build|coverage|generated|vendor|node_modules)(?:\/|$)|(^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|composer\.lock|cargo\.lock|poetry\.lock)$/i
const SOURCE_PATH = /\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts|py|pyw|rb|php|java|kt|kts|scala|go|rs|swift|[chr]|cc|cpp|cxx|hpp|hh|hxx|cs|fs|fsx|vb|dart|lua|ex|exs|erl|hrl|clj|cljs|cljc|groovy|sh|bash|zsh|fish|ps1|sql|vue|svelte|astro|html|htm|css|scss|sass|less)$/i

/**
 * How many changed lines the default expansion may mount.
 *
 * Source files open by default, but a commit that rewrites a dozen of them
 * used to mount every row at once (each file renders through DiffRows, capped
 * at 600 rows). The budget keeps the first screen useful without paying for
 * the whole patch: the FIRST source file always opens (an all-folded pane
 * reads as empty), and everything past the budget stays folded with its +/−
 * stats still on the header, one click away.
 */
const DEFAULT_EXPANDED_LINE_BUDGET = 2_000

/** Source files open by default; tests, docs, generated files and unknown types stay folded. */
function defaultExpandedFiles(files: readonly DiffFile[]): Set<number> {
  const expanded = new Set<number>()
  // A one-file preview (the common worktree row) always opens: folding it left
  // an empty pane behind a header the reader had to find and click.
  if (files.length === 1) {
    const only = files[0]
    if (only !== undefined && !only.binary && only.hunks.length > 0)
      expanded.add(0)
    return expanded
  }
  let budget = 0
  files.forEach((file, index) => {
    const path = displayPath(file.newPath === '/dev/null'
      ? file.oldPath
      : file.newPath)
    const isSource = !file.binary && file.hunks.length > 0
      && !TEST_PATH.test(path) && !DOC_PATH.test(path) && !GENERATED_PATH.test(path)
      && SOURCE_PATH.test(path)
    if (!isSource)
      return
    const changedLines = file.hunks.reduce((total, hunk) => total + hunk.lines.length, 0)
    if (expanded.size > 0 && budget + changedLines > DEFAULT_EXPANDED_LINE_BUDGET)
      return
    expanded.add(index)
    budget += changedLines
  })
  return expanded
}

/** The file header badge: added / deleted / renamed / binary (absent for a plain edit). */
function fileTag(file: DiffFile): { tone: 'neutral' | 'added' | 'deleted' | 'renamed', label: string } | null {
  if (file.binary) {
    return {
      tone: 'neutral',
      label: t('diffBinary'),
    }
  }
  if (file.oldPath === '/dev/null') {
    return {
      tone: 'added',
      label: t('diffAdded'),
    }
  }
  if (file.newPath === '/dev/null') {
    return {
      tone: 'deleted',
      label: t('diffDeleted'),
    }
  }
  const oldPath = displayPath(file.oldPath)
  const newPath = displayPath(file.newPath)
  if (oldPath !== newPath) {
    return {
      tone: 'renamed',
      label: t('diffRenamed'),
    }
  }
  return null
}

export interface DiffFilesProps {
  /** Unified diff text (`git.diff` or `git.commit-diff` payloads). */
  diff: string
  /**
   * A parse the caller ALREADY did for its own header stats: rendering the
   *  same ≤8MB patch twice on the UI thread was visible on large commits. The
   *  component trusts it as-is (the changes pane passes the parse it just
   *  summarized); omit it to parse `diff` here. Ignored for untracked files,
   *  whose synthetic full-file addition comes from their content.
   */
  parsed?: ParsedDiff
  /** Untracked-file content: when present, renders as a full-file addition instead of parsing. */
  untrackedPath?: string
  untrackedContent?: string
  /**
   * Fetch a git gap fold's hidden rows on demand (both sides' contents by
   *  the fold's line ranges); forwarded to every file's DiffRows. Absent
   *  folds without `rows` stay non-expandable (session-op diffs and
   *  untracked additions always carry theirs).
   */
  resolveFold?: (file: DiffFile, segment: FoldSegment) => Promise<readonly DiffRow[]>
  resolveLanguageHeads?: (file: DiffFile) => Promise<{ old: string, next: string }>
}

export function DiffFiles({ diff, parsed: provided, untrackedPath, untrackedContent, resolveFold, resolveLanguageHeads }: DiffFilesProps) {
  const parsed = useMemo(() => {
    if (untrackedPath !== undefined) {
      return {
        files: [
          untrackedFile(untrackedPath, untrackedContent ?? ''),
        ],
      }
    }
    return provided ?? parseUnifiedDiff(diff)
  }, [
    provided,
    diff,
    untrackedPath,
    untrackedContent,
  ])
  const [expandedFiles, setExpandedFiles] = useState<Set<number>>(() => defaultExpandedFiles(parsed.files))
  useEffect(() => { setExpandedFiles(defaultExpandedFiles(parsed.files)) }, [parsed])

  // One in-flight/resolved promise per file+fold key, so a fold re-clicked
  // after a remount (file header collapsed and re-expanded) resolves without
  // a second fetch and concurrent clicks join the same request. The cache
  // dies with `parsed` (a new diff text); rejected promises are dropped so a
  // later retry can go through.
  const foldCache = useRef(new Map<string, Promise<readonly DiffRow[]>>())
  useEffect(() => { foldCache.current = new Map() }, [parsed])
  const loadFold = (file: DiffFile, segment: FoldSegment): Promise<readonly DiffRow[]> => {
    if (resolveFold === undefined)
      return Promise.resolve([])
    const path = displayPath(file.newPath === '/dev/null'
      ? file.oldPath
      : file.newPath)
    const key = `${path}|${String(segment.oldStart)}|${String(segment.newStart)}`
    let promise = foldCache.current.get(key)
    if (promise === undefined) {
      promise = resolveFold(file, segment)
      foldCache.current.set(key, promise)
      promise.catch(() => { foldCache.current.delete(key) })
    }
    return promise
  }

  // Segments and header stats computed once per file.
  const files = useMemo(
    () => parsed.files.map((file) => {
      const segments = unifiedSegments(file)
      const from = displayPath(file.oldPath)
      const to = displayPath(file.newPath)
      const firstLines = file.hunks.flatMap(hunk => hunk.lines.filter(line => line.oldNum === 1 || line.newNum === 1))
      return {
        file,
        segments,
        from,
        to,
        oldFirst: firstLines.find(line => line.oldNum === 1)?.text,
        newFirst: firstLines.find(line => line.newNum === 1)?.text,
        stats: diffStats(segments),
      }
    }),
    [parsed],
  )

  const [heads, setHeads] = useState(() => new Map<DiffFile, { old: string, next: string }>())
  const headRequests = useMemo(
    () => new Map<DiffFile, Promise<{ old: string, next: string }>>(),
    [files, resolveLanguageHeads],
  )
  useEffect(() => { setHeads(new Map()) }, [files, resolveLanguageHeads])
  useEffect(() => {
    if (resolveLanguageHeads === undefined)
      return
    let cancelled = false
    for (const index of expandedFiles) {
      const entry = files[index]
      if (entry === undefined || entry.file.binary || entry.file.hunks.length === 0)
        continue
      const { file, from, to, oldFirst, newFirst } = entry
      const needsOld = from !== '/dev/null' && oldFirst === undefined && fileLanguageExtension(from) === undefined && langOfPath(from) === undefined
      const needsNew = to !== '/dev/null' && newFirst === undefined && fileLanguageExtension(to) === undefined && langOfPath(to) === undefined
      if (!needsOld && !needsNew)
        continue
      let request = headRequests.get(file)
      if (request === undefined) {
        request = resolveLanguageHeads(file)
        headRequests.set(file, request)
        void request.catch(() => { headRequests.delete(file) })
      }
      void request.then((value) => {
        if (!cancelled)
          setHeads(current => new Map(current).set(file, value))
      }, (error: unknown) => {
        if (!cancelled)
          console.error('[dsh-better-sidebar] 无法读取 Git 文件版本的首行', { from, to }, error)
      })
    }
    return () => { cancelled = true }
  }, [
    files,
    expandedFiles,
    headRequests,
    resolveLanguageHeads,
  ])

  const renderFile = (entry: (typeof files)[number], fileIndex: number): ReactNode => {
    const { file, segments, stats, from, to } = entry
    const tag = fileTag(file)
    const oldFirst = entry.oldFirst ?? heads.get(file)?.old
    const newFirst = entry.newFirst ?? heads.get(file)?.next
    const languages = {
      old: langOfPath(from, oldFirst),
      next: langOfPath(to, newFirst),
    }
    const deleted = to === '/dev/null'
    const iconPath = deleted ? from : to
    const iconLanguage = fileLanguageExtension(iconPath, deleted ? oldFirst : newFirst)
    const expandable = !file.binary && file.hunks.length > 0
    const fileExpanded = expandedFiles.has(fileIndex)
    return (
      <div key={`file-${String(fileIndex)}`} className={css.fileBlock}>
        <button
          type="button"
          className={css.file}
          disabled={!expandable}
          aria-expanded={expandable ? fileExpanded : undefined}
          onClick={() => {
            setExpandedFiles((current) => {
              const next = new Set(current)
              if (next.has(fileIndex))
                next.delete(fileIndex)
              else next.add(fileIndex)
              return next
            })
          }}
        >
          {expandable && <span aria-hidden="true" className={clsx(css.fileChevron, fileExpanded && css.fileChevronExpanded)}>›</span>}
          {builtinFileIcon(iconPath, 14, iconLanguage)}
          <span className={css.filePath}>{to}</span>
          {from !== to && (
            <span className={css.fileOld}>
              ←
              {from}
            </span>
          )}
          {tag !== null && <StatusBadge tone={tag.tone} className={css.fileTag}>{tag.label}</StatusBadge>}
          {expandable && (stats.added > 0 || stats.deleted > 0) && (
            <span className={css.fileStats}>
              {stats.added > 0 && (
                <span className={css.statAdd}>
                  +
                  {String(stats.added)}
                </span>
              )}
              {stats.deleted > 0 && (
                <span className={css.statDel}>
                  −
                  {String(stats.deleted)}
                </span>
              )}
            </span>
          )}
        </button>
        {expandable && fileExpanded && (
          <DiffRows
            segments={segments}
            languages={languages}
            resolveFold={resolveFold !== undefined
              ? segment => loadFold(file, segment)
              : undefined}
          />
        )}
      </div>
    )
  }

  if (parsed.files.length === 0)
    return null
  return (
    <div className={css.files}>
      {files.map(renderFile)}
    </div>
  )
}
