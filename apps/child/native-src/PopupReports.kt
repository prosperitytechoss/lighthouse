package fund.fastforward.lighthouse.child

import android.content.Context
import java.util.concurrent.ConcurrentLinkedQueue
import org.json.JSONArray
import org.json.JSONObject

object PopupReports {
  data class Shown(val category: String, val severity: String, val app: String, val channel: String, val keeperVersion: String?, val line: String? = null, val screen: List<String> = emptyList())

  private const val MAX = 50
  private val queue = ConcurrentLinkedQueue<JSONObject>()

  fun sendsText(ctx: Context): Boolean = BackgroundConfig.wrongReportText(ctx) != "none"

  fun wrong(ctx: Context, s: Shown) {
    val mode = BackgroundConfig.wrongReportText(ctx)
    val o = JSONObject()
      .put("category", s.category)
      .put("severity", s.severity)
      .put("app", s.app)
      .put("channel", s.channel)
      .put("engine", LighthouseClassifier.ENGINE)
      .put("occurredAt", SignalUploader.nowIso())
    s.keeperVersion?.let { o.put("keeperVersion", it) }
    if (mode != "none") s.line?.takeIf { it.isNotBlank() }?.let { o.put("line", it.take(1000)) }
    if (mode == "full" && s.screen.isNotEmpty()) o.put("screen", JSONArray(s.screen.filter { it.isNotBlank() }.take(60).map { it.take(1000) }))
    queue.add(o)
    while (queue.size > MAX) queue.poll()
  }

  fun drain(): List<JSONObject> {
    val out = ArrayList<JSONObject>()
    while (true) out.add(queue.poll() ?: break)
    return out
  }

  fun putBack(items: List<JSONObject>) {
    items.forEach { queue.add(it) }
    while (queue.size > MAX) queue.poll()
  }
}
