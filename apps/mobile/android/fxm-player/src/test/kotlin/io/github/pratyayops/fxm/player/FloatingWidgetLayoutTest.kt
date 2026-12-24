package io.github.pratyayops.fxm.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FloatingWidgetLayoutTest {
  private val portrait = ScreenBounds(widthPx = 1080, heightPx = 2400, insetTop = 100, insetBottom = 120)
  private val landscape =
    ScreenBounds(widthPx = 2400, heightPx = 1080, insetLeft = 100, insetTop = 72, insetRight = 120)

  @Test
  fun `parses valid wire layout modes and rejects unknown ones`() {
    assertEquals(WidgetLayoutMode.AUTO, WidgetLayoutMode.fromWire("auto"))
    assertEquals(WidgetLayoutMode.HORIZONTAL, WidgetLayoutMode.fromWire("horizontal"))
    assertEquals(WidgetLayoutMode.VERTICAL, WidgetLayoutMode.fromWire("vertical"))
    assertNull(WidgetLayoutMode.fromWire("diagonal"))
    assertNull(WidgetLayoutMode.fromWire(null))
  }

  @Test
  fun `auto mode uses horizontal in portrait and vertical in landscape`() {
    assertEquals(
      ResolvedWidgetLayout.HORIZONTAL,
      FloatingWidgetLayout.resolveLayout(WidgetLayoutMode.AUTO, ScreenOrientation.PORTRAIT),
    )
    assertEquals(
      ResolvedWidgetLayout.VERTICAL,
      FloatingWidgetLayout.resolveLayout(WidgetLayoutMode.AUTO, ScreenOrientation.LANDSCAPE),
    )
    assertEquals(
      ResolvedWidgetLayout.HORIZONTAL,
      FloatingWidgetLayout.resolveLayout(WidgetLayoutMode.HORIZONTAL, ScreenOrientation.LANDSCAPE),
    )
    assertEquals(
      ResolvedWidgetLayout.VERTICAL,
      FloatingWidgetLayout.resolveLayout(WidgetLayoutMode.VERTICAL, ScreenOrientation.PORTRAIT),
    )
  }

  @Test
  fun `nextLayoutMode always flips to the opposite visual layout`() {
    assertEquals(
      WidgetLayoutMode.VERTICAL,
      FloatingWidgetLayout.nextLayoutMode(WidgetLayoutMode.AUTO, ScreenOrientation.PORTRAIT),
    )
    assertEquals(
      WidgetLayoutMode.HORIZONTAL,
      FloatingWidgetLayout.nextLayoutMode(WidgetLayoutMode.AUTO, ScreenOrientation.LANDSCAPE),
    )
    assertEquals(
      WidgetLayoutMode.HORIZONTAL,
      FloatingWidgetLayout.nextLayoutMode(WidgetLayoutMode.VERTICAL, ScreenOrientation.LANDSCAPE),
    )
    assertEquals(
      WidgetLayoutMode.VERTICAL,
      FloatingWidgetLayout.nextLayoutMode(WidgetLayoutMode.HORIZONTAL, ScreenOrientation.PORTRAIT),
    )
  }

  @Test
  fun `defaultPosition docks horizontal at bottom and vertical on right safe edge`() {
    val hPos =
      FloatingWidgetLayout.defaultPosition(ResolvedWidgetLayout.HORIZONTAL, 600, 240, portrait, 20)
    assertEquals(240, hPos.x) // (20 + (1080 - 20 - 600)) / 2
    assertEquals(2020, hPos.y) // 2400 - 120 - 20 - 240

    val vPos =
      FloatingWidgetLayout.defaultPosition(ResolvedWidgetLayout.VERTICAL, 220, 520, landscape, 20)
    assertEquals(2040, vPos.x) // 2400 - 120 - 20 - 220
    assertEquals(316, vPos.y) // (92 + (1080 - 20 - 520)) / 2
  }

  @Test
  fun `clampPosition respects display cutouts and margins`() {
    val tooFar = FloatingWidgetLayout.clampPosition(WidgetPosition(-50, -50), 200, 200, landscape, 20)
    assertEquals(WidgetPosition(120, 92), tooFar)

    val pastEnd =
      FloatingWidgetLayout.clampPosition(WidgetPosition(3000, 2000), 200, 200, landscape, 20)
    assertEquals(WidgetPosition(2060, 860), pastEnd)
  }

  @Test
  fun `snapToEdge snaps collapsed bubble to the closer horizontal safe edge`() {
    val left = FloatingWidgetLayout.snapToEdge(WidgetPosition(180, 400), 120, 120, portrait, 20)
    assertEquals(20, left.x)
    assertEquals(400, left.y)

    val right = FloatingWidgetLayout.snapToEdge(WidgetPosition(800, 400), 120, 120, portrait, 20)
    assertEquals(940, right.x) // 1080 - 20 - 120
    assertEquals(400, right.y)
  }

  @Test
  fun `normalized coordinates round-trip cleanly across orientation changes`() {
    val initial = WidgetPosition(20, 1000)
    val norm = FloatingWidgetLayout.toNormalized(initial, 120, 120, portrait, 20)
    val restored = FloatingWidgetLayout.fromNormalized(norm, 120, 120, landscape, 20)
    assertEquals(120, restored.x) // left safe edge after landscape insetLeft=100 + margin=20
    assertTrue(restored.y in 92..940)
  }

  @Test
  fun `isTap distinguishes quick taps from drags`() {
    assertTrue(FloatingWidgetLayout.isTap(100f, 100f, 106f, 108f, 12f))
    assertFalse(FloatingWidgetLayout.isTap(100f, 100f, 120f, 100f, 12f))
  }
}
