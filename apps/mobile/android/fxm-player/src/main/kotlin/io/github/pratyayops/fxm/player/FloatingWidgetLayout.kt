package io.github.pratyayops.fxm.player

import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * How the floating rider widget lays itself out:
 * - [AUTO]: horizontal pill in portrait, vertical side dock in landscape (keeps the center map open).
 * - [HORIZONTAL]: always a horizontal bar.
 * - [VERTICAL]: always a vertical dock.
 */
enum class WidgetLayoutMode(val wire: String) {
  AUTO("auto"),
  HORIZONTAL("horizontal"),
  VERTICAL("vertical");

  companion object {
    fun fromWire(value: String?): WidgetLayoutMode? = entries.firstOrNull { it.wire == value }
  }
}

/** The concrete layout shown on screen after resolving [WidgetLayoutMode.AUTO]. */
enum class ResolvedWidgetLayout {
  HORIZONTAL,
  VERTICAL,
}

/** The device's current screen orientation. */
enum class ScreenOrientation {
  PORTRAIT,
  LANDSCAPE,
}

/** Screen dimensions and safe insets (status/nav bars and display cutouts) in pixels. */
data class ScreenBounds(
  val widthPx: Int,
  val heightPx: Int,
  val insetLeft: Int = 0,
  val insetTop: Int = 0,
  val insetRight: Int = 0,
  val insetBottom: Int = 0,
)

/** Top-left pixel position inside the overlay window coordinate space. */
data class WidgetPosition(val x: Int, val y: Int)

/** Resolution-independent position stored per orientation (`0f..1f` within the clamped range). */
data class NormalizedPosition(val xFraction: Float, val yFraction: Float)

/** Track and control snapshot displayed by the floating rider widget. */
data class OverlayTrackState(
  val title: String = "",
  val artists: String = "",
  val playing: Boolean = false,
  val hasTrack: Boolean = false,
  val canSkipBack: Boolean = false,
  val canSkipForward: Boolean = false,
  val repeat: Repeat = Repeat.OFF,
)

/** Status emitted to the web app whenever the overlay changes. */
data class FloatingWidgetStatus(
  val permissionGranted: Boolean,
  val active: Boolean,
  val layout: WidgetLayoutMode,
)

/** Pure-Kotlin geometry and layout logic for the floating rider widget (JVM-testable). */
object FloatingWidgetLayout {
  /** Resolves [mode] for the given [screen] orientation. */
  fun resolveLayout(mode: WidgetLayoutMode, screen: ScreenOrientation): ResolvedWidgetLayout =
    when (mode) {
      WidgetLayoutMode.HORIZONTAL -> ResolvedWidgetLayout.HORIZONTAL
      WidgetLayoutMode.VERTICAL -> ResolvedWidgetLayout.VERTICAL
      WidgetLayoutMode.AUTO ->
        if (screen == ScreenOrientation.LANDSCAPE) ResolvedWidgetLayout.VERTICAL
        else ResolvedWidgetLayout.HORIZONTAL
    }

  /** Flips directly to the opposite visual layout so tapping rotate gives instant feedback. */
  fun nextLayoutMode(current: WidgetLayoutMode, screen: ScreenOrientation): WidgetLayoutMode =
    when (resolveLayout(current, screen)) {
      ResolvedWidgetLayout.HORIZONTAL -> WidgetLayoutMode.VERTICAL
      ResolvedWidgetLayout.VERTICAL -> WidgetLayoutMode.HORIZONTAL
    }

  /** Computes the allowed min/max `(x, y)` inside [bounds] minus [marginPx] on every side. */
  private fun range(
    width: Int,
    height: Int,
    bounds: ScreenBounds,
    marginPx: Int,
  ): IntArray {
    val margin = max(0, marginPx)
    val safeW = max(0, width)
    val safeH = max(0, height)
    val minX = max(0, bounds.insetLeft) + margin
    val minY = max(0, bounds.insetTop) + margin
    val maxX = max(minX, bounds.widthPx - max(0, bounds.insetRight) - margin - safeW)
    val maxY = max(minY, bounds.heightPx - max(0, bounds.insetBottom) - margin - safeH)
    return intArrayOf(minX, maxX, minY, maxY)
  }

  /** Clamps [pos] so the widget never leaves the safe screen area. */
  fun clampPosition(
    pos: WidgetPosition,
    width: Int,
    height: Int,
    bounds: ScreenBounds,
    marginPx: Int,
  ): WidgetPosition {
    val (minX, maxX, minY, maxY) = range(width, height, bounds, marginPx)
    return WidgetPosition(
      x = min(max(pos.x, minX), maxX),
      y = min(max(pos.y, minY), maxY),
    )
  }

  /**
   * Default rider-friendly resting position:
   * - Horizontal: centered near the bottom above navigation bars, leaving top turn directions clear.
   * - Vertical: docked to the right safe edge, vertically centered.
   */
  fun defaultPosition(
    layout: ResolvedWidgetLayout,
    width: Int,
    height: Int,
    bounds: ScreenBounds,
    marginPx: Int,
  ): WidgetPosition {
    val (minX, maxX, minY, maxY) = range(width, height, bounds, marginPx)
    return when (layout) {
      ResolvedWidgetLayout.HORIZONTAL ->
        WidgetPosition(x = (minX + maxX) / 2, y = maxY)
      ResolvedWidgetLayout.VERTICAL ->
        WidgetPosition(x = maxX, y = (minY + maxY) / 2)
    }
  }

  /** Snaps a collapsed bubble to the closer left or right safe edge while clamping Y. */
  fun snapToEdge(
    pos: WidgetPosition,
    width: Int,
    height: Int,
    bounds: ScreenBounds,
    marginPx: Int,
  ): WidgetPosition {
    val (minX, maxX, minY, maxY) = range(width, height, bounds, marginPx)
    val midpoint = (minX + maxX) / 2.0
    val clampedX = min(max(pos.x, minX), maxX)
    val snappedX = if (clampedX <= midpoint) minX else maxX
    val clampedY = min(max(pos.y, minY), maxY)
    return WidgetPosition(x = snappedX, y = clampedY)
  }

  /** Converts a pixel position into a normalized `0f..1f` coordinate for persistence. */
  fun toNormalized(
    pos: WidgetPosition,
    width: Int,
    height: Int,
    bounds: ScreenBounds,
    marginPx: Int,
  ): NormalizedPosition {
    val (minX, maxX, minY, maxY) = range(width, height, bounds, marginPx)
    val spanX = maxX - minX
    val spanY = maxY - minY
    val fx = if (spanX > 0) ((pos.x - minX).toFloat() / spanX.toFloat()).coerceIn(0f, 1f) else 0.5f
    val fy = if (spanY > 0) ((pos.y - minY).toFloat() / spanY.toFloat()).coerceIn(0f, 1f) else 0.5f
    return NormalizedPosition(fx, fy)
  }

  /** Restores a pixel position from a normalized `0f..1f` coordinate inside [bounds]. */
  fun fromNormalized(
    norm: NormalizedPosition,
    width: Int,
    height: Int,
    bounds: ScreenBounds,
    marginPx: Int,
  ): WidgetPosition {
    val (minX, maxX, minY, maxY) = range(width, height, bounds, marginPx)
    val fx = norm.xFraction.coerceIn(0f, 1f)
    val fy = norm.yFraction.coerceIn(0f, 1f)
    return WidgetPosition(
      x = minX + ((maxX - minX) * fx).roundToInt(),
      y = minY + ((maxY - minY) * fy).roundToInt(),
    )
  }

  /** Returns true when touch movement stayed within [slopPx], distinguishing a tap from a drag. */
  fun isTap(downX: Float, downY: Float, upX: Float, upY: Float, slopPx: Float): Boolean =
    hypot((upX - downX).toDouble(), (upY - downY).toDouble()) <= max(0f, slopPx).toDouble()
}
