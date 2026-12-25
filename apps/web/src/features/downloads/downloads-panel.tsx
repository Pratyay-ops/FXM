import { entityKey } from '@fxm/core'
import type { DownloadRecord } from '@fxm/downloads'
import {
  ArrowDown,
  ArrowUp,
  ChevronsUp,
  GripVertical,
  Info,
  type LucideIcon,
  Music,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react'
import {
  type CSSProperties,
  type ReactNode,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { buttonClasses } from '../../components/ui/button'
import { IconButton, iconButtonClasses } from '../../components/ui/icon-button'
import { usePlaylistView } from '../../db/hooks'
import type { TrackRow } from '../../db/repo'
import { DOWNLOADS_PLAYLIST_ID } from '../../db/types'
import { cn } from '../../lib/cn'
import { freeSources } from '../../lib/free-sources'
import { useConnection } from '../connect/connection'
import { canAddConnect, currentDevice } from '../connect/device'
import { connectOrApps, howToGetMore } from '../connect/explain'
import { CoverArt } from '../library/cover-art'
import { artistNames, artworkUrl, countLabel } from '../library/format'
import { chipClasses } from '../library/order-controls'
import { useDragReorder } from '../queue/use-drag-reorder'
import {
  downloadTracks,
  pauseAllDownloads,
  pauseDownload,
  removeAllDownloads,
  removeDownloads,
  reorderDownloads,
  resumeAllDownloads,
  resumeDownload,
} from './actions'
import { RemoveDownloadDialog } from './download-button'
import { formatBytes, progressOf, statusLine } from './format'
import {
  useCanDownload,
  useDownloadContext,
  useDownloadRecords,
  useDownloadSupport,
  useStorageInfo,
} from './hooks'
import { ProgressBar } from './progress'

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

/** Whether the browser says it is online. */
function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine !== false,
    () => true,
  )
}

/** The bytes a download takes on the device now. */
function storedBytes(record: DownloadRecord): number {
  return record.status === 'completed' ? (record.bytesTotal ?? record.bytesDone) : record.bytesDone
}

/** A share of the meter, in percent, never so thin that a part that exists disappears. */
function share(part: number, whole: number): string {
  if (part <= 0 || whole <= 0) return '0%'
  return `${Math.min(100, Math.max(0.75, (part / whole) * 100))}%`
}

function Notice({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <p className="flex items-start gap-3 rounded-xl bg-elevated px-4 py-3 text-sm text-text-muted">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  )
}

/** How much the downloads take, how much room is left, and whether the browser keeps them. */
function StorageCard({ records }: { records: readonly DownloadRecord[] }) {
  const headingId = useId()
  const downloads = records.reduce((sum, record) => sum + storedBytes(record), 0)
  const completed = records.filter((record) => record.status === 'completed').length
  const info = useStorageInfo(downloads)
  const [confirming, setConfirming] = useState(false)
  // In the Android app the downloads take the device's space, not the browser's quota.
  const quota = info.native
    ? info.free === undefined
      ? undefined
      : downloads + info.free
    : info.estimate?.quota
  const usage = info.native ? undefined : info.estimate?.usage
  const other = usage === undefined ? 0 : Math.max(0, usage - downloads)
  const free = info.native
    ? info.free
    : quota === undefined || usage === undefined
      ? undefined
      : Math.max(0, quota - usage)
  return (
    <section
      aria-labelledby={headingId}
      className="space-y-3 rounded-2xl border border-border p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={headingId} className="text-lg font-bold tracking-tight">
          On this device
        </h2>
        <p className="text-sm text-text-muted">{countLabel(completed, 'song')} ready offline</p>
      </div>
      {quota !== undefined && quota > 0 && (
        <>
          <meter
            className="sr-only"
            aria-label="Storage the downloads use"
            min={0}
            max={quota}
            value={Math.min(downloads, quota)}
            aria-valuetext={`${formatBytes(downloads)} of ${formatBytes(quota)}`}
          />
          <div
            aria-hidden="true"
            className="flex h-2 w-full overflow-hidden rounded-full bg-text/12 forced-colors:border forced-colors:border-[CanvasText]"
          >
            <div
              className="h-full bg-accent forced-colors:bg-[Highlight]"
              style={{ width: share(downloads, quota) }}
            />
            <div
              className="h-full bg-text-muted forced-colors:bg-[CanvasText]"
              style={{ width: share(other, quota) }}
            />
          </div>
        </>
      )}
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-text-muted">
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="size-2.5 rounded-full bg-accent" />
          Downloads: <span className="font-semibold text-text">{formatBytes(downloads)}</span>
        </li>
        {usage !== undefined && (
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className="size-2.5 rounded-full bg-text-muted" />
            Other FXM data: {formatBytes(other)}
          </li>
        )}
        {free !== undefined && (
          <li>
            {formatBytes(free)} {info.native ? 'free for downloads' : 'free for FXM'}
          </li>
        )}
      </ul>
      {info.native && (
        <p className="flex items-center gap-2 text-sm text-text-muted">
          <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-accent" />
          FXM keeps these downloads until you remove them. Save a song to your Music folder to play
          it in other apps too.
        </p>
      )}
      {!info.native && info.persisted === true && (
        <p className="flex items-center gap-2 text-sm text-text-muted">
          <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-accent" />
          Your browser keeps these downloads even when the device runs low on space.
        </p>
      )}
      {!info.native && info.persisted === false && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-60 flex-1 text-sm text-text-muted">
            {info.refused
              ? 'Your browser didn’t agree to keep them this time. Some browsers agree once FXM is installed as an app.'
              : 'Your browser may delete downloads when the device runs low on space.'}
          </p>
          {!info.refused && (
            <button type="button" className={chipClasses()} onClick={() => void info.persist()}>
              <ShieldCheck aria-hidden="true" />
              Keep my downloads
            </button>
          )}
        </div>
      )}
      <div>
        <button
          type="button"
          className={chipClasses({ tone: 'danger' })}
          onClick={() => setConfirming(true)}
        >
          <Trash2 aria-hidden="true" />
          Remove all downloads
        </button>
      </div>
      <RemoveDownloadDialog
        open={confirming}
        count={records.length}
        title={records.length === 1 ? records[0]?.track.title : undefined}
        onClose={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false)
          void removeAllDownloads()
        }}
      />
    </section>
  )
}

const MOVE_BUTTON =
  'inline-flex h-touch shrink-0 items-center gap-1.5 rounded-full border border-border-strong px-3 text-sm font-semibold whitespace-nowrap text-text transition-[color,background-color,transform] duration-150 hover:bg-text/8 active:scale-[0.97] motion-reduce:transform-none lg:h-9 lg:pointer-coarse:h-touch aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent [&_svg]:size-4 [&_svg]:shrink-0'

function MoveButton({
  icon: Icon,
  label,
  disabled,
  register,
  onClick,
}: {
  icon: LucideIcon
  label: string
  disabled: boolean
  register: (node: HTMLButtonElement | null) => void
  onClick: () => void
}) {
  return (
    <button
      type="button"
      ref={register}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      className={MOVE_BUTTON}
    >
      <Icon aria-hidden="true" />
      {label}
    </button>
  )
}

function ActiveRow({
  record,
  online,
  position,
  count,
  dragging,
  sliding,
  moving,
  style,
  handleProps,
  hintId,
  register,
  onMove,
  onDoneMoving,
}: {
  record: DownloadRecord
  online: boolean
  position: number
  count: number
  dragging: boolean
  sliding: boolean
  moving: boolean
  style: CSSProperties | undefined
  handleProps: ReturnType<ReturnType<typeof useDragReorder>['handleProps']>
  hintId: string
  register: (key: string, node: HTMLElement | null) => void
  onMove: (to: number, focus: string) => void
  onDoneMoving: () => void
}) {
  const { track, status } = record
  const title = track.title
  const toolbarId = useId()
  const value = progressOf(record)
  // A failure may ask an older FXM Connect to update.
  const connectVersion = useConnection((state) => state.connect?.version)
  const line = statusLine(record, online, connectVersion)
  const failed = status === 'failed'
  const stopped = status === 'paused' || failed
  const first = position === 0
  const last = position === count - 1
  return (
    <li
      style={style}
      className={cn(
        'rounded-lg px-1 py-2',
        dragging && 'bg-elevated shadow-lg',
        moving && !dragging && 'bg-text/5',
        sliding && !dragging && 'transition-transform duration-200 ease-standard',
      )}
    >
      <div className="flex items-center gap-2 sm:gap-3">
        <button
          type="button"
          ref={(node) => register(`handle:${record.id}`, node)}
          aria-label={`Move ${title}`}
          aria-describedby={hintId}
          aria-expanded={moving}
          aria-controls={moving ? toolbarId : undefined}
          {...handleProps}
          className={iconButtonClasses({
            size: 'sm',
            highlighted: moving,
            className: 'cursor-grab touch-none active:cursor-grabbing',
          })}
        >
          <GripVertical />
        </button>
        <CoverArt
          src={artworkUrl(track.artwork, 80)}
          seed={track.id}
          icon={Music}
          rounded="sm"
          className="size-10"
        />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <p className="truncate font-semibold">{title}</p>
            {value !== undefined && !failed && (
              <p className="shrink-0 text-xs text-text-muted tabular-nums">
                {Math.round(value * 100)}%
              </p>
            )}
          </div>
          <ProgressBar
            value={value}
            label={`Download of ${title}`}
            valueText={line}
            paused={status !== 'downloading' || !online}
          />
          {/* A failure's reason wraps rather than hide; phones leave the artist out for room. */}
          <p className={cn('text-sm', failed ? 'text-danger' : 'truncate text-text-muted')}>
            {artistNames(track) && <span className="max-sm:hidden">{artistNames(track)} · </span>}
            {line}
          </p>
        </div>
        {stopped ? (
          <IconButton
            label={failed ? `Try downloading ${title} again` : `Resume downloading ${title}`}
            icon={failed ? <RotateCcw /> : <Play />}
            size="sm"
            onClick={() => void resumeDownload(record.id)}
          />
        ) : (
          <IconButton
            label={`Pause downloading ${title}`}
            icon={<Pause />}
            size="sm"
            onClick={() => void pauseDownload(record.id)}
          />
        )}
        <IconButton
          label={`Cancel the download of ${title}`}
          icon={<X />}
          size="sm"
          onClick={() => void removeDownloads([track])}
        />
      </div>
      {moving && (
        <fieldset
          id={toolbarId}
          className="flex min-w-0 flex-wrap items-center gap-1.5 pt-2 pl-1"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            onDoneMoving()
          }}
        >
          <legend className="sr-only">Move {title}</legend>
          <MoveButton
            icon={ChevronsUp}
            label="Download next"
            disabled={first}
            register={(node) => register(`top:${record.id}`, node)}
            onClick={() => onMove(0, `top:${record.id}`)}
          />
          <MoveButton
            icon={ArrowUp}
            label="Up"
            disabled={first}
            register={(node) => register(`up:${record.id}`, node)}
            onClick={() => onMove(position - 1, `up:${record.id}`)}
          />
          <MoveButton
            icon={ArrowDown}
            label="Down"
            disabled={last}
            register={(node) => register(`down:${record.id}`, node)}
            onClick={() => onMove(position + 1, `down:${record.id}`)}
          />
        </fieldset>
      )}
    </li>
  )
}

/** The downloads on their way: waiting, running, paused or failed. */
function ActiveDownloads({ records }: { records: readonly DownloadRecord[] }) {
  const headingId = useId()
  const hintId = useId()
  const online = useOnline()
  const [moving, setMoving] = useState<string>()
  const [announcement, setAnnouncement] = useState('')
  const listRef = useRef<HTMLOListElement>(null)
  const controls = useRef(new Map<string, HTMLElement>())
  const pendingFocus = useRef<string | null>(null)
  // Keyed on the ordered IDs only, so 500 ms progress ticks never cancel an active drag.
  const idSignature = records.map((record) => record.id).join('\0')
  const stableIds = useMemo(
    () => (idSignature === '' ? [] : idSignature.split('\0')),
    [idSignature],
  )

  const moveTo = (from: number, to: number, focus: string | null) => {
    const item = records[from]
    if (item === undefined || to < 0 || to >= records.length || to === from) return
    const nextIds = stableIds.slice()
    const [moved] = nextIds.splice(from, 1)
    if (moved === undefined) return
    nextIds.splice(to, 0, moved)
    void reorderDownloads(nextIds)
    if (focus !== null) pendingFocus.current = focus
    setAnnouncement(`Moved ${item.track.title} to position ${to + 1} of ${records.length}.`)
  }

  const { drag, handleProps, rowStyle } = useDragReorder({
    listRef,
    count: records.length,
    rowsKey: stableIds,
    onMove: (from, to, via) =>
      moveTo(from, to, via === 'keyboard' ? `handle:${records[from]?.id}` : null),
    onTap: (position) => {
      const id = records[position]?.id
      setMoving((open) => (open === id ? undefined : id))
    },
  })

  useLayoutEffect(() => {
    const key = pendingFocus.current
    if (key === null) return
    pendingFocus.current = null
    controls.current.get(key)?.focus()
  })

  const register = (key: string, node: HTMLElement | null) => {
    if (node === null) controls.current.delete(key)
    else controls.current.set(key, node)
  }

  const running = records.some(
    (record) => record.status === 'queued' || record.status === 'downloading',
  )
  const stopped = records.some((record) => record.status === 'paused' || record.status === 'failed')
  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={headingId} className="text-lg font-bold tracking-tight">
          Downloading <span className="font-semibold text-text-muted">{records.length}</span>
        </h2>
        <div className="flex flex-wrap gap-2">
          {running && (
            <button
              type="button"
              className={chipClasses()}
              onClick={() => void pauseAllDownloads()}
            >
              <Pause aria-hidden="true" />
              Pause all
            </button>
          )}
          {stopped && (
            <button
              type="button"
              className={chipClasses()}
              onClick={() => void resumeAllDownloads()}
            >
              <Play aria-hidden="true" />
              Resume all
            </button>
          )}
        </div>
      </div>
      <p id={hintId} className="sr-only">
        Select it to show buttons that move the download. Or press the up or down arrow key to move
        it, or Home or End to move it to the top or the bottom.
      </p>
      {!online && (
        <Notice icon={WifiOff}>You're offline. Downloads continue when you're back online.</Notice>
      )}
      <ol ref={listRef} aria-label="Downloads on their way" className="-mx-1">
        {records.map((record, position) => (
          <ActiveRow
            key={record.id}
            record={record}
            online={online}
            position={position}
            count={records.length}
            dragging={drag?.from === position}
            sliding={drag !== null}
            moving={moving === record.id}
            style={rowStyle(position)}
            handleProps={handleProps(position)}
            hintId={hintId}
            register={register}
            onMove={(to, focus) => moveTo(position, to, focus)}
            onDoneMoving={() => {
              setMoving(undefined)
              pendingFocus.current = `handle:${record.id}`
            }}
          />
        ))}
      </ol>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </section>
  )
}

/**
 * Songs in the Downloads playlist that aren't downloaded on this device, e.g. after restoring
 * a backup from another device: download them here, or take them off the list.
 */
function MissingNotice({ rows }: { rows: readonly TrackRow[] }) {
  const canDownload = useCanDownload()
  const downloadable = rows.flatMap((row) =>
    row.track && canDownload(row.track) ? [row.track] : [],
  )
  const count = rows.length
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border px-4 py-3">
      <p className="min-w-60 flex-1 text-sm text-text-muted">
        {countLabel(count, 'song')} in Downloads {count === 1 ? 'isn’t' : 'aren’t'} downloaded on
        this device.
      </p>
      {downloadable.length > 0 && (
        <button
          type="button"
          className={buttonClasses({ variant: 'secondary' })}
          onClick={() => void downloadTracks(downloadable)}
        >
          Download {count === 1 ? 'it' : 'them'}
        </button>
      )}
      <button
        type="button"
        className={buttonClasses({ variant: 'ghost' })}
        onClick={() =>
          void removeDownloads(rows.map((row) => ({ id: row.id, title: row.track?.title })))
        }
      >
        Remove from Downloads
      </button>
    </div>
  )
}

/**
 * Why YouTube Music songs can't be downloaded here, and how this device could: FXM Connect where
 * this browser can add it, else what this device can do instead (another browser on a Mac,
 * nothing on iPhone and iPad). Free music downloads anyway.
 */
function youTubeDownloadsNote(): string {
  const device = currentDevice()
  if (canAddConnect(device)) {
    return `Downloading songs from YouTube Music takes ${connectOrApps()}. Songs from ${freeSources().and} download in any browser.`
  }
  return `${howToGetMore(device, 'youtube-downloads')} Songs from ${freeSources().and} download here.`
}

/**
 * The download manager in the library's Downloads tab: how much room the downloads take and
 * whether the browser keeps them, the downloads on their way with their progress and controls,
 * and songs in the playlist that aren't on this device. The playlist itself, in the order the
 * user chose, is the library's (stage 2.6).
 */
export function DownloadsPanel() {
  const live = useDownloadRecords()
  const playlist = usePlaylistView(DOWNLOADS_PLAYLIST_ID)
  const support = useDownloadSupport()
  const ctx = useDownloadContext()
  if (live.status === 'loading') return null
  if (live.status === 'error') {
    return (
      <Notice icon={Info}>
        FXM can't read your downloads in this browser window. Private windows and turned-off site
        data can block it.
      </Notice>
    )
  }
  const { pending, completed } = live.data
  const records = [...pending, ...completed]
  const known = new Set(records.map((record) => record.id))
  const rows = playlist.status === 'ready' ? (playlist.data?.rows ?? []) : []
  const missing = rows.filter((row) => !known.has(entityKey(row.id)))
  return (
    <div className="space-y-6">
      {support === 'unsupported' && (
        <Notice icon={Info}>
          This browser can't store downloads. A current Chrome, Edge, Firefox or Safari can, outside
          private windows.
        </Notice>
      )}
      {support === 'supported' && !ctx.capabilities.mediaBytes && (
        <Notice icon={Info}>{youTubeDownloadsNote()}</Notice>
      )}
      {records.length > 0 && <StorageCard records={records} />}
      {pending.length > 0 && <ActiveDownloads records={pending} />}
      {missing.length > 0 && <MissingNotice rows={missing} />}
    </div>
  )
}
