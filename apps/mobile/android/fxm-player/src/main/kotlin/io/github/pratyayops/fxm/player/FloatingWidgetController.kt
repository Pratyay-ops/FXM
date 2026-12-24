package io.github.pratyayops.fxm.player

import android.annotation.SuppressLint
import android.content.ComponentCallbacks
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Native Android floating rider widget attached directly to [PlaybackService] and [Coordinator].
 * Draws over navigation apps (such as Google Maps) with glove-friendly Previous, Play/Pause and
 * Next controls, supports both portrait (horizontal pill) and landscape (vertical side dock)
 * modes with manual switching, persists draggable positions separately per orientation, and
 * collapses into an edge-snapping bubble.
 *
 * Uses zero network access and never steals focus or back presses from the app underneath.
 * Call every method on the main thread.
 */
class FloatingWidgetController(
  private val context: Context,
  private val coordinator: Coordinator,
) {
  private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
  private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()

  private var rootView: FrameLayout? = null
  private var layoutParams: WindowManager.LayoutParams? = null
  private var titleView: TextView? = null
  private var artistView: TextView? = null
  private var playPauseButton: ImageButton? = null
  private var prevButton: ImageButton? = null
  private var nextButton: ImageButton? = null
  private var bubbleDot: View? = null

  private var state: OverlayTrackState = coordinator.overlayState()
  private var layoutMode: WidgetLayoutMode = loadLayoutMode()
  private var collapsed = false
  private var active = false
  private var lastOrientation: ScreenOrientation = currentOrientation()
  private var componentCallbacksRegistered = false

  /** Invoked on every status change (shown, hidden, permission or layout mode change). */
  var onStatusChanged: (FloatingWidgetStatus) -> Unit = {}

  private val configCallbacks =
    object : ComponentCallbacks {
      override fun onConfigurationChanged(newConfig: Configuration) {
        val next = orientationOf(newConfig)
        if (next == lastOrientation && !active) return
        lastOrientation = next
        if (active) rebuildAndPosition()
      }

      @Deprecated("Deprecated in Java")
      override fun onLowMemory() {}
    }

  /** Whether the user has granted Android's "Display over other apps" permission. */
  fun hasPermission(): Boolean = Settings.canDrawOverlays(context)

  /** Current status snapshot for the web app. */
  fun status(): FloatingWidgetStatus =
    FloatingWidgetStatus(
      permissionGranted = hasPermission(),
      active = active,
      layout = layoutMode,
    )

  /** Shows the floating widget if overlay permission is granted. Returns the updated status. */
  fun show(requestedLayout: WidgetLayoutMode? = null): FloatingWidgetStatus {
    if (requestedLayout != null) {
      layoutMode = requestedLayout
      saveLayoutMode(requestedLayout)
    }
    if (!hasPermission()) {
      if (active) removeView()
      return notifyStatus()
    }
    state = coordinator.overlayState()
    lastOrientation = currentOrientation()
    collapsed = false
    ensureCallbacks()
    rebuildAndPosition()
    return notifyStatus()
  }

  /** Hides the floating widget without stopping playback. Returns the updated status. */
  fun hide(): FloatingWidgetStatus {
    removeView()
    return notifyStatus()
  }

  /** Updates the layout mode (`auto`, `horizontal` or `vertical`) and re-renders if visible. */
  fun setLayoutMode(mode: WidgetLayoutMode): FloatingWidgetStatus {
    layoutMode = mode
    saveLayoutMode(mode)
    if (active) {
      collapsed = false
      rebuildAndPosition()
    }
    return notifyStatus()
  }

  /** Updates track title, artists, and button states from [Coordinator]. */
  fun updateState(next: OverlayTrackState) {
    state = next
    if (active) bindState()
  }

  /** Emits the latest status (for example after returning from Android's permission screen). */
  fun emitStatus(): FloatingWidgetStatus {
    if (active && !hasPermission()) removeView()
    return notifyStatus()
  }

  /** Removes the overlay and unregisters callbacks when [PlaybackService] is destroyed. */
  fun destroy() {
    removeView()
    if (componentCallbacksRegistered) {
      runCatching { context.unregisterComponentCallbacks(configCallbacks) }
      componentCallbacksRegistered = false
    }
  }

  private fun ensureCallbacks() {
    if (componentCallbacksRegistered) return
    context.registerComponentCallbacks(configCallbacks)
    componentCallbacksRegistered = true
  }

  private fun notifyStatus(): FloatingWidgetStatus {
    val current = status()
    onStatusChanged(current)
    return current
  }

  private fun currentOrientation(): ScreenOrientation = orientationOf(context.resources.configuration)

  private fun orientationOf(config: Configuration): ScreenOrientation =
    if (config.orientation == Configuration.ORIENTATION_LANDSCAPE) ScreenOrientation.LANDSCAPE
    else ScreenOrientation.PORTRAIT

  private fun resolvedLayout(): ResolvedWidgetLayout =
    FloatingWidgetLayout.resolveLayout(layoutMode, currentOrientation())

  private fun currentBounds(): ScreenBounds {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val metrics = windowManager.currentWindowMetrics
      val insets =
        metrics.windowInsets.getInsetsIgnoringVisibility(
          WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
        )
      ScreenBounds(
        widthPx = metrics.bounds.width(),
        heightPx = metrics.bounds.height(),
        insetLeft = insets.left,
        insetTop = insets.top,
        insetRight = insets.right,
        insetBottom = insets.bottom,
      )
    } else {
      val dm = context.resources.displayMetrics
      ScreenBounds(
        widthPx = dm.widthPixels,
        heightPx = dm.heightPixels,
        insetTop = statusBarHeightFallback(),
      )
    }
  }

  @SuppressLint("InternalInsetResource", "DiscouragedApi")
  private fun statusBarHeightFallback(): Int {
    val id = context.resources.getIdentifier("status_bar_height", "dimen", "android")
    return if (id > 0) context.resources.getDimensionPixelSize(id) else 0
  }

  private fun overlayWindowType(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }

  private fun rebuildAndPosition() {
    val bounds = currentBounds()
    val margin = dp(EDGE_MARGIN_DP)
    val orientation = currentOrientation()
    val layout = resolvedLayout()
    val view = if (collapsed) buildBubbleView() else buildExpandedView(layout)

    val (targetW, targetH) = measureOverlay(view, collapsed, layout)
    val saved = loadNormalizedPosition(orientation, collapsed)
    val position =
      if (saved != null) {
        val restored = FloatingWidgetLayout.fromNormalized(saved, targetW, targetH, bounds, margin)
        if (collapsed) FloatingWidgetLayout.snapToEdge(restored, targetW, targetH, bounds, margin)
        else restored
      } else {
        FloatingWidgetLayout.defaultPosition(layout, targetW, targetH, bounds, margin)
      }

    val params =
      WindowManager.LayoutParams(
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.WRAP_CONTENT,
        overlayWindowType(),
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
          WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
          WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        PixelFormat.TRANSLUCENT,
      ).apply {
        gravity = Gravity.TOP or Gravity.START
        x = position.x
        y = position.y
      }

    removeView()
    rootView = view
    layoutParams = params
    bindState()
    try {
      windowManager.addView(view, params)
      active = true
    } catch (_: RuntimeException) {
      rootView = null
      layoutParams = null
      active = false
    }
  }

  private fun removeView() {
    val existing = rootView ?: return
    runCatching { windowManager.removeView(existing) }
    rootView = null
    layoutParams = null
    titleView = null
    artistView = null
    playPauseButton = null
    prevButton = null
    nextButton = null
    bubbleDot = null
    active = false
  }

  private fun measureOverlay(
    view: View,
    isBubble: Boolean,
    layout: ResolvedWidgetLayout,
  ): Pair<Int, Int> {
    if (isBubble) return dp(BUBBLE_SIZE_DP) to dp(BUBBLE_SIZE_DP)
    view.measure(
      View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
      View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
    )
    val fallbackW = if (layout == ResolvedWidgetLayout.HORIZONTAL) dp(HORIZONTAL_WIDTH_DP) else dp(VERTICAL_WIDTH_DP)
    val fallbackH = if (layout == ResolvedWidgetLayout.HORIZONTAL) dp(122) else dp(276)
    val w = if (view.measuredWidth > 0) view.measuredWidth else fallbackW
    val h = if (view.measuredHeight > 0) view.measuredHeight else fallbackH
    return w to h
  }

  private fun bindState() {
    val title = if (state.hasTrack && state.title.isNotBlank()) state.title else "Not playing"
    val artists =
      if (state.hasTrack && state.artists.isNotBlank()) state.artists
      else if (state.hasTrack) "FXM"
      else "Tap to open FXM"
    titleView?.text = title
    artistView?.text = artists

    playPauseButton?.apply {
      setImageResource(if (state.playing) R.drawable.fxm_ic_pause else R.drawable.fxm_ic_play)
      contentDescription = if (state.playing) "Pause" else "Play"
      alpha = if (state.hasTrack) 1f else 0.65f
    }
    prevButton?.apply {
      isEnabled = state.canSkipBack
      alpha = if (state.canSkipBack) 1f else 0.45f
    }
    nextButton?.apply {
      isEnabled = state.canSkipForward
      alpha = if (state.canSkipForward) 1f else 0.45f
    }
    bubbleDot?.background =
      circleDrawable(if (state.playing) COLOR_ACCENT else COLOR_MUTED, strokeColor = COLOR_CARD_BG, strokeDp = 2)
  }

  private fun buildExpandedView(layout: ResolvedWidgetLayout): FrameLayout {
    val container =
      FrameLayout(context).apply {
        background =
          GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(20).toFloat()
            setColor(COLOR_CARD_BG)
            setStroke(dp(1), COLOR_STROKE)
          }
        elevation = dp(10).toFloat()
      }

    val content =
      if (layout == ResolvedWidgetLayout.HORIZONTAL) buildHorizontalContent()
      else buildVerticalContent()
    container.addView(content)
    attachDragHandler(container, isBubble = false)
    return container
  }

  private fun buildHorizontalContent(): LinearLayout {
    val root =
      LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(14), dp(10), dp(10), dp(12))
        minimumWidth = dp(HORIZONTAL_WIDTH_DP)
      }

    val header =
      LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
      }

    val textCol =
      LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
          marginEnd = dp(6)
        }
        setOnClickListener { openFxmApp() }
      }
    titleView =
      TextView(context).apply {
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        setTypeface(typeface, Typeface.BOLD)
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
      }
    artistView =
      TextView(context).apply {
        setTextColor(COLOR_TEXT_MUTED)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
      }
    textCol.addView(titleView)
    textCol.addView(artistView)
    header.addView(textCol)

    header.addView(utilityButton(R.drawable.fxm_ic_rotate, "Switch layout") { flipLayout() })
    header.addView(utilityButton(R.drawable.fxm_ic_collapse, "Minimize widget") { collapse() })
    header.addView(utilityButton(R.drawable.fxm_ic_close, "Close floating widget") { hide() })
    root.addView(header)

    val controls =
      LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER
        layoutParams =
          LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
          ).apply { topMargin = dp(8) }
      }

    prevButton =
      transportButton(R.drawable.fxm_ic_prev, "Previous", sizeDp = 52, accent = false) {
        coordinator.onSystemPrevious()
      }
    playPauseButton =
      transportButton(R.drawable.fxm_ic_play, "Play", sizeDp = 56, accent = true) {
        togglePlayPause()
      }.apply {
        layoutParams =
          LinearLayout.LayoutParams(dp(56), dp(56)).apply {
            marginStart = dp(18)
            marginEnd = dp(18)
          }
      }
    nextButton =
      transportButton(R.drawable.fxm_ic_next, "Next", sizeDp = 52, accent = false) {
        coordinator.onSystemNext()
      }
    controls.addView(prevButton)
    controls.addView(playPauseButton)
    controls.addView(nextButton)
    root.addView(controls)

    return root
  }

  private fun buildVerticalContent(): LinearLayout {
    val root =
      LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        setPadding(dp(8), dp(8), dp(8), dp(12))
        minimumWidth = dp(VERTICAL_WIDTH_DP)
      }

    val topActions =
      LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER
      }
    topActions.addView(utilityButton(R.drawable.fxm_ic_rotate, "Switch layout", sizeDp = 28) { flipLayout() })
    topActions.addView(utilityButton(R.drawable.fxm_ic_collapse, "Minimize widget", sizeDp = 28) { collapse() })
    topActions.addView(utilityButton(R.drawable.fxm_ic_close, "Close floating widget", sizeDp = 28) { hide() })
    root.addView(topActions)

    val textCol =
      LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        layoutParams = LinearLayout.LayoutParams(dp(VERTICAL_WIDTH_DP - 16), LinearLayout.LayoutParams.WRAP_CONTENT).apply {
          topMargin = dp(6)
          bottomMargin = dp(10)
        }
        setOnClickListener { openFxmApp() }
      }
    titleView =
      TextView(context).apply {
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        setTypeface(typeface, Typeface.BOLD)
        gravity = Gravity.CENTER
        maxLines = 2
        ellipsize = TextUtils.TruncateAt.END
      }
    artistView =
      TextView(context).apply {
        setTextColor(COLOR_TEXT_MUTED)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
        gravity = Gravity.CENTER
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
      }
    textCol.addView(titleView)
    textCol.addView(artistView)
    root.addView(textCol)

    prevButton =
      transportButton(R.drawable.fxm_ic_prev, "Previous", sizeDp = 52, accent = false) {
        coordinator.onSystemPrevious()
      }
    playPauseButton =
      transportButton(R.drawable.fxm_ic_play, "Play", sizeDp = 56, accent = true) {
        togglePlayPause()
      }.apply {
        layoutParams =
          LinearLayout.LayoutParams(dp(56), dp(56)).apply {
            topMargin = dp(10)
            bottomMargin = dp(10)
          }
      }
    nextButton =
      transportButton(R.drawable.fxm_ic_next, "Next", sizeDp = 52, accent = false) {
        coordinator.onSystemNext()
      }
    root.addView(prevButton)
    root.addView(playPauseButton)
    root.addView(nextButton)

    return root
  }

  private fun buildBubbleView(): FrameLayout {
    val size = dp(BUBBLE_SIZE_DP)
    val bubble =
      FrameLayout(context).apply {
        layoutParams = FrameLayout.LayoutParams(size, size)
        background = circleDrawable(COLOR_CARD_BG, strokeColor = COLOR_STROKE, strokeDp = 1)
        elevation = dp(10).toFloat()
        contentDescription = "Expand floating player"
        isClickable = true
      }

    val icon =
      ImageView(context).apply {
        setImageResource(R.drawable.fxm_notification_icon)
        scaleType = ImageView.ScaleType.FIT_CENTER
        layoutParams = FrameLayout.LayoutParams(dp(26), dp(26), Gravity.CENTER)
      }
    bubble.addView(icon)

    val dot =
      View(context).apply {
        layoutParams =
          FrameLayout.LayoutParams(dp(12), dp(12), Gravity.BOTTOM or Gravity.END).apply {
            marginEnd = dp(4)
            bottomMargin = dp(4)
          }
      }
    bubbleDot = dot
    bubble.addView(dot)

    attachDragHandler(bubble, isBubble = true) {
      collapsed = false
      rebuildAndPosition()
    }
    return bubble
  }

  private fun utilityButton(
    iconRes: Int,
    description: String,
    sizeDp: Int = 34,
    onClick: () -> Unit,
  ): ImageButton =
    ImageButton(context).apply {
      setImageResource(iconRes)
      contentDescription = description
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      setPadding(dp(7), dp(7), dp(7), dp(7))
      background = circleDrawable(COLOR_UTILITY_BG)
      layoutParams =
        LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp)).apply {
          marginStart = dp(2)
          marginEnd = dp(2)
        }
      setOnClickListener { onClick() }
    }

  private fun transportButton(
    iconRes: Int,
    description: String,
    sizeDp: Int,
    accent: Boolean,
    onClick: () -> Unit,
  ): ImageButton =
    ImageButton(context).apply {
      setImageResource(iconRes)
      contentDescription = description
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      setPadding(dp(12), dp(12), dp(12), dp(12))
      background = circleDrawable(if (accent) COLOR_ACCENT else COLOR_CONTROL_BG)
      layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp))
      setOnClickListener { onClick() }
    }

  @SuppressLint("ClickableViewAccessibility")
  private fun attachDragHandler(view: View, isBubble: Boolean, onTap: (() -> Unit)? = null) {
    var downRawX = 0f
    var downRawY = 0f
    var startX = 0
    var startY = 0
    var moved = false

    view.setOnTouchListener { target, event ->
      val params = layoutParams ?: return@setOnTouchListener false
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          downRawX = event.rawX
          downRawY = event.rawY
          startX = params.x
          startY = params.y
          moved = false
          true
        }
        MotionEvent.ACTION_MOVE -> {
          if (!moved && !FloatingWidgetLayout.isTap(downRawX, downRawY, event.rawX, event.rawY, touchSlop)) {
            moved = true
          }
          if (moved) {
            val bounds = currentBounds()
            val clamped =
              FloatingWidgetLayout.clampPosition(
                WidgetPosition(
                  x = startX + (event.rawX - downRawX).toInt(),
                  y = startY + (event.rawY - downRawY).toInt(),
                ),
                target.width,
                target.height,
                bounds,
                dp(EDGE_MARGIN_DP),
              )
            params.x = clamped.x
            params.y = clamped.y
            runCatching { windowManager.updateViewLayout(target, params) }
          }
          true
        }
        MotionEvent.ACTION_UP -> {
          val bounds = currentBounds()
          val margin = dp(EDGE_MARGIN_DP)
          if (moved) {
            val finalPos =
              if (isBubble) {
                FloatingWidgetLayout.snapToEdge(
                  WidgetPosition(params.x, params.y),
                  target.width,
                  target.height,
                  bounds,
                  margin,
                )
              } else {
                FloatingWidgetLayout.clampPosition(
                  WidgetPosition(params.x, params.y),
                  target.width,
                  target.height,
                  bounds,
                  margin,
                )
              }
            params.x = finalPos.x
            params.y = finalPos.y
            runCatching { windowManager.updateViewLayout(target, params) }
            val norm =
              FloatingWidgetLayout.toNormalized(finalPos, target.width, target.height, bounds, margin)
            saveNormalizedPosition(currentOrientation(), isBubble, norm)
          } else {
            onTap?.invoke()
          }
          true
        }
        else -> false
      }
    }
  }

  private fun flipLayout() {
    val next = FloatingWidgetLayout.nextLayoutMode(layoutMode, currentOrientation())
    setLayoutMode(next)
  }

  private fun collapse() {
    collapsed = true
    rebuildAndPosition()
  }

  private fun togglePlayPause() {
    if (!state.hasTrack) {
      openFxmApp()
      return
    }
    if (state.playing) coordinator.pause() else coordinator.play()
  }

  private fun openFxmApp() {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    runCatching { context.startActivity(launch) }
  }

  private fun circleDrawable(fillColor: Int, strokeColor: Int = Color.TRANSPARENT, strokeDp: Int = 0): GradientDrawable =
    GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(fillColor)
      if (strokeDp > 0) setStroke(dp(strokeDp), strokeColor)
    }

  private fun dp(value: Int): Int = (value * context.resources.displayMetrics.density).toInt()

  private fun loadLayoutMode(): WidgetLayoutMode =
    WidgetLayoutMode.fromWire(prefs.getString(KEY_LAYOUT, null)) ?: WidgetLayoutMode.AUTO

  private fun saveLayoutMode(mode: WidgetLayoutMode) {
    prefs.edit().putString(KEY_LAYOUT, mode.wire).apply()
  }

  private fun posKey(orientation: ScreenOrientation, isBubble: Boolean): String {
    val kind = if (isBubble) "bubble" else "expanded"
    val ori = if (orientation == ScreenOrientation.LANDSCAPE) "landscape" else "portrait"
    return "pos_${kind}_$ori"
  }

  private fun loadNormalizedPosition(orientation: ScreenOrientation, isBubble: Boolean): NormalizedPosition? {
    val key = posKey(orientation, isBubble)
    if (!prefs.contains("${key}_x") || !prefs.contains("${key}_y")) return null
    return NormalizedPosition(prefs.getFloat("${key}_x", 0.5f), prefs.getFloat("${key}_y", 0.5f))
  }

  private fun saveNormalizedPosition(
    orientation: ScreenOrientation,
    isBubble: Boolean,
    norm: NormalizedPosition,
  ) {
    val key = posKey(orientation, isBubble)
    prefs.edit().putFloat("${key}_x", norm.xFraction).putFloat("${key}_y", norm.yFraction).apply()
  }

  companion object {
    private const val PREFS_NAME = "fxm_floating_widget"
    private const val KEY_LAYOUT = "layout"
    private const val EDGE_MARGIN_DP = 10
    private const val HORIZONTAL_WIDTH_DP = 312
    private const val VERTICAL_WIDTH_DP = 102
    private const val BUBBLE_SIZE_DP = 56

    private val COLOR_CARD_BG = Color.parseColor("#EB12121A")
    private val COLOR_STROKE = Color.parseColor("#38FFFFFF")
    private val COLOR_TEXT_MUTED = Color.parseColor("#B4B8C5")
    private val COLOR_CONTROL_BG = Color.parseColor("#2BFFFFFF")
    private val COLOR_UTILITY_BG = Color.parseColor("#1AFFFFFF")
    private val COLOR_ACCENT = Color.parseColor("#6366F1")
    private val COLOR_MUTED = Color.parseColor("#6B7280")
  }
}
