package fund.fastforward.lighthouse.child

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Protective overlay (Part 2 of scoped blocking). When the block rule fires
 * (severity meets the parent's threshold — LighthouseClassifier.shouldBlock), draw a
 * calm, kid-appropriate cover over the offending content with a clear way out.
 *
 * Safety:
 *  - GATED on SYSTEM_ALERT_WINDOW (canDrawOverlays) — no-op without it, never a
 *    silent half-state.
 *  - NON-FOCUSABLE window, so the system BACK/HOME keys always work → the child is
 *    never trapped; the "Go back" button is the obvious exit.
 *  - Single instance (re-show while up = no-op); the AccessibilityService dismisses
 *    it the moment the child leaves the blocked app.
 *
 * Copy is DRAFT — flag for Pleasant. Built programmatically (no layout XML) to keep
 * it inside the plugin-copied native set.
 */
object OverlayManager {
  // Calm, honest, not scary — mirrors the approved Paper block screen (board 22).
  private const val LABEL = "Let's skip this one."
  private const val TITLE = "Lighthouse paused this before it loaded."
  private const val BODY =
    "You didn't do anything wrong. You can head back, or keep going if you're okay."
  private const val BUTTON = "GO BACK"
  private const val CONTINUE = "Continue anyway"
  private const val WRONG = "This was wrong"
  private const val SENT = "Sent. Thank you"
  private const val FOOTER = "They never see what's on screen."
  private const val TALK = "Talk to someone"
  private const val CHILD_HELPLINE = "08008008001"
  private const val MANI_WHATSAPP = "https://wa.me/2349168417413"

  private const val CONTINUED_MS = 10 * 60 * 1000L
  private val continued = HashMap<String, Long>()
  private var screen: List<String> = emptyList()
  @Volatile
  private var pauseId: String? = null

  @Volatile
  private var shown = false

  /** Parent-set gate (BackgroundConfig + /devices/me). Default on. When false,
   *  high-severity hits still flag but never draw the overlay. */
  @Volatile
  private var enabled = true

  /** Parent severity threshold (severe|moderate|all) — which hits block. Default severe. */
  @Volatile
  private var blockThreshold = "severe"
  private var view: View? = null
  private val main = Handler(Looper.getMainLooper())

  fun isShown(): Boolean = shown

  fun isEnabled(): Boolean = enabled

  fun setEnabled(value: Boolean) {
    enabled = value
  }

  fun threshold(): String = blockThreshold

  fun setThreshold(value: String) {
    blockThreshold = value
  }

  fun canShow(ctx: Context): Boolean = !shown && Settings.canDrawOverlays(ctx)

  @Synchronized
  fun wasContinued(fingerprint: String?): Boolean {
    if (fingerprint == null) return false
    val now = System.currentTimeMillis()
    continued.entries.removeAll { now - it.value > CONTINUED_MS }
    return continued.containsKey(fingerprint)
  }

  @Synchronized
  private fun markContinued() {
    val now = System.currentTimeMillis()
    screen.forEach { continued[it] = now }
    while (continued.size > 500) continued.remove(continued.entries.minByOrNull { it.value }!!.key)
  }

  /** Show the overlay. `onExit` runs when the child taps "Go back" (e.g. go HOME). */
  fun show(ctx: Context, what: PopupReports.Shown?, onScreen: List<String>, pause: String?, onExit: () -> Unit) {
    if (!Settings.canDrawOverlays(ctx)) return
    main.post {
      if (!shown) screen = onScreen
      if (shown) return@post
      pauseId = pause
      val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
      val type =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
          WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE
      val lp =
        WindowManager.LayoutParams(
          WindowManager.LayoutParams.MATCH_PARENT,
          WindowManager.LayoutParams.MATCH_PARENT,
          type,
          // NOT_FOCUSABLE so BACK/HOME still reach the system (no trap); the view
          // still receives touches (covers + intercepts the offending content).
          WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
          PixelFormat.OPAQUE,
        )
      val root = buildView(
        ctx,
        what,
        onGoBack = {
          PauseChoice.set(pause, PauseChoice.WENT_BACK)
          // Leave the content FIRST (go Home), THEN remove the overlay a beat later —
          // otherwise the overlay disappears before navigation and the content flashes.
          onExit()
          main.postDelayed({ hideInternal(wm) }, 350)
        },
        onContinue = {
          PauseChoice.set(pause, PauseChoice.CONTINUED)
          markContinued()
          hideInternal(wm)
        },
        onTalk = {
          PauseChoice.set(pause, PauseChoice.WENT_BACK)
          onExit()
          main.postDelayed({
            try {
              val talk = if (what?.category == "Self-Harm") {
                android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(MANI_WHATSAPP))
              } else {
                android.content.Intent(android.content.Intent.ACTION_DIAL, android.net.Uri.parse("tel:$CHILD_HELPLINE"))
              }
              ctx.startActivity(talk.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: Exception) {
            }
          }, 400)
          main.postDelayed({ hideInternal(wm) }, 900)
        },
        onWrong = {
          PauseChoice.set(pause, PauseChoice.REPORTED_WRONG)
          what?.let { PopupReports.wrong(ctx, it) }
          markContinued()
          main.postDelayed({ onExit() }, 900)
          main.postDelayed({ hideInternal(wm) }, 1250)
        },
      )
      try {
        wm.addView(root, lp)
        view = root
        shown = true
      } catch (_: Exception) {
        // best-effort — never crash the capture service over the overlay
      }
    }
  }

  /** Remove the overlay (e.g. the child navigated away from the blocked app). */
  fun dismiss(ctx: Context) {
    PauseChoice.set(pauseId, PauseChoice.LEFT_APP)
    main.post {
      val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
      hideInternal(wm)
    }
  }

  private fun hideInternal(wm: WindowManager) {
    val v = view ?: return
    try {
      wm.removeView(v)
    } catch (_: Exception) {
      // already gone
    }
    view = null
    shown = false
  }

  private fun dp(ctx: Context, value: Float): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, ctx.resources.displayMetrics).toInt()

  private fun parentSees(what: PopupReports.Shown?): String {
    if (what == null) return "Your parent will see what kind of thing this was, and what you pick here."
    val kind = what.category.lowercase().replaceFirstChar { it.uppercase() }
    val app = LighthouseRegistry.displayName(what.app)
    return "Your parent will see: $kind in $app, and what you pick here."
  }

  private fun buildView(ctx: Context, what: PopupReports.Shown?, onGoBack: () -> Unit, onContinue: () -> Unit, onTalk: () -> Unit, onWrong: () -> Unit): View {
    // Matches the approved Paper "block screen": dark scrim + centered white card.
    val root = FrameLayout(ctx)
    root.setBackgroundColor(Color.parseColor("#F212141F")) // near-opaque dark scrim
    root.isClickable = true // swallow touches to the content behind

    val card = LinearLayout(ctx)
    card.orientation = LinearLayout.VERTICAL
    card.gravity = Gravity.CENTER_HORIZONTAL
    card.setPadding(dp(ctx, 24f), dp(ctx, 24f), dp(ctx, 24f), dp(ctx, 20f))
    val cardBg = android.graphics.drawable.GradientDrawable()
    cardBg.cornerRadius = dp(ctx, 24f).toFloat()
    cardBg.setColor(Color.WHITE)
    card.background = cardBg

    // App mark, so the cover is clearly Lighthouse (not the blocked app).
    val mark = android.widget.ImageView(ctx)
    try {
      mark.setImageDrawable(ctx.packageManager.getApplicationIcon(ctx.packageName))
    } catch (_: Exception) {
      // icon lookup can't realistically fail for our own package; skip if it does
    }
    val markLp = LinearLayout.LayoutParams(dp(ctx, 34f), dp(ctx, 34f))
    mark.layoutParams = markLp

    val label = TextView(ctx)
    label.text = LABEL
    label.setTextColor(Color.parseColor("#C2382B"))
    label.textSize = 13f
    label.typeface = Typeface.DEFAULT_BOLD
    label.gravity = Gravity.CENTER
    val labelLp =
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      )
    labelLp.topMargin = dp(ctx, 16f)
    label.layoutParams = labelLp

    val title = TextView(ctx)
    title.text = TITLE
    title.setTextColor(Color.parseColor("#1A1A1A"))
    title.textSize = 18f
    title.typeface = Typeface.DEFAULT_BOLD
    title.gravity = Gravity.CENTER
    val titleLp =
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      )
    titleLp.topMargin = dp(ctx, 8f)
    title.layoutParams = titleLp

    val body = TextView(ctx)
    body.text = BODY
    body.setTextColor(Color.parseColor("#5A6472"))
    body.textSize = 14f
    body.gravity = Gravity.CENTER
    val bodyLp =
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      )
    bodyLp.topMargin = dp(ctx, 8f)
    body.layoutParams = bodyLp

    // Primary: full-width cyan pill — the safe way out.
    val button = Button(ctx)
    button.text = BUTTON
    button.isAllCaps = false
    button.setTextColor(Color.WHITE)
    button.textSize = 16f
    button.typeface = Typeface.DEFAULT_BOLD
    button.stateListAnimator = null
    // Chunky 3D edge (board 22): deep #0E7FA8 base peeking 4dp under a cyan face.
    val pillEdge = android.graphics.drawable.GradientDrawable()
    pillEdge.cornerRadius = dp(ctx, 16f).toFloat()
    pillEdge.setColor(Color.parseColor("#0E7FA8"))
    val pillFace = android.graphics.drawable.GradientDrawable()
    pillFace.cornerRadius = dp(ctx, 16f).toFloat()
    pillFace.setColor(Color.parseColor("#1CABE2"))
    val pillLayers =
      android.graphics.drawable.LayerDrawable(arrayOf(pillEdge, pillFace))
    pillLayers.setLayerInset(1, 0, 0, 0, dp(ctx, 4f))
    button.background = pillLayers
    button.minWidth = 0
    button.minHeight = 0
    button.setPadding(0, dp(ctx, 14f), 0, dp(ctx, 14f))
    button.setOnClickListener { onGoBack() }
    val btnLp =
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      )
    btnLp.topMargin = dp(ctx, 20f)
    button.layoutParams = btnLp

    // Secondary: full-width red-outlined button — visible, honest, not tempting.
    val cont = Button(ctx)
    cont.text = CONTINUE
    cont.isAllCaps = false
    cont.setTextColor(Color.parseColor("#8E8E93"))
    cont.textSize = 15f
    cont.typeface = Typeface.DEFAULT_BOLD
    cont.stateListAnimator = null
    // Quiet gray ghost with the same chunky bottom edge, per board 22.
    val outline = android.graphics.drawable.GradientDrawable()
    outline.cornerRadius = dp(ctx, 16f).toFloat()
    outline.setColor(Color.TRANSPARENT)
    outline.setStroke(dp(ctx, 2f), Color.parseColor("#E8ECF0"))
    val outlineEdge = android.graphics.drawable.GradientDrawable()
    outlineEdge.cornerRadius = dp(ctx, 16f).toFloat()
    outlineEdge.setColor(Color.parseColor("#E8ECF0"))
    val outlineLayers =
      android.graphics.drawable.LayerDrawable(arrayOf(outlineEdge, outline))
    outlineLayers.setLayerInset(1, 0, 0, 0, dp(ctx, 2f))
    cont.background = outlineLayers
    cont.minWidth = 0
    cont.minHeight = 0
    cont.setPadding(0, dp(ctx, 12f), 0, dp(ctx, 12f))
    cont.setOnClickListener { onContinue() }
    val contLp =
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      )
    contLp.topMargin = dp(ctx, 12f)
    cont.layoutParams = contLp

    fun soft(text: String, onClick: () -> Unit): Button {
      val b = Button(ctx)
      b.text = text
      b.isAllCaps = false
      b.setTextColor(Color.parseColor("#0E7FA8"))
      b.textSize = 14f
      b.typeface = Typeface.DEFAULT_BOLD
      b.stateListAnimator = null
      val bg = android.graphics.drawable.GradientDrawable()
      bg.cornerRadius = dp(ctx, 14f).toFloat()
      bg.setColor(Color.parseColor("#EAF6FB"))
      b.background = android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(Color.parseColor("#331CABE2")), bg, null)
      b.minWidth = 0
      b.minHeight = dp(ctx, 48f)
      b.setPadding(dp(ctx, 8f), dp(ctx, 12f), dp(ctx, 8f), dp(ctx, 12f))
      b.maxLines = 1
      b.setOnClickListener { onClick() }
      return b
    }

    val pair = LinearLayout(ctx)
    pair.orientation = LinearLayout.HORIZONTAL
    val pairLp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
    pairLp.topMargin = dp(ctx, 12f)
    pair.layoutParams = pairLp
    val talkLp = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
    talkLp.rightMargin = dp(ctx, 6f)
    val wrongLp = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
    wrongLp.leftMargin = dp(ctx, 6f)
    pair.addView(soft(TALK, onTalk), talkLp)
    lateinit var wrongBtn: Button
    wrongBtn = soft(WRONG) {
      if (!wrongBtn.isEnabled) return@soft
      wrongBtn.isEnabled = false
      wrongBtn.text = SENT
      onWrong()
    }
    pair.addView(wrongBtn, wrongLp)

    val sees = TextView(ctx)
    sees.text = parentSees(what)
    sees.setTextColor(Color.parseColor("#5A6472"))
    sees.textSize = 12.5f
    sees.gravity = Gravity.CENTER
    val seesLp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
    seesLp.topMargin = dp(ctx, 16f)
    sees.layoutParams = seesLp

    val footer = TextView(ctx)
    footer.text = FOOTER
    footer.setTextColor(Color.parseColor("#8E8E93"))
    footer.textSize = 11.5f
    footer.gravity = Gravity.CENTER
    val footerLp =
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      )
    footerLp.topMargin = dp(ctx, 2f)
    footer.layoutParams = footerLp

    card.addView(mark)
    card.addView(label)
    card.addView(title)
    card.addView(body)
    card.addView(button)
    card.addView(cont)
    card.addView(pair)
    card.addView(sees)
    card.addView(footer)

    val cardLp =
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
      )
    cardLp.gravity = Gravity.CENTER
    cardLp.leftMargin = dp(ctx, 24f)
    cardLp.rightMargin = dp(ctx, 24f)
    root.addView(card, cardLp)
    return root
  }
}

object PauseMemory {
  private const val PREFS = "lh_pause_memory"
  private const val TEXT_QUIET_MS = 24 * 60 * 60 * 1000L
  private const val IMAGE_QUIET_MS = 10 * 60 * 1000L
  private const val MAX_KEYS = 300

  private fun key(pkg: String, cls: Classification, channel: String): String {
    val what = if (channel == "image") "image" else cls.matched ?: cls.tier
    val digest = java.security.MessageDigest.getInstance("SHA-256").digest("$pkg|${cls.category}|$what".toByteArray())
    return digest.take(12).joinToString("") { "%02x".format(it) }
  }

  @Synchronized
  fun claim(ctx: Context, pkg: String, cls: Classification, channel: String): Boolean {
    val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val now = System.currentTimeMillis()
    val quiet = if (channel == "image") IMAGE_QUIET_MS else TEXT_QUIET_MS
    val k = key(pkg, cls, channel)
    if (now - prefs.getLong(k, 0L) < quiet) return false
    val edit = prefs.edit().putLong(k, now)
    val stale = prefs.all.filter { (_, v) -> (v as? Long)?.let { now - it > TEXT_QUIET_MS } ?: true }.keys
    stale.forEach { edit.remove(it) }
    if (prefs.all.size - stale.size > MAX_KEYS) prefs.all.entries.sortedBy { it.value as? Long ?: 0L }.take(50).forEach { edit.remove(it.key) }
    edit.apply()
    return true
  }
}
