package fund.fastforward.lighthouse.child

import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONObject

object ScreenContext {
  const val FEED = "feed"
  const val SHORT_VIDEO = "short_video"
  const val STORIES = "stories"
  const val CHAT = "chat_thread"
  const val SEARCH = "search_results"

  private val ORDER = listOf(CHAT, SEARCH, STORIES, SHORT_VIDEO, FEED)
  private val FULLSCREEN = setOf(SHORT_VIDEO, STORIES)
  private const val MAX_NODES = 600

  private val BUILT_IN: Map<String, Map<String, List<String>>> = mapOf(
    "com.instagram.android" to mapOf(
      SHORT_VIDEO to listOf("clips_viewer_view_pager", "clips_video_container", "clips_media_component", "clips_viewer"),
      STORIES to listOf("reel_viewer", "story_viewer"),
      CHAT to listOf("direct_thread", "row_thread_composer", "thread_composer", "direct_composer"),
    ),
    "com.zhiliaoapp.musically" to mapOf(SHORT_VIDEO to listOf("video_player_progress", "feed_multi_tag_layout")),
    "com.whatsapp" to mapOf(CHAT to listOf("conversation_contact_name", "conversation_entry_bar", "entry")),
    "com.whatsapp.w4b" to mapOf(CHAT to listOf("conversation_contact_name", "conversation_entry_bar", "entry")),
  )

  private val BROWSER_URL = mapOf(
    "com.android.chrome" to listOf("com.android.chrome:id/url_bar", "com.android.chrome:id/omnibox_url_text"),
  )

  private val SEARCH_URL = Regex("(google\\.[a-z.]+/search|bing\\.com/search|duckduckgo\\.com/\\?q=|youtube\\.com/results\\?search_query=|search\\.yahoo\\.com/search)", RegexOption.IGNORE_CASE)

  @Volatile private var remote: Map<String, Map<String, List<String>>> = emptyMap()
  private val hits = ConcurrentHashMap<String, Long>()

  fun setRemote(json: JSONObject?) {
    if (json == null) return
    val out = HashMap<String, Map<String, List<String>>>()
    for (pkg in json.keys()) {
      val labels = json.optJSONObject(pkg) ?: continue
      val m = HashMap<String, List<String>>()
      for (label in labels.keys()) {
        if (label !in ORDER) continue
        val arr = labels.optJSONArray(label) ?: continue
        m[label] = (0 until arr.length()).mapNotNull { arr.optString(it).takeIf { s -> s.isNotBlank() && s.length <= 120 } }
      }
      if (m.isNotEmpty()) out[pkg] = m
    }
    remote = out
  }

  fun matched(): Long = hits.filterKeys { !it.endsWith("|none") }.values.sum()

  fun unmatched(): Long = hits.filterKeys { it.endsWith("|none") }.values.sum()

  fun healthJson(): JSONObject {
    val o = JSONObject()
    hits.forEach { (k, v) -> o.put(k, v) }
    return o
  }

  private fun signatures(pkg: String): Map<String, List<String>> {
    val base = BUILT_IN[pkg] ?: emptyMap()
    val extra = remote[pkg] ?: return base
    return (base.keys + extra.keys).associateWith { (base[it].orEmpty() + extra[it].orEmpty()).distinct() }
  }

  fun detect(root: AccessibilityNodeInfo, pkg: String): String? {
    val found = try {
      browserSearch(root, pkg) ?: byIds(root, pkg)
    } catch (_: Throwable) {
      null
    }
    if (found != null) hits.merge("$pkg|$found", 1L, Long::plus)
    else if (BUILT_IN.containsKey(pkg) || remote.containsKey(pkg)) hits.merge("$pkg|none", 1L, Long::plus)
    return found
  }

  private fun browserSearch(root: AccessibilityNodeInfo, pkg: String): String? {
    val ids = BROWSER_URL[pkg] ?: return null
    for (id in ids) {
      val node = root.findAccessibilityNodeInfosByViewId(id).firstOrNull() ?: continue
      if (node.isFocused) return null
      val t = node.text?.toString()?.trim().orEmpty()
      if (t.isEmpty()) return null
      if (SEARCH_URL.containsMatchIn(t)) return SEARCH
      if (t.contains(' ') && !t.contains('/') && !t.startsWith("http")) return SEARCH
      return null
    }
    return null
  }

  private fun byIds(root: AccessibilityNodeInfo, pkg: String): String? {
    val sigs = signatures(pkg)
    if (sigs.isEmpty()) return null
    val window = Rect().also { root.getBoundsInScreen(it) }
    val windowArea = (window.width().toLong() * window.height()).coerceAtLeast(1)
    val matched = HashSet<String>()
    var count = 0
    fun walk(n: AccessibilityNodeInfo?) {
      if (n == null || count >= MAX_NODES) return
      count++
      val id = n.viewIdResourceName
      if (id != null) {
        val name = id.substringAfter(":id/", id)
        for ((label, frags) in sigs) {
          if (label in matched) continue
          if (frags.none { it == name || it == id }) continue
          if (label in FULLSCREEN) {
            val r = Rect().also { n.getBoundsInScreen(it) }
            if (!n.isVisibleToUser || r.width().toLong() * r.height() < windowArea * 6 / 10) continue
          }
          matched.add(label)
        }
      }
      for (i in 0 until n.childCount) walk(n.getChild(i))
    }
    walk(root)
    return ORDER.firstOrNull { it in matched }
  }

  fun debugIds(root: AccessibilityNodeInfo): List<String> {
    val out = LinkedHashSet<String>()
    var count = 0
    fun walk(n: AccessibilityNodeInfo?) {
      if (n == null || count >= MAX_NODES) return
      count++
      n.viewIdResourceName?.let { out.add(it) }
      for (i in 0 until n.childCount) walk(n.getChild(i))
    }
    walk(root)
    return out.toList()
  }
}
