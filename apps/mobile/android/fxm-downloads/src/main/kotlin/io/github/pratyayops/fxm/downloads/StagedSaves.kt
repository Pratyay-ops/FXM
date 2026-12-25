package io.github.pratyayops.fxm.downloads

import java.io.File
import java.io.IOException
import java.io.RandomAccessFile

/** Metadata returned when a staged save session begins. */
data class StartedSave(val id: String, val fileName: String)

/**
 * Stages chunked "Save to device" writes in a private temporary folder before publishing them to
 * Music/FXM through [MusicFolder]. Failed, cancelled, or abandoned saves never leave partial
 * MediaStore items behind.
 *
 * All methods run on [FxmDownloadsPlugin]'s single worker thread.
 */
class StagedSaves(private val directory: File) {
  private class Session(
    val id: String,
    val owner: Any,
    val spec: SaveFileSpec,
    val tempFile: File,
    val raf: RandomAccessFile,
  )

  private val sessions = linkedMapOf<String, Session>()
  private var nextId = 0L

  /**
   * Starts a new staged save session for [fileName] / [mimeType], owned by [owner].
   *
   * @throws DownloadFileException `BAD_REQUEST` for unsupported formats, `NO_SPACE`/`IO` on disk failures.
   */
  fun begin(fileName: String, mimeType: String, owner: Any): StartedSave {
    val spec =
      ExportFormats.forFile(fileName, mimeType)
        ?: throw DownloadFileException(DownloadFiles.BAD_REQUEST, "This file format can't be saved to Music")
    try {
      if (!directory.isDirectory && !directory.mkdirs() && !directory.isDirectory) {
        throw IOException("Couldn't create staging directory")
      }
      val id = "s${++nextId}"
      val tempFile = File.createTempFile("save-", ".tmp", directory)
      val raf =
        try {
          RandomAccessFile(tempFile, "rw")
        } catch (e: IOException) {
          tempFile.delete()
          throw e
        }
      sessions[id] = Session(id, owner, spec, tempFile, raf)
      return StartedSave(id, spec.displayName)
    } catch (e: IOException) {
      throw DownloadFiles.failure("Couldn't start saving the file", e)
    }
  }

  /**
   * Writes [bytes] at [offset] in the staged save [id]. Returns the resulting file length.
   */
  fun write(id: String, offset: Long, bytes: ByteArray): Long {
    val session = sessions[id] ?: throw DownloadFileException(DownloadFiles.NOT_FOUND, "No save session $id")
    if (offset < 0) throw DownloadFileException(DownloadFiles.BAD_REQUEST, "offset must be non-negative")
    try {
      session.raf.seek(offset)
      session.raf.write(bytes)
      return session.raf.length()
    } catch (e: IOException) {
      throw DownloadFiles.failure("Couldn't write the file", e)
    }
  }

  /**
   * Finishes session [id]. When [keep] is true, publishes the staged bytes into [folder]
   * (deduplicating an identical existing file with the same name and size). Always closes and
   * deletes the temporary file.
   */
  fun end(id: String, keep: Boolean, folder: MusicFolder): Exported? {
    val session = sessions.remove(id) ?: return null
    var pending: MusicFolder.Pending? = null
    try {
      if (!keep) {
        closeQuietly(session)
        return null
      }
      try {
        session.raf.fd.sync()
      } catch (_: IOException) {
        // Best-effort sync before closing and copying.
      }
      closeQuietly(session)
      val size = session.tempFile.length()
      folder.find(session.spec.displayName, size)?.let { return it }
      val created =
        folder.create(
          session.spec.displayName,
          session.spec.format,
          SongInfo(session.spec.displayName, emptyList(), null),
        )
      pending = created
      folder.write(created) { output ->
        session.tempFile.inputStream().use { input -> input.copyTo(output, BUFFER_BYTES) }
      }
      return folder.publish(created)
    } catch (e: IOException) {
      pending?.let(folder::discard)
      throw DownloadFiles.failure("Couldn't save the song to Music", e)
    } catch (e: RuntimeException) {
      pending?.let(folder::discard)
      throw DownloadFileException(DownloadFiles.IO, "Couldn't save the song to Music", e)
    } finally {
      closeQuietly(session)
      runCatching { session.tempFile.delete() }
    }
  }

  /** Closes and deletes every open session owned by [owner]. Never throws. */
  fun closeOwnedBy(owner: Any) {
    val owned = sessions.values.filter { it.owner === owner }
    for (session in owned) {
      sessions.remove(session.id)
      closeQuietly(session)
      runCatching { session.tempFile.delete() }
    }
  }

  private fun closeQuietly(session: Session) {
    runCatching { session.raf.close() }
  }

  private companion object {
    const val BUFFER_BYTES = 256 * 1024
  }
}
