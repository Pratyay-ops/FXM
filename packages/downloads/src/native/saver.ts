/**
 * "Save to device" in the Android app: writes converted or original audio copies in chunks to the
 * `FxmDownloads` plugin's staged saver, which publishes them atomically into `Music/FXM` through
 * MediaStore (or the legacy Music folder on Android 9 and older).
 *
 * The types match `@fxm/convert`'s `DeviceSaver` structurally, so `@fxm/downloads` stays free of
 * a dependency on `@fxm/convert`.
 *
 * @module
 */

import type { FxmDownloadsPlugin } from './plugin'
import { encodeBase64, nativeStorageError } from './storage'

/** Bytes per `saveWrite` bridge call: 256 KiB keeps base64 messages small and responsive. */
export const ANDROID_SAVE_CHUNK_BYTES = 256 * 1024

/** What is about to be saved (matches `@fxm/convert`'s `SaveRequest`). */
export interface AndroidSaveRequest {
  readonly fileName: string
  readonly mimeType: string
  readonly description?: string
}

/** Where a file goes once ready (matches `@fxm/convert`'s `SaveTarget`). */
export interface AndroidSaveTarget {
  readonly fileName: string
  write(blob: Blob): Promise<void>
  discard(): Promise<void>
}

/** Saves files on Android (matches `@fxm/convert`'s `DeviceSaver`). */
export interface AndroidDeviceSaver {
  choose(request: AndroidSaveRequest): Promise<AndroidSaveTarget | undefined>
}

/**
 * Creates a `DeviceSaver` backed by the Android app's `FxmDownloads` plugin. Files are staged in
 * chunks and published to `Music/FXM` only after every byte lands; failed or cancelled saves
 * discard the temporary file without leaving partial MediaStore items behind.
 */
export function createAndroidDeviceSaver(
  plugin: Pick<FxmDownloadsPlugin, 'saveBegin' | 'saveWrite' | 'saveEnd'>,
): AndroidDeviceSaver {
  return {
    async choose(request) {
      let started: { id: string; fileName: string }
      try {
        started = await plugin.saveBegin({
          fileName: request.fileName,
          mimeType: request.mimeType,
        })
      } catch (error) {
        throw nativeStorageError(error)
      }
      const { id } = started
      let done = false
      const end = async (keep: boolean) => {
        done = true
        try {
          await plugin.saveEnd({ id, keep })
        } catch (error) {
          throw nativeStorageError(error)
        }
      }
      return {
        fileName: started.fileName,
        async write(blob) {
          if (done) {
            throw new DOMException('The copy was saved or given up', 'InvalidStateError')
          }
          try {
            for (let start = 0; start < blob.size; start += ANDROID_SAVE_CHUNK_BYTES) {
              const bytes = new Uint8Array(
                await blob.slice(start, start + ANDROID_SAVE_CHUNK_BYTES).arrayBuffer(),
              )
              await plugin.saveWrite({
                id,
                offset: start,
                data: encodeBase64(bytes),
              })
            }
          } catch (error) {
            await end(false).catch(() => {})
            throw nativeStorageError(error)
          }
          await end(true)
        },
        async discard() {
          if (done) return
          await end(false).catch(() => {})
        },
      }
    },
  }
}
