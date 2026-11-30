package fund.fastforward.lighthouse.child

import java.util.concurrent.ConcurrentLinkedQueue

object SignalBuffer {
  private const val MAX = 200
  private data class Held(val signal: SignalUploader.Signal, val pauseId: String?)
  private val queue = ConcurrentLinkedQueue<Held>()

  fun add(signal: SignalUploader.Signal, pauseId: String? = null) {
    queue.add(Held(signal, pauseId))
    while (queue.size > MAX) queue.poll()
  }

  fun drain(): List<SignalUploader.Signal> {
    val out = ArrayList<SignalUploader.Signal>()
    val keep = ArrayList<Held>()
    while (true) {
      val h = queue.poll() ?: break
      if (!PauseChoice.ready(h.pauseId)) {
        keep.add(h)
        continue
      }
      PauseChoice.choice(h.pauseId)?.let { h.signal.meta?.put("choice", it) }
      out.add(h.signal)
    }
    queue.addAll(keep)
    return out
  }
}
