import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsSection } from '../settings/settings-layout'
import {
  FloatingPermissionDialog,
  FloatingWidgetButton,
  FloatingWidgetShortcut,
} from './floating-widget-button'
import { FloatingWidgetSetting } from './floating-widget-setting'
import { useFloatingWidgetStore } from './store'

vi.mock('./controller', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./controller')>()
  return {
    ...actual,
    toggleFloatingWidget: vi.fn(async () => {}),
    setFloatingWidgetLayout: vi.fn(async (layout: 'auto' | 'horizontal' | 'vertical') => {
      useFloatingWidgetStore.getState().setState({ layout })
    }),
    requestOverlayPermission: vi.fn(async () => {}),
  }
})

import {
  requestOverlayPermission,
  setFloatingWidgetLayout,
  toggleFloatingWidget,
} from './controller'

beforeEach(() => {
  useFloatingWidgetStore.getState().reset()
  vi.clearAllMocks()
})

afterEach(() => {
  useFloatingWidgetStore.getState().reset()
})

describe('floating widget UI', () => {
  it('renders nothing when unsupported', () => {
    const { container } = render(
      <>
        <FloatingWidgetButton />
        <FloatingWidgetShortcut />
        <SettingsSection title="Playback">
          <FloatingWidgetSetting />
        </SettingsSection>
      </>,
    )
    expect(container.querySelector('button')).toBeNull()
  })

  it('renders triggers with active state and calls toggleFloatingWidget', async () => {
    const user = userEvent.setup()
    useFloatingWidgetStore.getState().setState({
      backend: 'pip',
      supported: true,
      permissionGranted: true,
      active: false,
    })

    const { rerender } = render(
      <>
        <FloatingWidgetButton />
        <FloatingWidgetShortcut />
      </>,
    )
    const barButton = screen.getByRole('button', { name: 'Floating widget' })
    const shortcut = screen.getByRole('button', { name: 'Float' })
    expect(barButton).toHaveAttribute('aria-pressed', 'false')
    expect(shortcut).toHaveAttribute('aria-pressed', 'false')

    await user.click(barButton)
    expect(toggleFloatingWidget).toHaveBeenCalledOnce()

    useFloatingWidgetStore.getState().setState({ active: true })
    rerender(
      <>
        <FloatingWidgetButton />
        <FloatingWidgetShortcut />
      </>,
    )
    expect(screen.getByRole('button', { name: 'Close floating widget' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('shows Android overlay permission action and layout control in Settings', async () => {
    const user = userEvent.setup()
    useFloatingWidgetStore.getState().setState({
      backend: 'android',
      supported: true,
      permissionGranted: false,
      active: false,
      layout: 'auto',
    })

    render(
      <SettingsSection title="Playback">
        <FloatingWidgetSetting />
      </SettingsSection>,
    )

    await user.click(screen.getByRole('button', { name: 'Allow display over other apps' }))
    expect(requestOverlayPermission).toHaveBeenCalledOnce()

    const vertical = screen.getByRole('radio', { name: 'Vertical' })
    await user.click(vertical)
    expect(setFloatingWidgetLayout).toHaveBeenCalledWith('vertical')
  })

  it('shows the permission dialog when needsPermissionPrompt is true', async () => {
    const user = userEvent.setup()
    useFloatingWidgetStore.getState().setState({
      backend: 'android',
      supported: true,
      permissionGranted: false,
      needsPermissionPrompt: true,
    })

    render(<FloatingPermissionDialog />)
    expect(screen.getByRole('dialog', { name: 'Allow floating widget' })).toHaveTextContent(
      'Display over other apps',
    )
    await user.click(screen.getByRole('button', { name: 'Open settings' }))
    expect(requestOverlayPermission).toHaveBeenCalledOnce()
  })
})
