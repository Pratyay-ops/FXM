import { APP_NAME } from '@fxm/core'
import { useRef } from 'react'
import { Outlet, ScrollRestoration, useLocation, useNavigation } from 'react-router'
import { AppUpdateToast } from '../../features/app-update/app-update-toast'
import { SoundDialogHost } from '../../features/audio-effects/sound-dialog-host'
import { ConnectNotice } from '../../features/connect/connect-notice'
import { DownloadDialogHost } from '../../features/downloads/save/download-dialog-host'
import { FloatingPermissionDialog } from '../../features/floating-widget/floating-widget-button'
import { useCurrentItem } from '../../features/now-playing/playback'
import { PlaybackAnnouncer } from '../../features/now-playing/playback-problem'
import { MiniPlayer, PlayerBar } from '../../features/player/player-bar'
import { PwaShell } from '../../features/pwa/pwa-shell'
import { FeedbackToast } from '../../features/search/feedback'
import { ShareDialogHost } from '../../features/share/share-dialog'
import { SponsorBlockNotices } from '../../features/sponsorblock/sponsorblock-notices'
import { SyncAgent } from '../../features/sync/agent'
import { BottomNav } from './bottom-nav'
import { RouteAnnouncer } from './route-announcer'
import { useDocumentTitle, useRouteHandle } from './route-meta'
import { Sidebar } from './sidebar'
import { TopBar } from './top-bar'

/** Thin bar along the top while a route's code loads (fades in only if it is slow). */
function NavigationProgress() {
  const navigation = useNavigation()
  if (navigation.state === 'idle') return null
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 top-[var(--safe-top)] z-50 h-0.5 overflow-hidden transition-opacity delay-150 duration-300 starting:opacity-0"
    >
      <div className="h-full w-2/5 animate-progress rounded-full bg-accent" />
    </div>
  )
}

/**
 * The app frame: sidebar (768px+), top bar, scrolling page, player bar (768px+),
 * and on phones a mini player above the tab bar. Pages render into <Outlet />.
 * On phones, Now playing fills the screen: no mini player or tab bar (the top
 * bar's back arrow leaves it), which `data-full-screen` tells the CSS.
 */
export function AppLayout() {
  const handle = useRouteHandle()
  const currentItem = useCurrentItem()
  useDocumentTitle(handle, currentItem?.track)
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const fullScreen = pathname === '/now-playing'

  return (
    <>
      {/* biome-ignore lint/a11y/useValidAnchor: a skip link is an in-page link (href="#main"); the handler only replaces the browser's jump */}
      <a
        href="#main"
        onClick={(event) => {
          // Focus <main> directly: the browser's own jump to #main would add a history
          // entry without React Router's state, which breaks Back and the history index.
          event.preventDefault()
          main.current?.focus()
        }}
        // Clear of a notch, and of the window buttons in an installed desktop window that
        // draws its own title bar (--overlay-top, styles/index.css).
        className="sr-only focus:not-sr-only focus:fixed focus:top-[calc(var(--overlay-top)+0.75rem)] focus:left-[calc(var(--safe-left)+0.75rem)] focus:z-50 focus:rounded-full focus:bg-accent focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-on-accent"
      >
        Skip to content
      </a>
      <NavigationProgress />
      <RouteAnnouncer title={handle?.title ?? APP_NAME} />
      <Sidebar />
      <div className="md:pl-rail lg:pl-sidebar">
        <TopBar handle={handle} />
        {/* `relative`: page washes (PageWash) span the whole column, also past max-w-page. */}
        <main
          ref={main}
          id="main"
          tabIndex={-1}
          data-full-screen={fullScreen || undefined}
          className="relative isolate overflow-x-clip px-gutter pt-2 pb-shell outline-none"
        >
          <div className="mx-auto w-full max-w-page">
            <Outlet />
            {/* Floats above the bottom bars: after the page, where it shows. */}
            <ConnectNotice />
          </div>
        </main>
      </div>
      <SponsorBlockNotices />
      <PlayerBar />
      {/* Now Playing has its own big controls on phones. */}
      {!fullScreen && <MiniPlayer />}
      {!fullScreen && <BottomNav />}
      <PlaybackAnnouncer />
      {/* The sleep timer, speed, equalizer and volume, opened from the bars and the menus. */}
      <SoundDialogHost />
      {/* Download and Save to device, opened from the song menus, the lists and Now playing. */}
      <DownloadDialogHost />
      {/* The app's one toast: confirmations of the catalog pages and of the library, also of
          actions taken in the sidebar, on every page. */}
      <FeedbackToast />
      <SyncAgent />
      {/* Phones: Now Playing's own controls fill the screen, so the update toast goes on top. */}
      <PwaShell fullScreen={fullScreen} />
      {/* The Android app's offer of a new version, in the same place (stage 6.6). */}
      <AppUpdateToast fullScreen={fullScreen} />
      <ShareDialogHost />
      <FloatingPermissionDialog />
      <ScrollRestoration />
    </>
  )
}
