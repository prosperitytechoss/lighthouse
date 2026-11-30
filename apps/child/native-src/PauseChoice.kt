package fund.fastforward.lighthouse.child

import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

object PauseChoice {
  const val WENT_BACK = "went_back"
  const val CONTINUED = "continued"
  const val REPORTED_WRONG = "reported_wrong"
  const val LEFT_APP = "left_app"
  const val WAIT_MS = 90_000L

  private val opened = ConcurrentHashMap<String, Long>()
  private val chosen = ConcurrentHashMap<String, String>()

  fun open(): String {
    val now = System.currentTimeMillis()
    opened.entries.removeAll { now - it.value > 10 * WAIT_MS }
    chosen.keys.retainAll(opened.keys)
    val id = UUID.randomUUID().toString()
    opened[id] = now
    return id
  }

  fun set(id: String?, choice: String) {
    if (id == null || !opened.containsKey(id)) return
    chosen.putIfAbsent(id, choice)
  }

  fun ready(id: String?, now: Long = System.currentTimeMillis()): Boolean {
    if (id == null) return true
    if (chosen.containsKey(id)) return true
    val t = opened[id] ?: return true
    return now - t > WAIT_MS
  }

  fun choice(id: String?): String? = id?.let { chosen[it] }
}
