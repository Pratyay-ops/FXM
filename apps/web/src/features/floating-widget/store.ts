import type { FloatingWidgetLayout } from '@fxm/player'
import { create } from 'zustand'

export type FloatingWidgetBackend = 'android' | 'pip' | 'none'

const LAYOUT_KEY = 'fxm.floatingWidget.layout'

function isLayout(value: unknown): value is FloatingWidgetLayout {
  return value === 'auto' || value === 'horizontal' || value === 'vertical'
}

export function readStoredLayout(): FloatingWidgetLayout {
  try {
    const raw = globalThis.localStorage?.getItem(LAYOUT_KEY)
    return isLayout(raw) ? raw : 'auto'
  } catch {
    return 'auto'
  }
}

export function writeStoredLayout(layout: FloatingWidgetLayout): void {
  try {
    globalThis.localStorage?.setItem(LAYOUT_KEY, layout)
  } catch {
    // Ignore storage failures (private browsing / restricted WebView).
  }
}

export interface FloatingWidgetState {
  readonly backend: FloatingWidgetBackend
  readonly supported: boolean
  readonly permissionGranted: boolean
  readonly active: boolean
  readonly layout: FloatingWidgetLayout
  readonly needsPermissionPrompt: boolean
  readonly error: string | undefined
  setState(patch: Partial<FloatingWidgetState>): void
  reset(): void
}

const INITIAL = {
  backend: 'none' as FloatingWidgetBackend,
  supported: false,
  permissionGranted: false,
  active: false,
  layout: 'auto' as FloatingWidgetLayout,
  needsPermissionPrompt: false,
  error: undefined as string | undefined,
}

export const useFloatingWidgetStore = create<FloatingWidgetState>((set) => ({
  ...INITIAL,
  layout: readStoredLayout(),
  setState: (patch) => set(patch),
  reset: () => set({ ...INITIAL, layout: readStoredLayout() }),
}))
