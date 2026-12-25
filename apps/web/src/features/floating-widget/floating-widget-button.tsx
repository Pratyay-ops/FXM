import { PictureInPicture2 } from 'lucide-react'
import { buttonClasses } from '../../components/ui/button'
import { IconButton } from '../../components/ui/icon-button'
import { Dialog } from '../now-playing/dialog'
import {
  dismissPermissionPrompt,
  requestOverlayPermission,
  toggleFloatingWidget,
} from './controller'
import { useFloatingWidgetStore } from './store'

/**
 * Dialog shown on Android when a user triggers the floating widget before granting
 * "Display over other apps" permission.
 */
export function FloatingPermissionDialog() {
  const open = useFloatingWidgetStore((state) => state.needsPermissionPrompt)

  return (
    <Dialog
      open={open}
      onClose={dismissPermissionPrompt}
      title="Allow floating widget"
      description="To keep song controls floating over maps and other apps while you ride, Android asks for the “Display over other apps” permission. FXM uses it only when you turn on the floating widget."
      footer={
        <>
          <button
            type="button"
            className={buttonClasses({ variant: 'ghost' })}
            onClick={dismissPermissionPrompt}
          >
            Not now
          </button>
          <button
            type="button"
            className={buttonClasses({ variant: 'primary' })}
            onClick={() => void requestOverlayPermission()}
          >
            Open settings
          </button>
        </>
      }
    >
      <p className="text-sm text-text-muted">
        You can turn this off at any time in Android Settings → Apps → FXM.
      </p>
    </Dialog>
  )
}

/** Compact trigger button in the bottom PlayerBar (renders nothing when unsupported). */
export function FloatingWidgetButton() {
  const supported = useFloatingWidgetStore((state) => state.supported)
  const active = useFloatingWidgetStore((state) => state.active)
  if (!supported) return null
  return (
    <IconButton
      label={active ? 'Close floating widget' : 'Floating widget'}
      icon={<PictureInPicture2 />}
      size="sm"
      pressed={active}
      dot
      onClick={() => void toggleFloatingWidget()}
    />
  )
}

/** Shortcut button in Now playing (renders nothing when unsupported). */
export function FloatingWidgetShortcut() {
  const supported = useFloatingWidgetStore((state) => state.supported)
  const active = useFloatingWidgetStore((state) => state.active)
  if (!supported) return null
  return (
    <button
      type="button"
      aria-label="Float"
      aria-pressed={active}
      className={buttonClasses({
        variant: 'ghost',
        className: 'relative min-w-touch gap-1.5! px-2! text-xs! max-[359px]:px-0! [&_svg]:size-4!',
      })}
      onClick={() => void toggleFloatingWidget()}
    >
      <PictureInPicture2 aria-hidden="true" />
      <span className="max-[359px]:sr-only">Float</span>
      {active && (
        <span
          aria-hidden="true"
          className="absolute top-2 right-2 size-1.5 rounded-full bg-accent"
        />
      )}
    </button>
  )
}
