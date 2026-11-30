package fund.fastforward.lighthouse.child

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log

/**
 * Real notification capture (Stage B, Track 1). Reads posted notifications from
 * MONITORED apps only (filtered via the registry-provided set in CaptureBuffer),
 * pulls their title/text, and buffers it for on-device classification by JS.
 * Nothing is stored to disk or sent off-device here.
 *
 * UNVERIFIED until a real Tecno: whether this fires at runtime, survives
 * backgrounding / battery optimisation, and behaves across OEM skins.
 */
class NotificationCaptureService : NotificationListenerService() {
  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    val pkg = sbn?.packageName ?: return
    if (!CaptureBuffer.isMonitored(pkg)) return
    val extras = sbn.notification?.extras ?: return
    val parts = listOfNotNull(
      extras.getCharSequence(Notification.EXTRA_TITLE)?.toString(),
      extras.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
      extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString(),
    )
    if (LighthouseRegistry.idForPackage(pkg) == "whatsapp") checkViewOnce(sbn, extras)
    val text = parts.joinToString(" ").trim()
    if (text.isNotEmpty()) {
      // DEV-ONLY raw-text trace to logcat. BuildConfig.DEBUG is false in release,
      // so this physically cannot ship. Never persisted, never sent.
      if (BuildConfig.DEBUG) Log.d("LH-capture", "$pkg: ${LogScrub.scrub(text)}")
      CaptureBuffer.add(pkg, text, "notification", ctx = chatContext(sbn.notification, extras))
    }
  }

  private fun chatContext(n: Notification?, extras: android.os.Bundle): String {
    return try {
      val messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES)
      val isChat = n?.category == Notification.CATEGORY_MESSAGE || (messages != null && messages.isNotEmpty())
      if (!isChat) return "notification"
      val self = extras.getCharSequence(Notification.EXTRA_SELF_DISPLAY_NAME)?.toString()
        ?: (if (android.os.Build.VERSION.SDK_INT >= 28) (extras.getParcelable<android.app.Person>(Notification.EXTRA_MESSAGING_PERSON))?.name?.toString() else null)
      val last = messages?.lastOrNull() as? android.os.Bundle
      if (last != null) {
        val hasSender = last.containsKey("sender") || last.containsKey("sender_person")
        val sender = last.getCharSequence("sender")?.toString()
        if (!hasSender || (self != null && sender == self)) return "chat_sent"
      }
      if (extras.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION, false)) "chat_group" else "chat_private"
    } catch (_: Throwable) {
      "notification"
    }
  }

  private fun checkViewOnce(sbn: StatusBarNotification, extras: android.os.Bundle) {
    try {
      val chat = (extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE) ?: extras.getCharSequence(Notification.EXTRA_TITLE))?.toString() ?: return
      val now = System.currentTimeMillis()
      val messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES)
      if (messages != null && messages.isNotEmpty()) {
        for (m in messages) {
          val b = m as? android.os.Bundle ?: continue
          if (!ViewOnceWatch.isViewOnce(b.getCharSequence("text"))) continue
          val id = "${b.getLong("time")}|${b.getCharSequence("sender") ?: ""}"
          ViewOnceWatch.recordMessage(chat, id, now)?.let { ViewOnceWatch.emit(it, "notification") }
        }
      } else if (ViewOnceWatch.isViewOnce(extras.getCharSequence(Notification.EXTRA_TEXT))) {
        ViewOnceWatch.recordMessage(chat, "${sbn.key}|${sbn.postTime}", now)?.let { ViewOnceWatch.emit(it, "notification") }
      }
    } catch (_: Throwable) {
    }
  }

  override fun onNotificationRemoved(sbn: StatusBarNotification?) {
    // no-op
  }
}
