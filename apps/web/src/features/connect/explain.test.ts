import { afterEach, describe, expect, it, vi } from 'vitest'
import { RELEASED } from './config'
import { detectDevice } from './device'
import {
  appsReachSentence,
  appsSentence,
  canGetMoreHere,
  connectExtensionOrApps,
  connectOrApps,
  describeConnect,
  describeLite,
  describeSpotify,
  describeYouTube,
  explainConnection,
  getMoreLabel,
  howToGetMore,
  isDetecting,
  reachSentence,
} from './explain'
import {
  CONNECT_STATUS,
  DETECTING,
  readyConnection,
  TIER_CAPABILITIES,
  USER_AGENTS,
} from './testing'

const device = (userAgent: string) => detectDevice({ userAgent })
const chrome = device(USER_AGENTS.chromeWindows)
const firefox = device(USER_AGENTS.firefoxLinux)
const macSafari = device(USER_AGENTS.safariMac)
const iphone = device(USER_AGENTS.iphone)
const android = device(USER_AGENTS.androidChrome)

describe('explainConnection', () => {
  it('says it is still checking before detection is done', () => {
    expect(explainConnection(DETECTING)).toEqual([
      'Checking how FXM can reach music on this device…',
    ])
  })

  it("explains FXM Connect's answer while Lite's check still runs", () => {
    const previewed = { ...DETECTING, connect: CONNECT_STATUS.absent, lite: 'checking' as const }
    expect(isDetecting(previewed)).toBe(false)
    expect(explainConnection(previewed, chrome)).toEqual([
      "FXM Connect isn't installed in this browser.",
      'Checking whether Lite works in this browser…',
    ])
  })

  it('names FXM Connect and its version in Full', () => {
    const lines = explainConnection(
      readyConnection({
        connect: CONNECT_STATUS.present,
        capabilities: TIER_CAPABILITIES.full,
        lite: 'not-needed',
      }),
    )
    expect(lines).toEqual(['FXM Connect 0.1.0 is on in this browser.'])
  })

  it('explains Lite: no FXM Connect, and the check passed', () => {
    expect(
      explainConnection(readyConnection({ capabilities: TIER_CAPABILITIES.lite, lite: 'passed' })),
    ).toEqual([
      "FXM Connect isn't installed in this browser.",
      "Lite's check passed: YouTube Music answers this browser without an install.",
    ])
  })

  it('explains Free only: the check failed, or Lite is switched off', () => {
    expect(explainConnection(readyConnection({ lite: 'failed' }))[1]).toMatch(/didn't pass/)
    expect(explainConnection(readyConnection({ lite: 'switched-off' }))[1]).toMatch(
      /switched off for everyone/,
    )
  })

  it("says what YouTube Music needs when Lite's check fails, for the device", () => {
    expect(describeLite('failed', chrome)).toBe(
      "Lite's check didn't pass in this browser, so YouTube Music needs FXM Connect here.",
    )
    expect(describeLite('failed', macSafari)).toBe(
      "Lite's check didn't pass in this browser, so YouTube Music needs FXM Connect, which Safari can't add.",
    )
    expect(describeLite('failed', iphone)).toBe(
      "Lite's check didn't pass in this browser, so YouTube Music isn't available in this browser.",
    )
    expect(describeLite('failed', android)).toBe(
      "Lite's check didn't pass in this browser, so YouTube Music needs the Android app here.",
    )
  })

  it('says an outdated FXM Connect goes unused, and which version FXM needs', () => {
    expect(describeConnect(CONNECT_STATUS.outdated)).toBe(
      "FXM Connect 0.0.9 is too old for this version of FXM, so FXM doesn't use it. FXM needs version 0.1.0 or later.",
    )
  })

  it('says a missing FXM Connect worked before and may be off or blocked', () => {
    expect(describeConnect(CONNECT_STATUS.missing)).toBe(
      "FXM Connect worked in this browser before (version 0.1.0), but it isn't answering now. It may be turned off, removed or blocked by the browser.",
    )
  })

  it('mentions the Spotify login when FXM Connect offers it, for the account connection', () => {
    const lines = explainConnection(
      readyConnection({
        connect: { ...CONNECT_STATUS.present, features: ['youtube', 'spotify', 'spotify-login'] },
        capabilities: { ...TIER_CAPABILITIES.full, spotify: 'account' },
        lite: 'not-needed',
      }),
    )
    // The app uses the login only for a connected account (stage 3.5, released, experimental).
    expect(RELEASED.spotifyAccount).toBe(true)
    expect(lines).toContain(
      'FXM Connect allows your Spotify login from this browser, for when you connect your Spotify account (experimental).',
    )
    expect(lines.join(' ')).not.toMatch(/lets FXM use your Spotify login/)
  })

  it('speaks of the app on desktop and Android', () => {
    expect(
      explainConnection(
        readyConnection({ platform: 'desktop', capabilities: TIER_CAPABILITIES.full }),
      ),
    ).toEqual(['The desktop app reaches every service directly, with nothing else to install.'])
    expect(explainConnection(readyConnection({ platform: 'android' }))).toEqual([
      "This version of the Android app can't reach YouTube Music or Spotify yet.",
    ])
  })

  it('admits a failed detection', () => {
    expect(explainConnection(readyConnection({ phase: 'failed' }))[0]).toMatch(/couldn't check/)
  })
})

describe('the short descriptions', () => {
  it('describe each Lite state, and nothing when Lite is not needed', () => {
    expect(describeLite('not-needed')).toBeUndefined()
    expect(describeLite('checking')).toMatch(/Checking/)
    expect(describeLite('unavailable')).toMatch(/isn't available/)
  })

  it('describe what YouTube and Spotify allow', () => {
    expect(describeYouTube(TIER_CAPABILITIES.lite)).toMatch(/through Lite/)
    expect(describeYouTube(TIER_CAPABILITIES.free)).toBe('Not reachable')
    expect(describeSpotify(TIER_CAPABILITIES.full)).toBe('Reachable')
    expect(describeSpotify(TIER_CAPABILITIES.lite)).toBe('Not reachable')
    // With FXM Connect's login option on: allowed, and used once an account is connected.
    expect(describeSpotify({ ...TIER_CAPABILITIES.full, spotify: 'account' })).toBe(
      'Reachable. Your Spotify login is allowed, for when you connect your Spotify account (experimental)',
    )
  })
})

describe('how a device gets more', () => {
  it('offers the extension and desktop app on computers', () => {
    for (const computer of [chrome, firefox]) {
      expect(howToGetMore(computer, 'youtube-and-spotify')).toBe(
        'For YouTube Music and Spotify, add the free FXM Connect extension, or use the desktop app.',
      )
      expect(howToGetMore(computer, 'spotify')).toBe(
        'For Spotify, add the free FXM Connect extension, or use the desktop app.',
      )
    }
    expect(howToGetMore({ browser: 'other', os: 'linux' }, 'spotify')).toBe(
      'For Spotify, add the free FXM Connect extension to Chrome, Edge, Brave or Firefox, or use the desktop app.',
    )
  })

  it('sends Safari on a Mac to another browser, and offers nothing on iPhone and iPad', () => {
    expect(howToGetMore(macSafari, 'spotify')).toBe(
      "Spotify needs FXM Connect, which Safari can't add. On this Mac, open FXM in Chrome, Edge, Brave or Firefox and add it there, or use the desktop app.",
    )
    expect(howToGetMore(iphone, 'youtube-and-spotify')).toBe(
      "YouTube Music and Spotify need FXM Connect, which isn't available on iPhone and iPad.",
    )
  })

  it('offers the released desktop and Android apps on their devices', () => {
    expect(howToGetMore(android, 'youtube-and-spotify')).toBe(
      'For YouTube Music and Spotify, use the Android app, which has everything built in.',
    )
    for (const somewhere of [chrome, firefox, macSafari, iphone]) {
      expect(howToGetMore(somewhere, 'spotify')).not.toMatch(/Android app/)
    }
    expect(appsSentence()).toBe(
      'The desktop and Android apps need no extension: they have everything built in.',
    )
  })

  it('knows where something can be installed right now', () => {
    expect(canGetMoreHere(chrome)).toBe(true)
    expect(canGetMoreHere(macSafari)).toBe(true)
    expect(canGetMoreHere(iphone)).toBe(false)
    expect(canGetMoreHere(android)).toBe(true)
  })

  it('says the same about YouTube Music alone, and its downloads', () => {
    expect(howToGetMore(chrome, 'youtube')).toBe(
      'For YouTube Music, add the free FXM Connect extension, or use the desktop app.',
    )
    expect(howToGetMore(iphone, 'youtube')).toBe(
      "YouTube Music needs FXM Connect, which isn't available on iPhone and iPad.",
    )
    expect(howToGetMore(chrome, 'youtube-downloads')).toBe(
      'For downloads of YouTube Music songs, add the free FXM Connect extension, or use the desktop app.',
    )
    expect(howToGetMore(android, 'youtube-downloads')).toBe(
      'For downloads of YouTube Music songs, use the Android app, which has everything built in.',
    )
  })

  it('names the way forward on its buttons: what can be got here, else the options', () => {
    expect(getMoreLabel(chrome)).toBe('Get FXM Connect')
    expect(getMoreLabel(macSafari)).toBe('Get FXM Connect')
    expect(getMoreLabel(iphone)).toBe('See your options')
    expect(getMoreLabel(android)).toBe('Get the Android app')
  })

  it('says how this device reaches a service', () => {
    // Where a browser can add FXM Connect: the extension, and the apps that are out.
    expect(reachSentence('YouTube Music', chrome)).toBe(appsReachSentence('YouTube Music'))
    // Elsewhere, what this device can do instead, never an install it can't make.
    expect(reachSentence('YouTube Music', iphone)).toBe(
      "YouTube Music needs FXM Connect, which isn't available on iPhone and iPad.",
    )
    expect(reachSentence('Spotify', macSafari)).toBe(
      "Spotify needs FXM Connect, which Safari can't add. On this Mac, open FXM in Chrome, Edge, Brave or Firefox and add it there, or use the desktop app.",
    )
    expect(reachSentence('YouTube Music', android)).toBe(
      'For YouTube Music, use the Android app, which has everything built in.',
    )
  })
})

describe('the sentences that name the apps', () => {
  it('offer FXM Connect and both released apps', () => {
    expect(RELEASED.desktop && RELEASED.android).toBe(true)
    expect(connectOrApps()).toBe('FXM Connect, the desktop app or the Android app')
    expect(connectExtensionOrApps()).toBe(
      'the free FXM Connect browser extension or the desktop and Android apps',
    )
    expect(appsReachSentence('YouTube Music')).toBe(
      'FXM reaches YouTube Music through the free FXM Connect browser extension, or through the desktop and Android apps.',
    )
  })
})

describe('once the desktop app is out', () => {
  // The words of a release that carries the desktop app (stage 7.5), over a release map with it
  // on and the Android app still to come. RELEASED keeps it off until a release carries it.
  async function explainWithDesktop() {
    vi.resetModules()
    vi.doMock('./config', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./config')>()
      return { ...actual, RELEASED: { ...actual.RELEASED, desktop: true, android: false } }
    })
    return import('./explain')
  }

  afterEach(() => {
    vi.doUnmock('./config')
    vi.resetModules()
  })

  it('offers it next to FXM Connect on computers', async () => {
    const { howToGetMore, reachSentence } = await explainWithDesktop()
    for (const computer of [chrome, firefox]) {
      expect(howToGetMore(computer, 'youtube-and-spotify')).toBe(
        'For YouTube Music and Spotify, add the free FXM Connect extension, or use the desktop app.',
      )
      expect(howToGetMore(computer, 'spotify')).toBe(
        'For Spotify, add the free FXM Connect extension, or use the desktop app.',
      )
    }
    expect(howToGetMore({ browser: 'other', os: 'linux' }, 'spotify')).toBe(
      'For Spotify, add the free FXM Connect extension to Chrome, Edge, Brave or Firefox, or use the desktop app.',
    )
    expect(howToGetMore(macSafari, 'spotify')).toBe(
      "Spotify needs FXM Connect, which Safari can't add. On this Mac, open FXM in Chrome, Edge, Brave or Firefox and add it there, or use the desktop app.",
    )
    expect(howToGetMore(chrome, 'youtube')).toBe(
      'For YouTube Music, add the free FXM Connect extension, or use the desktop app.',
    )
    expect(howToGetMore(chrome, 'youtube-downloads')).toBe(
      'For downloads of YouTube Music songs, add the free FXM Connect extension, or use the desktop app.',
    )
    expect(reachSentence('Spotify', macSafari)).toBe(
      "Spotify needs FXM Connect, which Safari can't add. On this Mac, open FXM in Chrome, Edge, Brave or Firefox and add it there, or use the desktop app.",
    )
  })

  it('offers it on computers only, and the Android app only once that is out too', async () => {
    const { appsSentence, howToGetMore } = await explainWithDesktop()
    for (const somewhere of [chrome, firefox, macSafari, iphone]) {
      expect(howToGetMore(somewhere, 'spotify')).not.toMatch(/Android app/)
    }
    expect(howToGetMore(iphone, 'spotify')).not.toMatch(/desktop app/)
    expect(howToGetMore(android, 'youtube-and-spotify')).toBe(
      "YouTube Music and Spotify need FXM Connect, which browsers on Android can't add. The Android app is coming soon.",
    )
    expect(appsSentence()).toBe(
      'The desktop app needs no extension: it has everything built in. The Android app is coming soon.',
    )
  })

  it('names it in the sentences that name the apps, with the Android app as coming', async () => {
    const { appsReachSentence, connectExtensionOrApps, connectOrApps } = await explainWithDesktop()
    expect(connectOrApps()).toBe('FXM Connect or the desktop app')
    expect(connectExtensionOrApps()).toBe(
      'the free FXM Connect browser extension or the desktop app',
    )
    expect(appsReachSentence('YouTube Music')).toBe(
      'FXM reaches YouTube Music through the free FXM Connect browser extension, or through the desktop app. The Android app is coming soon.',
    )
  })
})
