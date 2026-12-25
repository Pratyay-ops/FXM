import type { FloatingWidgetLayout } from '@fxm/player'
import { getPlayer } from '../now-playing/playback'
import { usePlayerStore } from '../player/player-store'

interface DocumentPictureInPictureApi {
  readonly window?: Window | null
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>
}

interface PiPGlobal {
  documentPictureInPicture?: DocumentPictureInPictureApi
}

const HORIZONTAL_SIZE = { width: 360, height: 158 } as const
const VERTICAL_SIZE = { width: 224, height: 312 } as const

let openWindow: Window | undefined
let unsubscribeStore: (() => void) | undefined
let currentLayout: Exclude<FloatingWidgetLayout, 'auto'> = 'horizontal'
let onCloseCallback: (() => void) | undefined

function pipApi(): DocumentPictureInPictureApi | undefined {
  const api = (globalThis as PiPGlobal).documentPictureInPicture
  return typeof api?.requestWindow === 'function' ? api : undefined
}

function resolvePipLayout(layout: FloatingWidgetLayout): Exclude<FloatingWidgetLayout, 'auto'> {
  if (layout === 'vertical') return 'vertical'
  if (layout === 'horizontal') return 'horizontal'
  return globalThis.innerWidth > globalThis.innerHeight ? 'vertical' : 'horizontal'
}

function sizeFor(layout: Exclude<FloatingWidgetLayout, 'auto'>) {
  return layout === 'vertical' ? VERTICAL_SIZE : HORIZONTAL_SIZE
}

function iconSvg(
  kind: 'prev' | 'next' | 'play' | 'pause' | 'rotate' | 'close' | 'repeat' | 'repeatOne',
): string {
  const paths = {
    prev: '<path fill="currentColor" d="M6 5h2a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm12.48.29-8.1 6.08a.8.8 0 0 0 0 1.26l8.1 6.08a.8.8 0 0 0 1.28-.63V5.92a.8.8 0 0 0-1.28-.63z"/>',
    next: '<path fill="currentColor" d="M16 5h2a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM5.52 5.29l8.1 6.08a.8.8 0 0 1 0 1.26l-8.1 6.08a.8.8 0 0 1-1.28-.63V5.92a.8.8 0 0 1 1.28-.63z"/>',
    play: '<path fill="currentColor" d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.87-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z"/>',
    pause:
      '<path fill="currentColor" d="M7 5h3a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm7 0h3a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>',
    rotate:
      '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M16.5 3.5l3 3-3 3M19.5 6.5h-9a4 4 0 0 0-4 4v1M7.5 20.5l-3-3 3-3M4.5 17.5h9a4 4 0 0 0 4-4v-1"/>',
    close:
      '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    repeat:
      '<path fill="currentColor" d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/>',
    repeatOne:
      '<path fill="currentColor" d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z"/>',
  }
  return `<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">${paths[kind]}</svg>`
}

function injectStyles(doc: Document): void {
  const style = doc.createElement('style')
  style.textContent = `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%;
      background: #12121a; color: #f6f6f8;
      font-family: system-ui, -apple-system, sans-serif;
      overflow: hidden;
      user-select: none;
    }
    .card {
      width: 100%; height: 100%;
      display: flex; flex-direction: column;
      padding: 12px; gap: 10px;
      background: #12121a;
      border: 1px solid rgba(255,255,255,.16);
    }
    .header {
      display: flex; align-items: center; gap: 8px; min-width: 0;
    }
    .meta { min-width: 0; flex: 1; }
    .title {
      font-size: 14px; font-weight: 700; line-height: 1.25;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .artist {
      font-size: 12px; color: #b4b8c5; margin-top: 2px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .tools { display: flex; gap: 4px; flex-shrink: 0; }
    button {
      border: 0; color: #fff; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center;
      border-radius: 999px;
      transition: transform 80ms ease, background-color 120ms ease;
    }
    button:active { transform: scale(0.95); }
    button:focus-visible { outline: 2px solid #818cf8; outline-offset: 2px; }
    .tool { width: 32px; height: 32px; background: rgba(255,255,255,.1); }
    .tool:hover { background: rgba(255,255,255,.2); }
    .controls {
      flex: 1; display: flex; align-items: center; justify-content: center; gap: 18px;
    }
    .ctrl { width: 52px; height: 52px; background: rgba(255,255,255,.16); }
    .ctrl:hover { background: rgba(255,255,255,.25); }
    .ctrl.primary { width: 58px; height: 58px; background: #6366f1; }
    .ctrl.primary:hover { background: #4f46e5; }
    .ctrl.repeat { width: 40px; height: 40px; background: rgba(255,255,255,.1); opacity: 0.7; }
    .ctrl.repeat[data-mode="all"] {
      opacity: 1; background: rgba(99,102,241,.35); outline: 1px solid #6366f1;
    }
    .ctrl.repeat[data-mode="one"] { opacity: 1; background: #6366f1; }
    .card[data-layout="vertical"] {
      align-items: center; text-align: center; padding: 12px 10px;
    }
    .card[data-layout="vertical"] .header {
      flex-direction: column-reverse; width: 100%; gap: 8px;
    }
    .card[data-layout="vertical"] .title {
      white-space: normal; display: -webkit-box;
      -webkit-line-clamp: 2; -webkit-box-orient: vertical;
    }
    .card[data-layout="vertical"] .controls {
      flex-direction: column; gap: 12px;
    }
  `
  doc.head.append(style)
}

function cleanup(): void {
  unsubscribeStore?.()
  unsubscribeStore = undefined
  openWindow = undefined
  const cb = onCloseCallback
  onCloseCallback = undefined
  cb?.()
}

export function isPipWindowOpen(): boolean {
  return openWindow !== undefined && !openWindow.closed
}

export function closePipWindow(): void {
  const win = openWindow
  if (win && !win.closed) win.close()
  cleanup()
}

export function updatePipLayout(layout: FloatingWidgetLayout): void {
  const resolved = resolvePipLayout(layout)
  currentLayout = resolved
  const win = openWindow
  if (!win || win.closed) return
  win.document.querySelector('.card')?.setAttribute('data-layout', resolved)
  const size = sizeFor(resolved)
  try {
    win.resizeTo(size.width, size.height)
  } catch {
    // Some browsers restrict resizeTo; CSS layout still updates immediately.
  }
}

export async function openPipWindow(options: {
  readonly layout: FloatingWidgetLayout
  readonly onLayoutFlip: (next: Exclude<FloatingWidgetLayout, 'auto'>) => void
  readonly onClose: () => void
}): Promise<boolean> {
  const api = pipApi()
  if (!api) return false
  if (isPipWindowOpen()) {
    updatePipLayout(options.layout)
    return true
  }

  const resolved = resolvePipLayout(options.layout)
  currentLayout = resolved
  const size = sizeFor(resolved)
  const win = await api.requestWindow(size)
  openWindow = win
  onCloseCallback = options.onClose
  win.document.title = 'FXM Player'
  injectStyles(win.document)

  const card = win.document.createElement('div')
  card.className = 'card'
  card.setAttribute('data-layout', resolved)

  const header = win.document.createElement('div')
  header.className = 'header'

  const meta = win.document.createElement('div')
  meta.className = 'meta'
  const titleEl = win.document.createElement('div')
  titleEl.className = 'title'
  const artistEl = win.document.createElement('div')
  artistEl.className = 'artist'
  meta.append(titleEl, artistEl)

  const tools = win.document.createElement('div')
  tools.className = 'tools'
  const rotateBtn = win.document.createElement('button')
  rotateBtn.type = 'button'
  rotateBtn.className = 'tool'
  rotateBtn.setAttribute('aria-label', 'Switch layout')
  rotateBtn.innerHTML = iconSvg('rotate')
  rotateBtn.addEventListener('click', () => {
    const next = currentLayout === 'horizontal' ? 'vertical' : 'horizontal'
    updatePipLayout(next)
    options.onLayoutFlip(next)
  })
  const closeBtn = win.document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'tool'
  closeBtn.setAttribute('aria-label', 'Close floating widget')
  closeBtn.innerHTML = iconSvg('close')
  closeBtn.addEventListener('click', () => closePipWindow())
  tools.append(rotateBtn, closeBtn)

  header.append(meta, tools)

  const controls = win.document.createElement('div')
  controls.className = 'controls'

  const prevBtn = win.document.createElement('button')
  prevBtn.type = 'button'
  prevBtn.className = 'ctrl'
  prevBtn.setAttribute('aria-label', 'Previous')
  prevBtn.innerHTML = iconSvg('prev')
  prevBtn.addEventListener('click', () => void getPlayer().previous())

  const playBtn = win.document.createElement('button')
  playBtn.type = 'button'
  playBtn.className = 'ctrl primary'
  playBtn.addEventListener('click', () => {
    const player = getPlayer()
    if (usePlayerStore.getState().isPlaying) player.pause()
    else void player.play()
  })

  const nextBtn = win.document.createElement('button')
  nextBtn.type = 'button'
  nextBtn.className = 'ctrl'
  nextBtn.setAttribute('aria-label', 'Next')
  nextBtn.innerHTML = iconSvg('next')
  nextBtn.addEventListener('click', () => void getPlayer().next())

  const repeatBtn = win.document.createElement('button')
  repeatBtn.type = 'button'
  repeatBtn.className = 'ctrl repeat'
  repeatBtn.addEventListener('click', () => usePlayerStore.getState().cycleRepeat())

  controls.append(repeatBtn, prevBtn, playBtn, nextBtn)
  card.append(header, controls)
  win.document.body.append(card)

  const sync = () => {
    const player = getPlayer()
    const { queue } = player.getState()
    const item = queue.index >= 0 ? queue.items[queue.index] : undefined
    const playing = usePlayerStore.getState().isPlaying
    const repeat = queue.repeat
    titleEl.textContent = item?.track.title ?? 'Not playing'
    artistEl.textContent =
      item === undefined
        ? 'FXM'
        : item.track.artists.map((artist) => artist.name).join(', ') || 'FXM'
    playBtn.innerHTML = iconSvg(playing ? 'pause' : 'play')
    playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play')
    repeatBtn.setAttribute('data-mode', repeat)
    repeatBtn.innerHTML = iconSvg(repeat === 'one' ? 'repeatOne' : 'repeat')
    repeatBtn.setAttribute(
      'aria-label',
      repeat === 'one' ? 'Repeat one song' : repeat === 'all' ? 'Repeat playlist' : 'Repeat off',
    )
  }

  sync()
  unsubscribeStore = usePlayerStore.subscribe(sync)
  win.addEventListener('pagehide', cleanup, { once: true })
  return true
}
