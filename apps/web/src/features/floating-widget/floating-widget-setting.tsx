import type { FloatingWidgetLayout } from '@fxm/player'
import { useId } from 'react'
import { buttonClasses } from '../../components/ui/button'
import { SegmentedControl, type SegmentedOption } from '../../components/ui/segmented-control'
import { SettingRow } from '../settings/settings-layout'
import {
  requestOverlayPermission,
  setFloatingWidgetLayout,
  toggleFloatingWidget,
} from './controller'
import { FloatingPermissionDialog } from './floating-widget-button'
import { useFloatingWidgetStore } from './store'

const LAYOUT_OPTIONS: readonly SegmentedOption<FloatingWidgetLayout>[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'horizontal', label: 'Horizontal' },
  { value: 'vertical', label: 'Vertical' },
]

/**
 * Settings rows for the floating rider widget (rendered inside Settings → Playback when supported).
 */
export function FloatingWidgetSetting() {
  const supported = useFloatingWidgetStore((state) => state.supported)
  const backend = useFloatingWidgetStore((state) => state.backend)
  const permissionGranted = useFloatingWidgetStore((state) => state.permissionGranted)
  const active = useFloatingWidgetStore((state) => state.active)
  const layout = useFloatingWidgetStore((state) => state.layout)
  const error = useFloatingWidgetStore((state) => state.error)

  const toggleLabelId = useId()
  const toggleHelpId = useId()
  const layoutLabelId = useId()
  const layoutHelpId = useId()

  if (!supported) return null

  const needsAndroidPermission = backend === 'android' && !permissionGranted

  return (
    <>
      <SettingRow
        label="Floating widget"
        labelId={toggleLabelId}
        help={
          <div id={toggleHelpId} className="space-y-1 text-sm text-text-muted">
            <p>
              Keep big Play/Pause, Next and Previous controls floating over maps and other apps
              while you ride.
            </p>
            {error && (
              <p role="alert" className="font-semibold text-danger">
                {error}
              </p>
            )}
          </div>
        }
      >
        <div className="flex flex-wrap gap-2">
          {needsAndroidPermission ? (
            <button
              type="button"
              className={buttonClasses({ variant: 'primary' })}
              onClick={() => void requestOverlayPermission()}
            >
              Allow display over other apps
            </button>
          ) : (
            <button
              type="button"
              className={buttonClasses({ variant: active ? 'secondary' : 'primary' })}
              aria-pressed={active}
              aria-describedby={toggleHelpId}
              onClick={() => void toggleFloatingWidget()}
            >
              {active ? 'Hide floating widget' : 'Show floating widget'}
            </button>
          )}
        </div>
      </SettingRow>

      <SettingRow
        label="Floating widget layout"
        labelId={layoutLabelId}
        help={
          <p id={layoutHelpId} className="text-sm text-text-muted">
            Auto uses a horizontal bar in portrait and a vertical side dock in landscape so the map
            stays open.
          </p>
        }
      >
        <SegmentedControl
          label="Floating widget layout"
          labelledBy={layoutLabelId}
          describedBy={layoutHelpId}
          value={layout}
          options={LAYOUT_OPTIONS}
          onChange={(next) => void setFloatingWidgetLayout(next)}
          className="w-full md:w-auto"
        />
      </SettingRow>
      <FloatingPermissionDialog />
    </>
  )
}
