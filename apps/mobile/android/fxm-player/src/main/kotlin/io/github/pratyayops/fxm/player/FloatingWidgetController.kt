package io.github.pratyayops.fxm.player

import android.annotation.SuppressLint
import android.app.ActivityOptions
import android.app.PendingIntent
import android.content.ComponentCallbacks
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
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
 * Draws over navigation apps (such as Google Maps) with compact, easy-to-hit Previous, Play/Pause
 * and Next controls, supports both portrait (horizontal pill) and landscape (vertical side dock)
 * modes with manual switching, persists draggable positions separately per orientation, and
 * collapses into an edge-snapping bubble.
 *
 * Uses zero network access and never steals focus or back presses from the app underneath.
 * Call every method on the main thread.
 */
class FloatingWidgetController(
  private val context: Context,
  private val coordinator: Coordinator,
  private val onBeforePlay: () -> Unit = {},
) {
  private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
  private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()

  private var rootView: DragFrameLayout? = null
  private var layoutParams: WindowManager.LayoutParams? = null
  private var titleView: TextView? = null
  private var artistView: TextView? = null
  private var playPauseButton: ImageButton? = null
  private var prevButton: ImageButton? = null
  private var nextButton: ImageButton? = null
  private var repeatButton: ImageButton? = null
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
    // Remove the old overlay BEFORE creating the new view so newly assigned view references stay
    // intact for bindState() and subsequent updateState() calls.
    removeView()

    val bounds = currentBounds()
    val margin = dp(EDGE_MARGIN_DP)
    val orientation = currentOrientation()
    val layout = resolvedLayout()
    val isBubble = collapsed
    val windowWidthPx =
      when {
        isBubble -> dp(BUBBLE_SIZE_DP)
        layout == ResolvedWidgetLayout.HORIZONTAL -> dp(HORIZONTAL_WIDTH_DP)
        else -> dp(VERTICAL_WIDTH_DP)
      }
    val windowHeightPx =
      if (isBubble) dp(BUBBLE_SIZE_DP) else WindowManager.LayoutParams.WRAP_CONTENT

    val view = if (isBubble) buildBubbleView() else buildExpandedView(layout, windowWidthPx)
    bindState()

    val (targetW, targetH) = measureOverlay(view, isBubble, layout, windowWidthPx)
    val saved = loadNormalizedPosition(orientation, isBubble)
    val position =
      if (saved != null) {
        val restored = FloatingWidgetLayout.fromNormalized(saved, targetW, targetH, bounds, margin)
        if (isBubble) FloatingWidgetLayout.snapToEdge(restored, targetW, targetH, bounds, margin)
        else restored
      } else {
        FloatingWidgetLayout.defaultPosition(layout, targetW, targetH, bounds, margin)
      }

    val params =
      WindowManager.LayoutParams(
        windowWidthPx,
        windowHeightPx,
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

    rootView = view
    layoutParams = params
    try {
      windowManager.addView(view, params)
      active = true
    } catch (_: RuntimeException) {
      removeView()
    }
  }

  private fun removeView() {
    val existing = rootView
    if (existing != null) {
      runCatching { windowManager.removeView(existing) }
    }
    rootView = null
    layoutParams = null
    titleView = null
    artistView = null
    playPauseButton = null
    prevButton = null
    nextButton = null
    repeatButton = null
    bubbleDot = null
    active = false
  }

  private fun measureOverlay(
    view: View,
    isBubble: Boolean,
    layout: ResolvedWidgetLayout,
    exactWidthPx: Int,
  ): Pair<Int, Int> {
    if (isBubble) return exactWidthPx to exactWidthPx
    view.measure(
      View.MeasureSpec.makeMeasureSpec(exactWidthPx, View.MeasureSpec.EXACTLY),
      View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
    )
    val fallbackH = if (layout == ResolvedWidgetLayout.HORIZONTAL) dp(88) else dp(196)
    val h = if (view.measuredHeight > 0) view.measuredHeight else fallbackH
    return exactWidthPx to h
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
      alpha = if (state.canSkipBack) 1f else 0.4f
    }
    nextButton?.apply {
      isEnabled = state.canSkipForward
      alpha = if (state.canSkipForward) 1f else 0.4f
    }
    repeatButton?.apply {
      when (state.repeat) {
        Repeat.OFF -> {
          setImageResource(R.drawable.fxm_ic_repeat)
          background = rippleCircle(COLOR_UTILITY_BG)
          contentDescription = "Repeat off"
          alpha = 0.65f
        }
        Repeat.ALL -> {
          setImageResource(R.drawable.fxm_ic_repeat)
          background = rippleCircle(COLOR_REPEAT_ALL_BG, strokeColor = COLOR_ACCENT, strokeDp = 1)
          contentDescription = "Repeat playlist"
          alpha = 1f
        }
        Repeat.ONE -> {
          setImageResource(R.drawable.fxm_ic_repeat_one)
          background = rippleCircle(COLOR_ACCENT)
          contentDescription = "Repeat one song"
          alpha = 1f
        }
      }
    }
    bubbleDot?.background =
      circleDrawable(
        if (state.playing) COLOR_ACCENT else COLOR_MUTED,
        strokeColor = COLOR_CARD_BG,
        strokeDp = 2,
      )
  }

  private fun buildExpandedView(layout: ResolvedWidgetLayout, exactWidthPx: Int): DragFrameLayout {
    val container =
      DragFrameLayout(
        context,
        isBubble = false,
        onTap = { openFxmApp() },
      ).apply {
        layoutParams =
          FrameLayout.LayoutParams(exactWidthPx, FrameLayout.LayoutParams.WRAP_CONTENT)
        background =
          GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(16).toFloat()
            setColor(COLOR_CARD_BG)
            setStroke(dp(1), COLOR_STROKE)
          }
        elevation = dp(8).toFloat()
      }

    val content =
      if (layout == ResolvedWidgetLayout.HORIZONTAL) buildHorizontalContent()
      else buildVerticalContent()
    container.addView(
      content,
      FrameLayout.LayoutParams(exactWidthPx, FrameLayout.LayoutParams.WRAP_CONTENT),
    )
    return container
  }

  private fun buildHorizontalContent(): LinearLayout {
    val root =
      LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(10), dp(6), dp(8), dp(8))
      }

    val header =
      LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
      }

    val textCol =
      LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        background = rippleRounded(cornerDp = 8)
        isClickable = true
        layoutParams =
          LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(4)
          }
        setOnClickListener { openFxmApp() }
      }
    titleView =
      TextView(context).apply {
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        setTypeface(typeface, Typeface.BOLD)
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
      }
    artistView =
      TextView(context).apply {
        setTextColor(COLOR_TEXT_MUTED)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
      }
    textCol.addView(titleView)
    textCol.addView(artistView)
    header.addView(textCol)

    header.addView(
      utilityButton(R.drawable.fxm_ic_rotate, "Switch layout", sizeDp = 26, paddingDp = 5) {
        flipLayout()
      },
    )
    header.addView(
      utilityButton(R.drawable.fxm_ic_collapse, "Minimize widget", sizeDp = 26, paddingDp = 5) {
        collapse()
      },
    )
    header.addView(
      utilityButton(R.drawable.fxm_ic_close, "Close floating widget", sizeDp = 26, paddingDp = 5) {
        hide()
      },
    )
    root.addView(header)

    val controls =
      LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER
        layoutParams =
          LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
          ).apply { topMargin = dp(6) }
      }

    repeatButton =
      utilityButton(R.drawable.fxm_ic_repeat, "Repeat off", sizeDp = 34, paddingDp = 7) {
        coordinator.widgetCycleRepeat()
      }.apply {
        layoutParams = LinearLayout.LayoutParams(dp(34), dp(34)).apply { marginEnd = dp(10) }
      }
    prevButton =
      transportButton(R.drawable.fxm_ic_prev, "Previous", sizeDp = 40, accent = false) {
        coordinator.widgetPrevious()
      }
    playPauseButton =
      transportButton(R.drawable.fxm_ic_play, "Play", sizeDp = 44, accent = true) {
        togglePlayPause()
      }.apply {
        layoutParams =
          LinearLayout.LayoutParams(dp(44), dp(44)).apply {
            marginStart = dp(12)
            marginEnd = dp(12)
          }
      }
    nextButton =
      transportButton(R.drawable.fxm_ic_next, "Next", sizeDp = 40, accent = false) {
        coordinator.widgetNext()
      }
    controls.addView(repeatButton)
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
        setPadding(dp(4), dp(6), dp(4), dp(8))
      }

    val topActions =
      LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER
      }
    topActions.addView(
      utilityButton(R.drawable.fxm_ic_rotate, "Switch layout", sizeDp = 20, paddingDp = 3) {
        flipLayout()
      },
    )
    topActions.addView(
      utilityButton(R.drawable.fxm_ic_collapse, "Minimize widget", sizeDp = 20, paddingDp = 3) {
        collapse()
      },
    )
    topActions.addView(
      utilityButton(R.drawable.fxm_ic_close, "Close floating widget", sizeDp = 20, paddingDp = 3) {
        hide()
      },
    )
    root.addView(topActions)

    titleView =
      TextView(context).apply {
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
        setTypeface(typeface, Typeface.BOLD)
        gravity = Gravity.CENTER
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
        background = rippleRounded(cornerDp = 6)
        isClickable = true
        layoutParams =
          LinearLayout.LayoutParams(
            dp(VERTICAL_WIDTH_DP - 10),
            LinearLayout.LayoutParams.WRAP_CONTENT,
          ).apply {
            topMargin = dp(4)
            bottomMargin = dp(6)
          }
        setOnClickListener { openFxmApp() }
      }
    artistView = null
    root.addView(titleView)

    prevButton =
      transportButton(R.drawable.fxm_ic_prev, "Previous", sizeDp = 38, accent = false) {
        coordinator.widgetPrevious()
      }
    playPauseButton =
      transportButton(R.drawable.fxm_ic_play, "Play", sizeDp = 44, accent = true) {
        togglePlayPause()
      }.apply {
        layoutParams =
          LinearLayout.LayoutParams(dp(44), dp(44)).apply {
            topMargin = dp(6)
            bottomMargin = dp(6)
          }
      }
    nextButton =
      transportButton(R.drawable.fxm_ic_next, "Next", sizeDp = 38, accent = false) {
        coordinator.widgetNext()
      }
    repeatButton =
      utilityButton(R.drawable.fxm_ic_repeat, "Repeat off", sizeDp = 34, paddingDp = 7) {
        coordinator.widgetCycleRepeat()
      }.apply {
        layoutParams = LinearLayout.LayoutParams(dp(34), dp(34)).apply { topMargin = dp(6) }
      }
    root.addView(prevButton)
    root.addView(playPauseButton)
    root.addView(nextButton)
    root.addView(repeatButton)

    return root
  }

  private fun buildBubbleView(): DragFrameLayout {
    val size = dp(BUBBLE_SIZE_DP)
    val bubble =
      DragFrameLayout(
        context,
        isBubble = true,
        onTap = {
          collapsed = false
          rebuildAndPosition()
        },
      ).apply {
        layoutParams = FrameLayout.LayoutParams(size, size)
        background = rippleCircle(COLOR_CARD_BG, strokeColor = COLOR_STROKE, strokeDp = 1)
        elevation = dp(8).toFloat()
        contentDescription = "Expand floating player"
        isClickable = true
      }

    val icon =
      ImageView(context).apply {
        setImageResource(R.drawable.fxm_notification_icon)
        scaleType = ImageView.ScaleType.FIT_CENTER
        layoutParams = FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER)
      }
    bubble.addView(icon)

    val dot =
      View(context).apply {
        layoutParams =
          FrameLayout.LayoutParams(dp(10), dp(10), Gravity.BOTTOM or Gravity.END).apply {
            marginEnd = dp(3)
            bottomMargin = dp(3)
          }
      }
    bubbleDot = dot
    bubble.addView(dot)

    return bubble
  }

  private fun utilityButton(
    iconRes: Int,
    description: String,
    sizeDp: Int,
    paddingDp: Int,
    onClick: () -> Unit,
  ): ImageButton =
    ImageButton(context).apply {
      setImageResource(iconRes)
      contentDescription = description
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      setPadding(dp(paddingDp), dp(paddingDp), dp(paddingDp), dp(paddingDp))
      background = rippleCircle(COLOR_UTILITY_BG)
      isClickable = true
      layoutParams =
        LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp)).apply {
          marginStart = dp(1)
          marginEnd = dp(1)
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
      setPadding(dp(9), dp(9), dp(9), dp(9))
      background = rippleCircle(if (accent) COLOR_ACCENT else COLOR_CONTROL_BG)
      isClickable = true
      layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp))
      setOnClickListener { onClick() }
    }

  /**
   * Container that lets users drag the floating widget starting from ANY surface (including text
   * and buttons) while letting normal taps pass cleanly through to child buttons.
   */
  private inner class DragFrameLayout(
    context: Context,
    private val isBubble: Boolean,
    private val onTap: (() -> Unit)? = null,
  ) : FrameLayout(context) {
    private var downRawX = 0f
    private var downRawY = 0f
    private var startX = 0
    private var startY = 0
    private var dragging = false

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
      val params = this@FloatingWidgetController.layoutParams ?: return super.onInterceptTouchEvent(event)
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          downRawX = event.rawX
          downRawY = event.rawY
          startX = params.x
          startY = params.y
          dragging = false
          return isBubble
        }
        MotionEvent.ACTION_MOVE -> {
          if (!dragging && !FloatingWidgetLayout.isTap(downRawX, downRawY, event.rawX, event.rawY, touchSlop)) {
            dragging = true
            return true
          }
          return dragging
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          val wasDragging = dragging
          dragging = false
          return isBubble || wasDragging
        }
      }
      return false
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
      val params = this@FloatingWidgetController.layoutParams ?: return false
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          downRawX = event.rawX
          downRawY = event.rawY
          startX = params.x
          startY = params.y
          dragging = false
          return true
        }
        MotionEvent.ACTION_MOVE -> {
          if (!dragging && !FloatingWidgetLayout.isTap(downRawX, downRawY, event.rawX, event.rawY, touchSlop)) {
            dragging = true
          }
          if (dragging) {
            val bounds = currentBounds()
            val clamped =
              FloatingWidgetLayout.clampPosition(
                WidgetPosition(
                  x = startX + (event.rawX - downRawX).toInt(),
                  y = startY + (event.rawY - downRawY).toInt(),
                ),
                width,
                height,
                bounds,
                dp(EDGE_MARGIN_DP),
              )
            params.x = clamped.x
            params.y = clamped.y
            runCatching { windowManager.updateViewLayout(this, params) }
          }
          return true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          val bounds = currentBounds()
          val margin = dp(EDGE_MARGIN_DP)
          if (dragging) {
            val finalPos =
              if (isBubble) {
                FloatingWidgetLayout.snapToEdge(
                  WidgetPosition(params.x, params.y),
                  width,
                  height,
                  bounds,
                  margin,
                )
              } else {
                FloatingWidgetLayout.clampPosition(
                  WidgetPosition(params.x, params.y),
                  width,
                  height,
                  bounds,
                  margin,
                )
              }
            params.x = finalPos.x
            params.y = finalPos.y
            runCatching { windowManager.updateViewLayout(this, params) }
            val norm = FloatingWidgetLayout.toNormalized(finalPos, width, height, bounds, margin)
            saveNormalizedPosition(currentOrientation(), isBubble, norm)
          } else if (event.actionMasked == MotionEvent.ACTION_UP) {
            onTap?.invoke()
          }
          dragging = false
          return true
        }
      }
      return super.onTouchEvent(event)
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
    if (state.playing) {
      coordinator.pause()
    } else {
      onBeforePlay()
      coordinator.widgetPlay()
    }
  }

  private fun openFxmApp() {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    launch.addFlags(
      Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_SINGLE_TOP or
        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT,
    )
    val sent =
      runCatching {
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val pi =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val options =
              ActivityOptions.makeBasic().apply {
                if (Build.VERSION.SDK_INT >= 36) {
                  setPendingIntentBackgroundActivityStartMode(
                    ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOW_ALWAYS,
                  )
                } else {
                  @Suppress("DEPRECATION")
                  setPendingIntentBackgroundActivityStartMode(
                    ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED,
                  )
                }
              }
            PendingIntent.getActivity(context, OPEN_APP_REQUEST_CODE, launch, flags, options.toBundle())
          } else {
            PendingIntent.getActivity(context, OPEN_APP_REQUEST_CODE, launch, flags)
          }
        pi.send()
        true
      }.getOrDefault(false)
    if (!sent) {
      runCatching { context.startActivity(launch) }
    }
  }

  private fun circleDrawable(
    fillColor: Int,
    strokeColor: Int = Color.TRANSPARENT,
    strokeDp: Int = 0,
  ): GradientDrawable =
    GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(fillColor)
      if (strokeDp > 0) setStroke(dp(strokeDp), strokeColor)
    }

  private fun rippleCircle(
    fillColor: Int,
    strokeColor: Int = Color.TRANSPARENT,
    strokeDp: Int = 0,
  ): RippleDrawable =
    RippleDrawable(
      ColorStateList.valueOf(COLOR_RIPPLE),
      circleDrawable(fillColor, strokeColor, strokeDp),
      circleDrawable(Color.WHITE),
    )

  private fun rippleRounded(cornerDp: Int): RippleDrawable {
    val mask =
      GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(cornerDp).toFloat()
        setColor(Color.WHITE)
      }
    return RippleDrawable(ColorStateList.valueOf(COLOR_RIPPLE), null, mask)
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

  private fun loadNormalizedPosition(
    orientation: ScreenOrientation,
    isBubble: Boolean,
  ): NormalizedPosition? {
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
    private const val OPEN_APP_REQUEST_CODE = 1001
    private const val EDGE_MARGIN_DP = 10
    private const val HORIZONTAL_WIDTH_DP = 248
    private const val VERTICAL_WIDTH_DP = 76
    private const val BUBBLE_SIZE_DP = 48

    private val COLOR_CARD_BG = Color.parseColor("#EB12121A")
    private val COLOR_STROKE = Color.parseColor("#38FFFFFF")
    private val COLOR_TEXT_MUTED = Color.parseColor("#B4B8C5")
    private val COLOR_CONTROL_BG = Color.parseColor("#2BFFFFFF")
    private val COLOR_UTILITY_BG = Color.parseColor("#1AFFFFFF")
    private val COLOR_REPEAT_ALL_BG = Color.parseColor("#556366F1")
    private val COLOR_RIPPLE = Color.parseColor("#44FFFFFF")
    private val COLOR_ACCENT = Color.parseColor("#6366F1")
    private val COLOR_MUTED = Color.parseColor("#6B7280")
  }
}
