import {
  type FloatingWidgetLayout,
  type FxmPlayerListenerHandle,
  type FxmPlayerPlugin,
  findFxmPlayerPlugin,
} from '@fxm/player'
import { getPlayer } from '../now-playing/playback'
import { useFloatingWidgetStore, writeStoredLayout } from './store'

interface PiPGlobal {
  documentPictureInPicture?: {
    requestWindow?: unknown
  }
}

let listenerHandle: FxmPlayerListenerHandle | undefined
let repeatListenerHandle: FxmPlayerListenerHandle | undefined
let initialized = false

function nativePlugin(): FxmPlayerPlugin | undefined {
  const plugin = findFxmPlayerPlugin()
  return typeof plugin?.getFloatingWidgetStatus === 'function' ? plugin : undefined
}

function hasDocumentPiP(): boolean {
  const api = (globalThis as PiPGlobal).documentPictureInPicture
  return typeof api?.requestWindow === 'function'
}

export async function initFloatingWidget(): Promise<void> {
  if (initialized) return
  initialized = true
  const store = useFloatingWidgetStore.getState()
  const plugin = nativePlugin()
  if (plugin?.getFloatingWidgetStatus) {
    store.setState({ backend: 'android', supported: true, error: undefined })
    try {
      const handle = await plugin.addListener('floatingWidget', (status) => {
        useFloatingWidgetStore.getState().setState({
          supported: status.supported,
          permissionGranted: status.permissionGranted,
          active: status.active,
          layout: status.layout,
          needsPermissionPrompt: status.permissionGranted
            ? false
            : useFloatingWidgetStore.getState().needsPermissionPrompt,
        })
        writeStoredLayout(status.layout)
      })
      listenerHandle = handle
      repeatListenerHandle = await plugin.addListener('repeat', ({ mode }) => {
        const player = getPlayer()
        if (player.getState().queue.repeat !== mode) player.setRepeat(mode)
      })
      const status = await plugin.getFloatingWidgetStatus()
      useFloatingWidgetStore.getState().setState({
        supported: status.supported,
        permissionGranted: status.permissionGranted,
        active: status.active,
        layout: status.layout,
      })
      writeStoredLayout(status.layout)
    } catch {
      // Non-fatal: keep backend ready so a later tap can retry.
    }
    return
  }
  if (hasDocumentPiP()) {
    store.setState({ backend: 'pip', supported: true, permissionGranted: true, error: undefined })
    return
  }
  store.setState({ backend: 'none', supported: false, permissionGranted: false, active: false })
}

export function resetFloatingWidgetForTest(): void {
  void listenerHandle?.remove()
  listenerHandle = undefined
  void repeatListenerHandle?.remove()
  repeatListenerHandle = undefined
  initialized = false
  useFloatingWidgetStore.getState().reset()
}

export async function toggleFloatingWidget(): Promise<void> {
  const state = useFloatingWidgetStore.getState()
  if (!state.supported) return
  state.setState({ error: undefined })

  if (state.backend === 'android') {
    const plugin = nativePlugin()
    if (!plugin) return
    try {
      if (state.active && plugin.hideFloatingWidget) {
        const next = await plugin.hideFloatingWidget()
        state.setState({
          active: next.active,
          permissionGranted: next.permissionGranted,
          layout: next.layout,
        })
        return
      }
      if (!state.permissionGranted) {
        state.setState({ needsPermissionPrompt: true })
        return
      }
      if (plugin.showFloatingWidget) {
        const next = await plugin.showFloatingWidget({ layout: state.layout })
        state.setState({
          active: next.active,
          permissionGranted: next.permissionGranted,
          layout: next.layout,
          needsPermissionPrompt: !next.permissionGranted,
        })
      }
    } catch (error) {
      state.setState({
        error: error instanceof Error ? error.message : 'Could not toggle the floating widget.',
      })
    }
    return
  }

  if (state.backend === 'pip') {
    try {
      const pip = await import('./pip-window')
      if (state.active || pip.isPipWindowOpen()) {
        pip.closePipWindow()
        state.setState({ active: false })
        return
      }
      const opened = await pip.openPipWindow({
        layout: state.layout,
        onLayoutFlip: (next) => {
          writeStoredLayout(next)
          useFloatingWidgetStore.getState().setState({ layout: next })
        },
        onClose: () => {
          useFloatingWidgetStore.getState().setState({ active: false })
        },
      })
      state.setState({ active: opened })
    } catch (error) {
      state.setState({
        active: false,
        error: error instanceof Error ? error.message : 'Could not open the floating player.',
      })
    }
  }
}

export async function setFloatingWidgetLayout(layout: FloatingWidgetLayout): Promise<void> {
  const state = useFloatingWidgetStore.getState()
  writeStoredLayout(layout)
  state.setState({ layout, error: undefined })

  if (state.backend === 'android') {
    const plugin = nativePlugin()
    if (!plugin?.setFloatingWidgetLayout) return
    try {
      const next = await plugin.setFloatingWidgetLayout({ layout })
      state.setState({
        active: next.active,
        permissionGranted: next.permissionGranted,
        layout: next.layout,
      })
    } catch (error) {
      state.setState({
        error: error instanceof Error ? error.message : 'Could not change the widget layout.',
      })
    }
    return
  }

  if (state.backend === 'pip' && state.active) {
    const pip = await import('./pip-window')
    pip.updatePipLayout(layout)
  }
}

export async function requestOverlayPermission(): Promise<void> {
  const state = useFloatingWidgetStore.getState()
  if (state.backend !== 'android') return
  const plugin = nativePlugin()
  if (!plugin?.requestFloatingWidgetPermission) return
  state.setState({ needsPermissionPrompt: false, error: undefined })
  try {
    const result = await plugin.requestFloatingWidgetPermission({
      autoShow: true,
      layout: state.layout,
    })
    if (result.permissionGranted && plugin.showFloatingWidget) {
      const next = await plugin.showFloatingWidget({ layout: state.layout })
      state.setState({
        permissionGranted: next.permissionGranted,
        active: next.active,
        layout: next.layout,
      })
    } else if (!result.opened && !result.permissionGranted) {
      state.setState({
        error: 'Open Android Settings → Apps → FXM → Display over other apps to allow it.',
      })
    }
  } catch (error) {
    state.setState({
      error: error instanceof Error ? error.message : 'Could not open Android permission settings.',
    })
  }
}

export function dismissPermissionPrompt(): void {
  useFloatingWidgetStore.getState().setState({ needsPermissionPrompt: false })
}
