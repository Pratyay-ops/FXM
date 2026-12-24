import * as bridge from '@fxm/desktop/bridge'
import {
  DESKTOP_URL_REFRESH_MARGIN_MS,
  DesktopAudioEngine,
  type DesktopShell,
  type MediaAction,
  type NowPlaying,
  type ShellInvoke,
} from '@fxm/desktop/bridge'
import type { DirectAudioEngineOptions } from '@fxm/player'
import { testStream } from '@fxm/player/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_CONNECTION, useConnection } from '../../features/connect/connection'
import {
  fileSavingAvailable,
  saveDestination,
  setDeviceSaver,
} from '../../features/downloads/save/device'
import { getPlayer, resetPlayback } from '../../features/now-playing/playback'
import { bundledNotices, connectBundledNotices } from '../../features/settings/bundled-notices'
import { connectDesktopNotices, setUpDesktopDeviceSaver, setUpDesktopPlayback } from './desktop'

afterEach(() => {
  resetPlayback()
  useConnection.setState(INITIAL_CONNECTION, true)
  connectBundledNotices(undefined)
  setDeviceSaver(undefined)
})

/**
 * The real bridge, recording the engines it creates and the options it creates them with, as
 * `setUpDesktopPlayback` loads it.
 */
function recordingBridge() {
  const engines: DesktopAudioEngine[] = []
  const options: (DirectAudioEngineOptions | undefined)[] = []
  const loadBridge = async () => ({
    createDesktopPlayback: (playback?: Parameters<typeof bridge.createDesktopPlayback>[0]) => {
      const desktop = bridge.createDesktopPlayback(playback)
      return {
        ...desktop,
        createEngine: (engineOptions?: DirectAudioEngineOptions) => {
          const engine = desktop.createEngine(engineOptions)
          engines.push(engine)
          options.push(engineOptions)
          return engine
        },
      }
    },
  })
  return { engines, options, loadBridge }
}

/** A desktop shell that records the tray and sends native events on request. */
function fakeShell() {
  const shown: NowPlaying[] = []
  const media = new Set<(action: MediaAction) => void>()
  const shell: DesktopShell = {
    environment: async () => ({ os: 'macos', osVersion: '15.5.0', tray: false }),
    setNowPlaying: async (now) => {
      shown.push(now)
    },
    onMediaAction(listener) {
      media.add(listener)
      return () => media.delete(listener)
    },
    onNetworkChange: () => () => {},
  }
  return {
    shell,
    shown,
    click: (action: MediaAction) => {
      for (const listener of media) listener(action)
    },
  }
}

describe('setUpDesktopPlayback', () => {
  it("builds the app's player with the desktop's engine, options, tray and lifecycle rules", async () => {
    const fake = fakeShell()
    const { engines, loadBridge } = recordingBridge()

    const lifecycle = await setUpDesktopPlayback({
      tauri: true,
      loadBridge,
      playback: { shell: fake.shell, locks: undefined, onError: () => {} },
    })
    const player = getPlayer()

    // The engine plays only probed URLs, with the real macOS version's codecs (stage 7.3).
    expect(engines).toHaveLength(1)
    expect(engines[0]).toBeInstanceOf(DesktopAudioEngine)
    // The lifecycle resolves URLs again an hour before they expire, on the native network.
    expect(lifecycle?.refreshBeforeExpiryMs).toBe(DESKTOP_URL_REFRESH_MARGIN_MS)
    expect(typeof lifecycle?.network.subscribe).toBe('function')
    // The tray follows the player, and its menu drives it.
    const toggle = vi.spyOn(player, 'toggle')
    fake.click('toggle')
    expect(toggle).toHaveBeenCalledOnce()
  })

  it("gives the desktop's engine the equalizer's readability rule (stage 8.1)", async () => {
    const fake = fakeShell()
    const { options, loadBridge } = recordingBridge()

    await setUpDesktopPlayback({
      tauri: true,
      loadBridge,
      playback: { shell: fake.shell, locks: undefined, onError: () => {} },
    })
    // The desktop app reaches YouTube natively, with every byte readable through Rust.
    useConnection.setState({
      platform: 'desktop',
      capabilities: { youtube: 'full', mediaBytes: true, spotify: 'anonymous', fileSystem: true },
    })

    const isReadable = options[0]?.isReadable
    expect(isReadable).toBeDefined()
    // Web Audio reads the user's files, the free sources, and progressive googlevideo streams
    // routed through stage 7.6's fxm-media: scheme (except WebM/Opus on macOS, guarded by
    // DesktopAudioEngine).
    expect(isReadable?.(testStream('file', { url: 'blob:http://tauri.localhost/0f1e' }))).toBe(true)
    const archive = testStream('archive', { url: 'https://archive.org/download/item/01.flac' })
    expect(isReadable?.(archive)).toBe(true)
    const youtube = testStream('ytm', {
      url: 'https://rr1---sn-x.googlevideo.com/videoplayback?itag=140',
      protocol: 'progressive',
      container: 'mp4',
    })
    expect(isReadable?.(youtube)).toBe(true)
    const youtubeHls = testStream('ytm', {
      url: 'https://rr1---sn-x.googlevideo.com/videoplayback?itag=96',
      protocol: 'hls',
    })
    expect(isReadable?.(youtubeHls)).toBe(false)
  })

  it('does nothing in a browser, without downloading the bridge', async () => {
    const loadBridge = vi.fn()

    expect(await setUpDesktopPlayback({ tauri: false, loadBridge })).toBeUndefined()
    expect(loadBridge).not.toHaveBeenCalled()
  })
})

describe('setUpDesktopDeviceSaver', () => {
  it('registers createDesktopDeviceSaver inside Tauri so file saving is available', async () => {
    const choose = vi.fn(async () => ({
      fileName: 'Artist - Song.mp3',
      write: async () => {},
      discard: async () => {},
    }))
    const createDesktopDeviceSaver = vi.fn(() => ({ choose }))
    const loadBridge = vi.fn(async () => ({ createDesktopDeviceSaver }))

    expect(fileSavingAvailable('desktop')).toBe(false)
    expect(await setUpDesktopDeviceSaver({ tauri: true, loadBridge })).toBe(true)
    expect(loadBridge).toHaveBeenCalledOnce()
    expect(createDesktopDeviceSaver).toHaveBeenCalledOnce()
    expect(saveDestination('desktop')).toBe('app')
    expect(fileSavingAvailable('desktop')).toBe(true)
  })

  it('does nothing in a browser, without downloading the bridge', async () => {
    const loadBridge = vi.fn()

    expect(await setUpDesktopDeviceSaver({ tauri: false, loadBridge })).toBe(false)
    expect(loadBridge).not.toHaveBeenCalled()
    expect(fileSavingAvailable('desktop')).toBe(false)
  })
})

describe('connectDesktopNotices', () => {
  it('lets Settings → About read the notices the desktop app carries, once opened', async () => {
    const readThirdPartyNotices = vi.fn(async () => 'FXM desktop app: third-party notices\n')
    const loadBridge = vi.fn(async () => ({ readThirdPartyNotices }))

    connectDesktopNotices({ tauri: true, loadBridge })
    // Nothing is loaded or read before About asks.
    expect(loadBridge).not.toHaveBeenCalled()

    const read = bundledNotices()
    expect(read).toBeDefined()
    await expect(read?.()).resolves.toBe('FXM desktop app: third-party notices\n')
    expect(readThirdPartyNotices).toHaveBeenCalledOnce()
  })

  it('passes on why a build has none', async () => {
    const reason = 'This build of FXM carries no third-party notices file: release builds do.'
    connectDesktopNotices({
      tauri: true,
      loadBridge: async () => ({ readThirdPartyNotices: () => Promise.reject(reason) }),
    })
    await expect(bundledNotices()?.()).rejects.toBe(reason)
  })

  it('connects nothing in a browser, which links the site’s notices instead', () => {
    const loadBridge = vi.fn()
    connectDesktopNotices({ tauri: false, loadBridge })
    expect(bundledNotices()).toBeUndefined()
    expect(loadBridge).not.toHaveBeenCalled()
  })

  it('reads them through the real bridge’s command', async () => {
    // The bridge's reader, with Tauri's invoke faked: the command its Rust side registers.
    const invoke = vi.fn(async () => 'notices')
    connectDesktopNotices({
      tauri: true,
      loadBridge: async () => ({
        readThirdPartyNotices: () =>
          bridge.readThirdPartyNotices({ invoke: invoke as unknown as ShellInvoke }),
      }),
    })
    await expect(bundledNotices()?.()).resolves.toBe('notices')
    expect(invoke).toHaveBeenCalledWith(bridge.NOTICES_COMMAND)
  })
})
