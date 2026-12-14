package kr.chilpari.board.net

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/** 시험용 서버가 받은 요청 한 건. */
class RecordedRequest(
    val method: String,
    val path: String,
    val query: String?,
    val headers: Map<String, List<String>>,
    val body: String,
)

/** 시험용 서버의 응답. [drop]이면 아무 응답 없이 연결을 닫는다. */
class FakeResponse(
    val status: Int = 200,
    val body: String = "",
    val headers: Map<String, String> = emptyMap(),
    val delayMs: Long = 0,
    val drop: Boolean = false,
) {
    companion object {
        fun json(body: String) = FakeResponse(200, body, mapOf("Content-Type" to "application/json"))

        fun redirect(location: String, status: Int = 302) = FakeResponse(status, "", mapOf("Location" to location))
    }
}

/**
 * 손으로 쓴 최소 HTTP/1.1 서버(127.0.0.1, 임의 포트, 요청마다 연결을 닫는다).
 * Android 시험 클래스패스에는 JDK의 com.sun.net.httpserver가 보이지 않아서 ServerSocket으로 만들었다.
 * 요청마다 [handler]가 응답을 정하고 요청은 [requests]에 쌓인다.
 */
class FakeHttpServer(private val handler: (RecordedRequest) -> FakeResponse) : AutoCloseable {
    val requests = CopyOnWriteArrayList<RecordedRequest>()
    private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val pool = Executors.newCachedThreadPool()

    val port: Int get() = socket.localPort
    val baseUrl: String get() = "http://127.0.0.1:$port"

    init {
        pool.execute {
            while (!socket.isClosed) {
                val client = try {
                    socket.accept()
                } catch (e: Exception) {
                    break
                }
                pool.execute { serve(client) }
            }
        }
    }

    private fun serve(client: Socket) {
        client.use { c ->
            c.soTimeout = 5000
            val input = c.getInputStream()
            val req = readRequest(input) ?: return
            requests.add(req)
            val resp = handler(req)
            if (resp.delayMs > 0) Thread.sleep(resp.delayMs)
            if (resp.drop) return
            val bytes = resp.body.toByteArray(Charsets.UTF_8)
            val head = StringBuilder("HTTP/1.1 ${resp.status} X\r\n")
            resp.headers.forEach { (k, v) -> head.append("$k: $v\r\n") }
            head.append("Content-Length: ${bytes.size}\r\nConnection: close\r\n\r\n")
            try {
                val out = c.getOutputStream()
                out.write(head.toString().toByteArray(Charsets.ISO_8859_1))
                out.write(bytes)
                out.flush()
            } catch (e: Exception) {
                // 클라이언트가 먼저 끊은 경우(시간 초과 시험)
            }
        }
    }

    private fun readLine(input: InputStream): String? {
        val buf = ByteArrayOutputStream()
        while (true) {
            val b = input.read()
            if (b < 0) return if (buf.size() == 0) null else buf.toString(Charsets.ISO_8859_1.name())
            if (b == '\n'.code) return buf.toString(Charsets.ISO_8859_1.name()).trimEnd('\r')
            buf.write(b)
        }
    }

    private fun readRequest(input: InputStream): RecordedRequest? {
        val line = readLine(input) ?: return null
        val parts = line.split(" ")
        if (parts.size < 2) return null
        val headers = LinkedHashMap<String, MutableList<String>>()
        while (true) {
            val h = readLine(input) ?: break
            if (h.isEmpty()) break
            val i = h.indexOf(':')
            if (i > 0) headers.getOrPut(h.substring(0, i).trim()) { mutableListOf() }.add(h.substring(i + 1).trim())
        }
        val length = headers.entries.firstOrNull { it.key.equals("Content-Length", true) }?.value?.first()?.toIntOrNull() ?: 0
        val body = ByteArray(length)
        var read = 0
        while (read < length) {
            val n = input.read(body, read, length - read)
            if (n < 0) break
            read += n
        }
        val target = parts[1]
        val q = target.indexOf('?')
        return RecordedRequest(
            method = parts[0],
            path = if (q < 0) target else target.substring(0, q),
            query = if (q < 0) null else target.substring(q + 1),
            headers = headers,
            body = String(body, 0, read, Charsets.UTF_8),
        )
    }

    override fun close() {
        socket.close()
        pool.shutdownNow()
    }
}
