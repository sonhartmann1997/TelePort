package com.teleport.app

import android.graphics.Bitmap
import android.graphics.Color
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import java.io.BufferedInputStream
import java.io.OutputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Arrays
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Temporärer, rein lokaler WLAN-Setup-Server für die Ersteinrichtung am TV.
 * Läuft ausschließlich solange der Setup-Dialog geöffnet ist, generiert eine
 * zufällige 4-stellige Einmal-PIN (max. 5 Fehlversuche), akzeptiert nur gültige
 * https://-Worker-URLs und schließt den Socket sofort nach Empfang oder Schließen.
 * Belastet den Cloudflare-Worker mit exakt 0 Anfragen.
 */
class LanQrSetupServer(
    private val onValidUrlReceived: (String) -> Unit
) {
    private val running = AtomicBoolean(false)
    private val failedAttempts = AtomicInteger(0)
    private val activeClientCount = AtomicInteger(0)
    private val activeClientSockets = ConcurrentHashMap.newKeySet<Socket>()
    private val pinLock = Any()
    private val random = SecureRandom()

    private var serverSocket: ServerSocket? = null
    private var acceptThread: Thread? = null

    @Volatile
    var setupUrl: String? = null
        private set
    @Volatile
    var pinCode: String = ""
        private set
    @Volatile
    private var sessionToken: String = ""
    @Volatile
    private var boundLanIp: String = ""
    @Volatile
    private var boundPort: Int = 0

    fun start(): Boolean {
        stop()
        val lanIp = findLocalLanIpv4() ?: return false
        return try {
            val socket = ServerSocket()
            socket.reuseAddress = true
            socket.bind(InetSocketAddress(InetAddress.getByName(lanIp), 0))
            serverSocket = socket
            boundLanIp = lanIp
            boundPort = socket.localPort
            pinCode = (1000 + random.nextInt(9000)).toString()
            sessionToken = generateHexToken(12)
            failedAttempts.set(0)
            setupUrl = "http://$lanIp:${socket.localPort}/?t=$sessionToken"
            running.set(true)

            acceptThread = Thread({
                while (running.get()) {
                    val client = try {
                        socket.accept()
                    } catch (_e: Exception) {
                        break
                    }
                    if (activeClientCount.incrementAndGet() > 6) {
                        activeClientCount.decrementAndGet()
                        try { client.close() } catch (_e: Exception) {}
                        continue
                    }
                    activeClientSockets.add(client)
                    Thread({
                        try {
                            handleClient(client)
                        } finally {
                            activeClientSockets.remove(client)
                            activeClientCount.decrementAndGet()
                        }
                    }, "LanQrSetupClient").apply {
                        isDaemon = true
                        start()
                    }
                }
            }, "LanQrSetupAccept").apply {
                isDaemon = true
                start()
            }
            true
        } catch (_e: Exception) {
            stop()
            false
        }
    }

    fun stop() {
        running.set(false)
        try { serverSocket?.close() } catch (_e: Exception) {}
        serverSocket = null
        for (sock in activeClientSockets.toList()) {
            try { sock.close() } catch (_e: Exception) {}
        }
        activeClientSockets.clear()
        acceptThread = null
        sessionToken = ""
        pinCode = ""
        setupUrl = null
        boundLanIp = ""
        boundPort = 0
    }

    private fun handleClient(client: Socket) {
        client.use { sock ->
            val chunk = ByteArray(2048)
            var allBytes: ByteArray? = null
            try {
                if (!running.get()) return
                val remoteAddr = sock.inetAddress
                val remoteIp = remoteAddr?.hostAddress.orEmpty()
                val isAllowedPeer = remoteAddr != null && (
                    remoteAddr.isLoopbackAddress ||
                        remoteAddr.isSiteLocalAddress ||
                        isPrivateLanIpv4(remoteIp)
                    )
                if (!isAllowedPeer) return

                val readDeadlineNanos = System.nanoTime() + 8_000_000_000L
                sock.soTimeout = 5000
                val input = BufferedInputStream(sock.getInputStream())
                val rawBuf = java.io.ByteArrayOutputStream()
                var headerEndByteIdx = -1
                var headerTooLarge = false
                var rawContentLength: Long = 0L
                var invalidContentLength = false
                var contentLength = 0
                while (rawBuf.size() < MAX_HEADER_BYTES + 4 + MAX_BODY_BYTES) {
                    if (!running.get()) return
                    val remainingMs = (readDeadlineNanos - System.nanoTime()) / 1_000_000L
                    if (remainingMs <= 0L) return
                    sock.soTimeout = remainingMs.coerceIn(1L, 5000L).toInt()
                    val n = input.read(chunk)
                    if (n <= 0) break
                    rawBuf.write(chunk, 0, n)
                    if (headerEndByteIdx < 0) {
                        val bytes = rawBuf.toByteArray()
                        headerEndByteIdx = findHeaderEndByteIndex(bytes)
                        if (headerEndByteIdx >= 0) {
                            if (headerEndByteIdx > MAX_HEADER_BYTES) {
                                headerTooLarge = true
                                break
                            }
                            val hdrs = String(bytes, 0, headerEndByteIdx, Charsets.UTF_8)
                            var clHeaderCount = 0
                            for (line in hdrs.lineSequence().drop(1)) {
                                if (line.startsWith("Transfer-Encoding:", ignoreCase = true)) {
                                    invalidContentLength = true
                                    break
                                }
                                if (line.startsWith("Content-Length:", ignoreCase = true)) {
                                    clHeaderCount++
                                    if (clHeaderCount > 1) {
                                        invalidContentLength = true
                                        break
                                    }
                                    val rawVal = line.substringAfter(":").trim()
                                    val parsed = rawVal.toLongOrNull()
                                    if (parsed == null || parsed < 0L) {
                                        invalidContentLength = true
                                        break
                                    }
                                    rawContentLength = parsed
                                }
                            }
                            if (invalidContentLength) break
                            contentLength = rawContentLength.coerceIn(0L, MAX_BODY_BYTES.toLong()).toInt()
                            if (rawContentLength > MAX_BODY_BYTES.toLong()) break
                        } else if (rawBuf.size() > MAX_HEADER_BYTES) {
                            headerTooLarge = true
                            break
                        }
                    }
                    if (headerEndByteIdx >= 0) {
                        val bodyBytesSoFar = rawBuf.size() - (headerEndByteIdx + 4)
                        if (bodyBytesSoFar >= contentLength) break
                    }
                }
                if (rawBuf.size() <= 0) return

                if (headerTooLarge) {
                    sendHtml(sock.getOutputStream(), 431, buildFeedbackPage(false, "Anfrage-Header zu groß.", showBackLink = false))
                    return
                }
                if (headerEndByteIdx < 0) {
                    sendHtml(sock.getOutputStream(), 400, buildFeedbackPage(false, "Unvollständige Anfrage.", showBackLink = false))
                    return
                }

                val capturedBytes = rawBuf.toByteArray()
                allBytes = capturedBytes
                val headerPart = String(capturedBytes, 0, headerEndByteIdx, Charsets.UTF_8)
                val bodyPart = if (capturedBytes.size > headerEndByteIdx + 4) {
                    val bodyStart = headerEndByteIdx + 4
                    val bodyLen = if (contentLength > 0) {
                        minOf(contentLength, capturedBytes.size - bodyStart)
                    } else {
                        capturedBytes.size - bodyStart
                    }
                    String(capturedBytes, bodyStart, bodyLen, Charsets.UTF_8)
                } else {
                    ""
                }

                val headerLines = headerPart.lineSequence().toList()
                val firstLine = headerLines.firstOrNull() ?: return
                val parts = firstLine.split(" ")
                if (parts.size < 2) return
                val method = parts[0].uppercase()
                val fullTarget = parts[1]
                val path = fullTarget.substringBefore("?")
                val query = fullTarget.substringAfter("?", "")

                var hostHeader = ""
                var originHeader = ""
                var secFetchSiteHeader = ""
                for (line in headerLines.drop(1)) {
                    when {
                        line.startsWith("Host:", ignoreCase = true) -> {
                            hostHeader = line.substringAfter(":").trim().lowercase()
                        }
                        line.startsWith("Origin:", ignoreCase = true) -> {
                            originHeader = line.substringAfter(":").trim().lowercase()
                        }
                        line.startsWith("Sec-Fetch-Site:", ignoreCase = true) -> {
                            secFetchSiteHeader = line.substringAfter(":").trim().lowercase()
                        }
                    }
                }
                val expectedHostPort = if (boundLanIp.isNotEmpty() && boundPort > 0) {
                    "$boundLanIp:$boundPort".lowercase()
                } else {
                    ""
                }
                val expectedHostOnly = boundLanIp.lowercase()
                val hostAllowed = expectedHostPort.isNotEmpty() && (
                    hostHeader == expectedHostPort ||
                        hostHeader == expectedHostOnly ||
                        (remoteAddr.isLoopbackAddress && (
                            hostHeader == "127.0.0.1:$boundPort" ||
                                hostHeader == "localhost:$boundPort"
                            ))
                    )
                if (!hostAllowed) {
                    sendHtml(sock.getOutputStream(), 403, buildFeedbackPage(false, "Ungültiger Host-Header.", showBackLink = false))
                    return
                }

                if (failedAttempts.get() >= 5) {
                    sendHtml(sock.getOutputStream(), 429, buildFeedbackPage(false, "Zu viele falsche PIN-Versuche. Bitte Setup am Fernseher neu öffnen.", showBackLink = false))
                    return
                }

                val currentSessionToken = sessionToken
                val currentPinCode = pinCode
                if (!running.get() || currentSessionToken.isEmpty() || currentPinCode.isEmpty()) {
                    sendHtml(sock.getOutputStream(), 403, buildFeedbackPage(false, "Setup-Sitzung beendet.", showBackLink = false))
                    return
                }

                if (method == "GET" && path == "/") {
                    val tokenParam = parseFormOrQuery(query)["t"] ?: ""
                    if (!constantTimeEquals(tokenParam, currentSessionToken)) {
                        sendHtml(sock.getOutputStream(), 403, buildFeedbackPage(false, "Ungültiger oder abgelaufener QR-Link. Bitte QR-Code am Fernseher erneut scannen.", showBackLink = false))
                        return
                    }
                    sendHtml(sock.getOutputStream(), 200, buildFormPage(currentSessionToken))
                    return
                }

                if (method == "POST" && path == "/submit") {
                    if (secFetchSiteHeader == "cross-site") {
                        sendHtml(sock.getOutputStream(), 403, buildFeedbackPage(false, "Ungültige Herkunft.", showBackLink = false))
                        return
                    }
                    if (originHeader.isNotEmpty()) {
                        val expectedOrigin = "http://$expectedHostPort"
                        val originAllowed = originHeader == expectedOrigin ||
                            (remoteAddr.isLoopbackAddress && (
                                originHeader == "http://127.0.0.1:$boundPort" ||
                                    originHeader == "http://localhost:$boundPort"
                                ))
                        if (!originAllowed) {
                            sendHtml(sock.getOutputStream(), 403, buildFeedbackPage(false, "Ungültige Herkunft.", showBackLink = false))
                            return
                        }
                    }
                    if (invalidContentLength) {
                        sendHtml(sock.getOutputStream(), 400, buildFeedbackPage(false, "Ungültige Anfrage.", showBackLink = false))
                        return
                    }
                    if (rawContentLength > MAX_BODY_BYTES.toLong() || bodyPart.length > MAX_BODY_BYTES) {
                        sendHtml(sock.getOutputStream(), 413, buildFeedbackPage(false, "Eingabe zu groß.", showBackLink = false))
                        return
                    }
                    val fields = parseFormOrQuery(bodyPart)
                    val tokenVal = fields["t"] ?: ""
                    val pinVal = (fields["pin"] ?: "").trim()
                    val rawWorkerUrl = (fields["url"] ?: "").trim()

                    if (!constantTimeEquals(tokenVal, currentSessionToken)) {
                        sendHtml(sock.getOutputStream(), 403, buildFeedbackPage(false, "Sitzung abgelaufen. Bitte QR-Code am TV erneut scannen.", showBackLink = false))
                        return
                    }
                    val pinStatus = synchronized(pinLock) {
                        if (failedAttempts.get() >= 5) {
                            -1
                        } else if (!constantTimeEquals(pinVal, currentPinCode)) {
                            failedAttempts.incrementAndGet()
                        } else {
                            0
                        }
                    }
                    if (pinStatus < 0) {
                        sendHtml(sock.getOutputStream(), 429, buildFeedbackPage(false, "Zu viele falsche PIN-Versuche. Bitte Setup am Fernseher neu öffnen.", showBackLink = false))
                        return
                    }
                    if (pinStatus > 0) {
                        val remaining = (5 - pinStatus).coerceAtLeast(0)
                        sendHtml(sock.getOutputStream(), 403, buildFeedbackPage(false, "Falscher 4-stelliger PIN. Noch $remaining Versuch(e) übrig.", showBackLink = remaining > 0))
                        return
                    }
                    val validHttpsUrl = ServerConfigStore.normalizeAndValidateHttpsUrl(rawWorkerUrl)
                    if (validHttpsUrl == null) {
                        sendHtml(sock.getOutputStream(), 400, buildFeedbackPage(false, "Bitte eine gültige HTTPS-Worker-URL eingeben (z. B. https://dein-worker.workers.dev).", showBackLink = true))
                        return
                    }

                    sendHtml(sock.getOutputStream(), 200, buildFeedbackPage(true, "Adresse wurde an den Fernseher übertragen! Der TV prüft die Verbindung – bei einem Tippfehler kannst du einfach zurückgehen und erneut senden.", showBackLink = true))
                    onValidUrlReceived(validHttpsUrl)
                    return
                }

                sendHtml(sock.getOutputStream(), 404, buildFeedbackPage(false, "Seite nicht gefunden.", showBackLink = false))
            } catch (_e: Exception) {
            } finally {
                Arrays.fill(chunk, 0.toByte())
                allBytes?.let { Arrays.fill(it, 0.toByte()) }
            }
        }
    }

    private fun findHeaderEndByteIndex(bytes: ByteArray): Int {
        if (bytes.size < 4) return -1
        for (i in 0..(bytes.size - 4)) {
            if (bytes[i] == 13.toByte() &&
                bytes[i + 1] == 10.toByte() &&
                bytes[i + 2] == 13.toByte() &&
                bytes[i + 3] == 10.toByte()
            ) {
                return i
            }
        }
        return -1
    }

    private fun parseFormOrQuery(raw: String): Map<String, String> {
        val map = mutableMapOf<String, String>()
        if (raw.isBlank()) return map
        for (pair in raw.split("&")) {
            if (map.size >= 16) break
            val eq = pair.indexOf("=")
            if (eq <= 0) continue
            try {
                val k = URLDecoder.decode(pair.substring(0, eq), "UTF-8")
                val v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8")
                map[k] = v
            } catch (_e: Exception) {}
        }
        return map
    }

    private fun sendHtml(out: OutputStream, statusCode: Int, html: String) {
        val bytes = html.toByteArray(Charsets.UTF_8)
        val statusText = when (statusCode) {
            200 -> "OK"
            400 -> "Bad Request"
            403 -> "Forbidden"
            413 -> "Payload Too Large"
            429 -> "Too Many Requests"
            431 -> "Request Header Fields Too Large"
            else -> "Not Found"
        }
        val headers = buildString {
            append("HTTP/1.1 $statusCode $statusText\r\n")
            append("Content-Type: text/html; charset=utf-8\r\n")
            append("Content-Length: ${bytes.size}\r\n")
            append("Cache-Control: no-store\r\n")
            append("X-Frame-Options: DENY\r\n")
            append("X-Content-Type-Options: nosniff\r\n")
            append("Referrer-Policy: no-referrer\r\n")
            append("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'\r\n")
            append("Connection: close\r\n\r\n")
        }
        out.write(headers.toByteArray(Charsets.UTF_8))
        out.write(bytes)
        out.flush()
    }

    private fun buildFormPage(token: String): String {
        val safeToken = escapeHtml(token)
        return """<!doctype html>
<html lang="de"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>TelePort TV Einrichtung</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100dvh;background:#060a14;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,Roboto,sans-serif;display:flex;align-items:center;justify-content:center;padding:20px}
.card{width:100%;max-width:440px;background:#0f172a;border:1px solid rgba(56,189,248,.35);border-radius:18px;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,.55)}
h1{margin:0 0 6px;font-size:21px}p{margin:0 0 18px;font-size:13.5px;color:#94a3b8;line-height:1.5}
label{display:block;font-size:12.5px;font-weight:700;color:#cbd5e1;margin:12px 0 6px}
input{width:100%;padding:13px 14px;border-radius:11px;border:1px solid rgba(148,163,184,.35);background:#060a14;color:#fff;font-size:15px}
input:focus{outline:none;border-color:#38bdf8}
button{width:100%;margin-top:18px;padding:14px;border-radius:12px;border:0;background:linear-gradient(135deg,#0284c7,#2563eb);color:#fff;font-size:16px;font-weight:800;cursor:pointer}
</style></head><body><main class="card">
<h1>TelePort TV einrichten</h1>
<p>Sende deine Cloudflare-Worker-Adresse direkt im lokalen WLAN an deinen Fernseher — ohne Tippen mit der Fernbedienung.</p>
<form method="POST" action="/submit">
<input type="hidden" name="t" value="$safeToken"/>
<label for="url">Cloudflare Worker URL (z. B. https://teleport.deinname.workers.dev)</label>
<input id="url" name="url" type="text" inputmode="url" autocapitalize="none" autocorrect="off" spellcheck="false" required placeholder="teleport.deinname.workers.dev" autocomplete="url"/>
<label for="pin">4-stelliger PIN vom Fernseher</label>
<input id="pin" name="pin" type="text" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required placeholder="z. B. 4829" style="letter-spacing:6px;text-align:center;font-weight:800;font-size:20px"/>
<button type="submit">An Fernseher senden</button>
</form></main></body></html>"""
    }

    private fun buildFeedbackPage(ok: Boolean, msg: String, showBackLink: Boolean = true): String {
        val color = if (ok) "#34d399" else "#f87171"
        val title = if (ok) "Erfolgreich gesendet" else "Hinweis"
        val backLabel = if (ok) "← Andere URL senden" else "← Zurück zum Formular"
        val safeToken = escapeHtml(sessionToken)
        val backHtml = if (showBackLink && safeToken.isNotEmpty()) {
            """<p style="margin-top:16px"><a href="/?t=$safeToken" style="color:#38bdf8;font-weight:700;text-decoration:none">$backLabel</a></p>"""
        } else {
            ""
        }
        return """<!doctype html>
<html lang="de"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>$title</title>
<style>body{margin:0;min-height:100dvh;background:#060a14;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,Roboto,sans-serif;display:flex;align-items:center;justify-content:center;padding:20px}
.card{width:100%;max-width:420px;background:#0f172a;border:1px solid $color;border-radius:18px;padding:24px;text-align:center}
h1{margin:0 0 10px;color:$color;font-size:21px}p{margin:0;color:#cbd5e1;font-size:14px;line-height:1.5}</style>
</head><body><main class="card"><h1>$title</h1><p>${escapeHtml(msg)}</p>$backHtml</main></body></html>"""
    }

    private fun escapeHtml(input: String): String {
        return input
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
            .replace("'", "&#39;")
    }

    private fun constantTimeEquals(a: String, b: String): Boolean {
        if (a.isEmpty() || b.isEmpty()) return false
        return MessageDigest.isEqual(a.toByteArray(Charsets.UTF_8), b.toByteArray(Charsets.UTF_8))
    }

    private fun generateHexToken(byteCount: Int): String {
        val bytes = ByteArray(byteCount)
        return try {
            random.nextBytes(bytes)
            bytes.joinToString("") { "%02x".format(it) }
        } finally {
            Arrays.fill(bytes, 0.toByte())
        }
    }

    private fun isPrivateLanIpv4(ip: String): Boolean {
        return ip.startsWith("192.168.") ||
            ip.startsWith("10.") ||
            ip.matches(Regex("^172\\.(1[6-9]|2\\d|3[0-1])\\..*"))
    }

    private fun isExcludedInterfaceName(name: String): Boolean {
        val n = name.lowercase()
        val blockedPrefixes = listOf(
            "p2p", "tun", "tap", "wg", "ppp", "rmnet", "ccmni", "wwan",
            "docker", "veth", "br-", "virbr", "dummy", "lo", "ap_br", "swlan"
        )
        return blockedPrefixes.any { n.startsWith(it) }
    }

    private fun isPreferredLanInterfaceName(name: String): Boolean {
        val n = name.lowercase()
        return n.startsWith("eth") || n.startsWith("wlan") || n.startsWith("en")
    }

    private fun findLocalLanIpv4(): String? {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
            var preferredPrivateIp: String? = null
            var otherPrivateIp: String? = null
            while (interfaces.hasMoreElements()) {
                val iface = interfaces.nextElement()
                if (!iface.isUp || iface.isLoopback || iface.isVirtual || iface.isPointToPoint) continue
                val ifName = iface.name ?: ""
                if (isExcludedInterfaceName(ifName)) continue
                val isPreferred = isPreferredLanInterfaceName(ifName)
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress && !addr.isLinkLocalAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (ip.startsWith("169.254.")) continue
                        if (!isPrivateLanIpv4(ip)) continue
                        if (isPreferred) {
                            // Ethernet vor WLAN bevorzugen, ansonsten ersten Treffer behalten
                            if (preferredPrivateIp == null || ifName.lowercase().startsWith("eth")) {
                                preferredPrivateIp = ip
                            }
                        } else if (otherPrivateIp == null) {
                            otherPrivateIp = ip
                        }
                    }
                }
            }
            preferredPrivateIp ?: otherPrivateIp
        } catch (_e: Exception) {
            null
        }
    }

    companion object {
        private const val MAX_HEADER_BYTES = 8192
        private const val MAX_BODY_BYTES = 4096

        fun generateQrBitmap(content: String, sizePx: Int = 360): Bitmap? {
            return try {
                val hints = mapOf(
                    EncodeHintType.MARGIN to 1,
                    EncodeHintType.CHARACTER_SET to "UTF-8"
                )
                val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, sizePx, sizePx, hints)
                val pixels = IntArray(sizePx * sizePx)
                for (y in 0 until sizePx) {
                    val rowOffset = y * sizePx
                    for (x in 0 until sizePx) {
                        pixels[rowOffset + x] = if (matrix.get(x, y)) Color.BLACK else Color.WHITE
                    }
                }
                val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.RGB_565)
                bmp.setPixels(pixels, 0, sizePx, 0, 0, sizePx, sizePx)
                bmp
            } catch (_e: Exception) {
                null
            }
        }
    }
}
