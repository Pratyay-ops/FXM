/**
 * The Android app's device saver registration: registers {@link createAndroidDeviceSaver} with
 * `setDeviceSaver` when the `FxmDownloads` plugin is present on the Capacitor bridge, so Download
 * and "Save to device…" save files into `Music/FXM` instead of reporting that file saving is
 * unavailable.
 *
 * @module
 */

import {
  createAndroidDeviceSaver,
  type FxmDownloadsPlugin,
  findFxmDownloadsPlugin,
} from '@fxm/downloads'
import { setDeviceSaver } from '../../features/downloads/save/device'

/** Options for {@link setUpAndroidDeviceSaver}. Tests pass a fake plugin. */
export interface AndroidDeviceSaverSetupOptions {
  /** The plugin to use. Default: `findFxmDownloadsPlugin()`; `null` skips registration. */
  readonly plugin?: FxmDownloadsPlugin | null | undefined
}

/**
 * In the Android app: registers the `FxmDownloads`-backed `DeviceSaver` with `setDeviceSaver`,
 * so `fileSavingAvailable()` returns `true` and Download saves copies into `Music/FXM`.
 * Elsewhere it does nothing and returns `false`.
 */
export function setUpAndroidDeviceSaver(options: AndroidDeviceSaverSetupOptions = {}): boolean {
  const plugin =
    options.plugin === undefined ? findFxmDownloadsPlugin() : (options.plugin ?? undefined)
  if (plugin === undefined) return false
  setDeviceSaver(createAndroidDeviceSaver(plugin))
  return true
}
