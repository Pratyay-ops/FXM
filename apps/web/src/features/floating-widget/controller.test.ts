import type { FloatingWidgetStatus } from '@fxm/player'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  initFloatingWidget,
  requestOverlayPermission,
  resetFloatingWidgetForTest,
  setFloatingWidgetLayout,
  toggleFloatingWidget,
} from './controller'
import { useFloatingWidgetStore } from './store'

interface MockGlobal {
  Capacitor?: {
    isNativePlatform: () => boolean
    Plugins: Record<string, unknown>
  }
  documentPictureInPicture?: {
    requestWindow: (opts?: { width?: number; height?: number }) => Promise<Window>
  }
}

function installAndroidPlugin(initial: FloatingWidgetStatus) {
  let status = { ...initial }
  let listener: ((event: FloatingWidgetStatus) => void) | undefined
  let repeatListener: ((event: { mode: 'off' | 'all' | 'one' }) => void) | undefined
  const plugin = {
    attach: vi.fn(),
    load: vi.fn(),
    setUpcoming: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    setVolume: vi.fn(),
    ack: vi.fn(),
    saveSnapshot: vi.fn(),
    release: vi.fn(),
    addListener: vi.fn((event: string, fn: (payload: never) => void) => {
      if (event === 'floatingWidget') listener = fn as typeof listener
      if (event === 'repeat') repeatListener = fn as typeof repeatListener
      return { remove: vi.fn() }
    }),
    getFloatingWidgetStatus: vi.fn(async () => status),
    requestFloatingWidgetPermission: vi.fn(async () => ({
      opened: true,
      permissionGranted: false,
    })),
    showFloatingWidget: vi.fn(async (opts?: { layout?: FloatingWidgetStatus['layout'] }) => {
      status = {
        ...status,
        active: status.permissionGranted,
        layout: opts?.layout ?? status.layout,
      }
      return status
    }),
    hideFloatingWidget: vi.fn(async () => {
      status = { ...status, active: false }
      return status
    }),
    setFloatingWidgetLayout: vi.fn(async (opts: { layout: FloatingWidgetStatus['layout'] }) => {
      status = { ...status, layout: opts.layout }
      return status
    }),
  }

  ;(globalThis as MockGlobal).Capacitor = {
    isNativePlatform: () => true,
    Plugins: { FxmPlayer: plugin },
  }

  return {
    plugin,
    emit(next: FloatingWidgetStatus) {
      status = { ...next }
      listener?.(next)
    },
    emitRepeat(mode: 'off' | 'all' | 'one') {
      repeatListener?.({ mode })
    },
  }
}

beforeEach(() => {
  localStorage.clear()
  resetFloatingWidgetForTest()
})

afterEach(() => {
  delete (globalThis as MockGlobal).Capacitor
  delete (globalThis as MockGlobal).documentPictureInPicture
  resetFloatingWidgetForTest()
})

describe('floating widget controller', () => {
  it('stays unsupported when neither Android overlay nor Document PiP exists', async () => {
    await initFloatingWidget()
    expect(useFloatingWidgetStore.getState()).toMatchObject({
      backend: 'none',
      supported: false,
      active: false,
    })
  })

  it('handles Android overlay permission prompt, show, hide, layout and events', async () => {
    const { plugin, emit } = installAndroidPlugin({
      supported: true,
      permissionGranted: false,
      active: false,
      layout: 'auto',
    })

    await initFloatingWidget()
    expect(useFloatingWidgetStore.getState()).toMatchObject({
      backend: 'android',
      supported: true,
      permissionGranted: false,
      active: false,
      layout: 'auto',
    })

    // Without overlay permission, toggling opens the permission prompt rather than showing.
    await toggleFloatingWidget()
    expect(useFloatingWidgetStore.getState().needsPermissionPrompt).toBe(true)
    expect(plugin.showFloatingWidget).not.toHaveBeenCalled()

    await requestOverlayPermission()
    expect(plugin.requestFloatingWidgetPermission).toHaveBeenCalledWith({
      autoShow: true,
      layout: 'auto',
    })

    // User grants permission and native plugin reports active.
    emit({ supported: true, permissionGranted: true, active: true, layout: 'auto' })
    expect(useFloatingWidgetStore.getState()).toMatchObject({
      permissionGranted: true,
      active: true,
      needsPermissionPrompt: false,
    })

    await setFloatingWidgetLayout('vertical')
    expect(plugin.setFloatingWidgetLayout).toHaveBeenCalledWith({ layout: 'vertical' })
    expect(useFloatingWidgetStore.getState().layout).toBe('vertical')

    await toggleFloatingWidget()
    expect(plugin.hideFloatingWidget).toHaveBeenCalledOnce()
    expect(useFloatingWidgetStore.getState().active).toBe(false)

    await toggleFloatingWidget()
    expect(plugin.showFloatingWidget).toHaveBeenCalledWith({ layout: 'vertical' })
    expect(useFloatingWidgetStore.getState().active).toBe(true)
  })

  it('syncs native floating widget repeat events to the player queue', async () => {
    const { getPlayer } = await import('../now-playing/playback')
    const { emitRepeat } = installAndroidPlugin({
      supported: true,
      permissionGranted: true,
      active: true,
      layout: 'auto',
    })
    await initFloatingWidget()
    emitRepeat('all')
    expect(getPlayer().getState().queue.repeat).toBe('all')
    emitRepeat('one')
    expect(getPlayer().getState().queue.repeat).toBe('one')
    emitRepeat('off')
    expect(getPlayer().getState().queue.repeat).toBe('off')
  })

  it('uses Document Picture-in-Picture in supporting browsers and flips layout', async () => {
    const pipDoc = document.implementation.createHTMLDocument('FXM Player')
    const pagehideListeners: (() => void)[] = []
    const resizeTo = vi.fn()
    const close = vi.fn(() => {
      pipWin.closed = true
      for (const fn of pagehideListeners) fn()
    })
    const pipWin = {
      document: pipDoc,
      closed: false,
      resizeTo,
      close,
      addEventListener: vi.fn((event: string, fn: () => void) => {
        if (event === 'pagehide') pagehideListeners.push(fn)
      }),
    }

    ;(globalThis as MockGlobal).documentPictureInPicture = {
      requestWindow: vi.fn(async () => pipWin as unknown as Window),
    }

    await initFloatingWidget()
    expect(useFloatingWidgetStore.getState()).toMatchObject({
      backend: 'pip',
      supported: true,
      permissionGranted: true,
    })

    await toggleFloatingWidget()
    expect(useFloatingWidgetStore.getState().active).toBe(true)
    const card = pipDoc.querySelector('.card')
    expect(card).not.toBeNull()

    const rotate = pipDoc.querySelector<HTMLButtonElement>('button[aria-label="Switch layout"]')
    expect(rotate).not.toBeNull()
    const before = card?.getAttribute('data-layout')
    rotate?.click()
    const after = card?.getAttribute('data-layout')
    expect(after).not.toBe(before)
    expect(resizeTo).toHaveBeenCalled()

    await toggleFloatingWidget()
    expect(close).toHaveBeenCalled()
    expect(useFloatingWidgetStore.getState().active).toBe(false)
  })
})
