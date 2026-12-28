package com.teleport.app.testfakes.org.json

class JSONException : Exception {
    constructor(message: String?) : super(message)
    constructor(cause: Throwable?) : super(cause)
    constructor(message: String?, cause: Throwable?) : super(message, cause)
}

class JSONObject {
    private val map = LinkedHashMap<String, Any?>()

    companion object {
        @JvmField
        val NULL: Any = object {
            override fun equals(other: Any?): Boolean = other == null || other === this
            override fun hashCode(): Int = 0
            override fun toString(): String = "null"
        }

        internal fun appendEscapedString(sb: StringBuilder, s: String) {
            sb.append('"')
            for (ch in s) {
                when (ch) {
                    '"' -> sb.append("\\\"")
                    '\\' -> sb.append("\\\\")
                    '\b' -> sb.append("\\b")
                    '\u000C' -> sb.append("\\f")
                    '\n' -> sb.append("\\n")
                    '\r' -> sb.append("\\r")
                    '\t' -> sb.append("\\t")
                    else -> {
                        if (ch.code < 0x20) {
                            sb.append(String.format("\\u%04x", ch.code))
                        } else {
                            sb.append(ch)
                        }
                    }
                }
            }
            sb.append('"')
        }

        internal fun appendValue(sb: StringBuilder, value: Any?) {
            when (value) {
                null, NULL -> sb.append("null")
                is JSONObject -> sb.append(value.toString())
                is JSONArray -> sb.append(value.toString())
                is String -> appendEscapedString(sb, value)
                is Boolean -> sb.append(if (value) "true" else "false")
                is Number -> sb.append(value.toString())
                else -> appendEscapedString(sb, value.toString())
            }
        }
    }

    constructor()

    constructor(json: String) {
        val parsed = SimpleJsonParser(json).parseRoot()
        if (parsed !is JSONObject) {
            throw JSONException("Value is not a JSONObject")
        }
        map.putAll(parsed.map)
    }

    internal constructor(entries: LinkedHashMap<String, Any?>) {
        map.putAll(entries)
    }

    fun put(name: String, value: Boolean): JSONObject {
        map[name] = value
        return this
    }

    fun put(name: String, value: Double): JSONObject {
        if (value.isNaN() || value.isInfinite()) {
            throw JSONException("Forbidden numeric value: $value")
        }
        map[name] = value
        return this
    }

    fun put(name: String, value: Int): JSONObject {
        map[name] = value
        return this
    }

    fun put(name: String, value: Long): JSONObject {
        map[name] = value
        return this
    }

    fun put(name: String, value: Any?): JSONObject {
        if (value == null) {
            map.remove(name)
        } else {
            map[name] = value
        }
        return this
    }

    fun has(name: String): Boolean = map.containsKey(name)

    fun isNull(name: String): Boolean {
        val v = map[name]
        return v == null || v === NULL
    }

    fun opt(name: String): Any? = map[name]

    fun get(name: String): Any {
        return map[name] ?: throw JSONException("No value for $name")
    }

    fun getString(name: String): String {
        val v = get(name)
        if (v === NULL) throw JSONException("Value at $name is null")
        return v.toString()
    }

    fun optString(name: String): String = optString(name, "")

    fun optString(name: String, fallback: String?): String {
        val v = map[name]
        if (v == null || v === NULL) return fallback ?: ""
        return v.toString()
    }

    fun optInt(name: String): Int = optInt(name, 0)

    fun optInt(name: String, fallback: Int): Int {
        val v = map[name] ?: return fallback
        if (v === NULL) return fallback
        return when (v) {
            is Number -> v.toInt()
            is String -> v.trim().toDoubleOrNull()?.toInt() ?: fallback
            else -> fallback
        }
    }

    fun optLong(name: String): Long = optLong(name, 0L)

    fun optLong(name: String, fallback: Long): Long {
        val v = map[name] ?: return fallback
        if (v === NULL) return fallback
        return when (v) {
            is Number -> v.toLong()
            is String -> v.trim().toLongOrNull() ?: v.trim().toDoubleOrNull()?.toLong() ?: fallback
            else -> fallback
        }
    }

    fun optDouble(name: String): Double = optDouble(name, Double.NaN)

    fun optDouble(name: String, fallback: Double): Double {
        val v = map[name] ?: return fallback
        if (v === NULL) return fallback
        return when (v) {
            is Number -> v.toDouble()
            is String -> v.trim().toDoubleOrNull() ?: fallback
            else -> fallback
        }
    }

    fun optBoolean(name: String): Boolean = optBoolean(name, false)

    fun optBoolean(name: String, fallback: Boolean): Boolean {
        val v = map[name] ?: return fallback
        if (v === NULL) return fallback
        return when (v) {
            is Boolean -> v
            is String -> when {
                v.equals("true", ignoreCase = true) -> true
                v.equals("false", ignoreCase = true) -> false
                else -> fallback
            }
            else -> fallback
        }
    }

    fun optJSONObject(name: String): JSONObject? = map[name] as? JSONObject

    fun optJSONArray(name: String): JSONArray? = map[name] as? JSONArray

    fun keys(): Iterator<String> = map.keys.iterator()

    fun length(): Int = map.size

    override fun toString(): String {
        val sb = StringBuilder()
        sb.append('{')
        var first = true
        for ((k, v) in map) {
            if (!first) sb.append(',')
            first = false
            appendEscapedString(sb, k)
            sb.append(':')
            appendValue(sb, v)
        }
        sb.append('}')
        return sb.toString()
    }
}

class JSONArray {
    private val list = ArrayList<Any?>()

    constructor()

    constructor(json: String) {
        val parsed = SimpleJsonParser(json).parseRoot()
        if (parsed !is JSONArray) {
            throw JSONException("Value is not a JSONArray")
        }
        list.addAll(parsed.list)
    }

    internal constructor(items: List<Any?>) {
        list.addAll(items)
    }

    fun put(value: Boolean): JSONArray {
        list.add(value)
        return this
    }

    fun put(value: Double): JSONArray {
        if (value.isNaN() || value.isInfinite()) {
            throw JSONException("Forbidden numeric value: $value")
        }
        list.add(value)
        return this
    }

    fun put(value: Int): JSONArray {
        list.add(value)
        return this
    }

    fun put(value: Long): JSONArray {
        list.add(value)
        return this
    }

    fun put(value: Any?): JSONArray {
        list.add(value ?: JSONObject.NULL)
        return this
    }

    fun length(): Int = list.size

    fun opt(index: Int): Any? {
        if (index < 0 || index >= list.size) return null
        return list[index]
    }

    fun isNull(index: Int): Boolean {
        val v = opt(index)
        return v == null || v === JSONObject.NULL
    }

    fun optJSONObject(index: Int): JSONObject? = opt(index) as? JSONObject

    fun optJSONArray(index: Int): JSONArray? = opt(index) as? JSONArray

    fun optString(index: Int): String = optString(index, "")

    fun optString(index: Int, fallback: String?): String {
        val v = opt(index)
        if (v == null || v === JSONObject.NULL) return fallback ?: ""
        return v.toString()
    }

    fun optInt(index: Int): Int = optInt(index, 0)

    fun optInt(index: Int, fallback: Int): Int {
        val v = opt(index) ?: return fallback
        if (v === JSONObject.NULL) return fallback
        return when (v) {
            is Number -> v.toInt()
            is String -> v.trim().toIntOrNull() ?: fallback
            else -> fallback
        }
    }

    fun optLong(index: Int): Long = optLong(index, 0L)

    fun optLong(index: Int, fallback: Long): Long {
        val v = opt(index) ?: return fallback
        if (v === JSONObject.NULL) return fallback
        return when (v) {
            is Number -> v.toLong()
            is String -> v.trim().toLongOrNull() ?: fallback
            else -> fallback
        }
    }

    override fun toString(): String {
        val sb = StringBuilder()
        sb.append('[')
        for (i in list.indices) {
            if (i > 0) sb.append(',')
            JSONObject.appendValue(sb, list[i])
        }
        sb.append(']')
        return sb.toString()
    }
}

internal class SimpleJsonParser(private val src: String) {
    private var pos = 0

    fun parseRoot(): Any? {
        skipWs()
        if (pos >= src.length) throw JSONException("Empty JSON input")
        val value = parseValue()
        skipWs()
        if (pos != src.length) {
            throw JSONException("Unexpected trailing characters at position $pos")
        }
        return value
    }

    private fun skipWs() {
        while (pos < src.length && src[pos] in charArrayOf(' ', '\t', '\r', '\n')) {
            pos++
        }
    }

    private fun parseValue(): Any? {
        skipWs()
        if (pos >= src.length) throw JSONException("Unexpected end of JSON input")
        return when (src[pos]) {
            '{' -> parseObject()
            '[' -> parseArray()
            '"' -> parseString()
            't' -> parseLiteral("true", true)
            'f' -> parseLiteral("false", false)
            'n' -> parseLiteral("null", JSONObject.NULL)
            '-', in '0'..'9' -> parseNumber()
            else -> throw JSONException("Unexpected character '${src[pos]}' at position $pos")
        }
    }

    private fun parseObject(): JSONObject {
        expect('{')
        val entries = LinkedHashMap<String, Any?>()
        skipWs()
        if (pos < src.length && src[pos] == '}') {
            pos++
            return JSONObject(entries)
        }
        while (true) {
            skipWs()
            if (pos >= src.length || src[pos] != '"') {
                throw JSONException("Expected string key at position $pos")
            }
            val key = parseString()
            skipWs()
            expect(':')
            val value = parseValue()
            entries[key] = value
            skipWs()
            if (pos >= src.length) throw JSONException("Unterminated JSON object")
            when (src[pos]) {
                ',' -> pos++
                '}' -> {
                    pos++
                    return JSONObject(entries)
                }
                else -> throw JSONException("Expected ',' or '}' at position $pos")
            }
        }
    }

    private fun parseArray(): JSONArray {
        expect('[')
        val items = ArrayList<Any?>()
        skipWs()
        if (pos < src.length && src[pos] == ']') {
            pos++
            return JSONArray(items)
        }
        while (true) {
            items.add(parseValue())
            skipWs()
            if (pos >= src.length) throw JSONException("Unterminated JSON array")
            when (src[pos]) {
                ',' -> pos++
                ']' -> {
                    pos++
                    return JSONArray(items)
                }
                else -> throw JSONException("Expected ',' or ']' at position $pos")
            }
        }
    }

    private fun parseString(): String {
        expect('"')
        val sb = StringBuilder()
        while (pos < src.length) {
            val ch = src[pos++]
            when (ch) {
                '"' -> return sb.toString()
                '\\' -> {
                    if (pos >= src.length) throw JSONException("Unterminated escape sequence")
                    when (val esc = src[pos++]) {
                        '"' -> sb.append('"')
                        '\\' -> sb.append('\\')
                        '/' -> sb.append('/')
                        'b' -> sb.append('\b')
                        'f' -> sb.append('\u000C')
                        'n' -> sb.append('\n')
                        'r' -> sb.append('\r')
                        't' -> sb.append('\t')
                        'u' -> {
                            if (pos + 4 > src.length) throw JSONException("Incomplete \\u escape")
                            val hex = src.substring(pos, pos + 4)
                            pos += 4
                            val code = hex.toIntOrNull(16)
                                ?: throw JSONException("Invalid unicode escape \\u$hex")
                            sb.append(code.toChar())
                        }
                        else -> throw JSONException("Invalid escape \\$esc")
                    }
                }
                else -> {
                    if (ch.code < 0x20) throw JSONException("Unescaped control character in string")
                    sb.append(ch)
                }
            }
        }
        throw JSONException("Unterminated string literal")
    }

    private fun parseLiteral(expected: String, result: Any): Any {
        if (!src.startsWith(expected, pos)) {
            throw JSONException("Expected '$expected' at position $pos")
        }
        pos += expected.length
        return result
    }

    private fun parseNumber(): Number {
        val start = pos
        if (src[pos] == '-') pos++
        if (pos >= src.length || src[pos] !in '0'..'9') {
            throw JSONException("Invalid number at position $start")
        }
        if (src[pos] == '0') {
            pos++
        } else {
            while (pos < src.length && src[pos] in '0'..'9') pos++
        }
        var isFloat = false
        if (pos < src.length && src[pos] == '.') {
            isFloat = true
            pos++
            if (pos >= src.length || src[pos] !in '0'..'9') {
                throw JSONException("Invalid fractional number at position $start")
            }
            while (pos < src.length && src[pos] in '0'..'9') pos++
        }
        if (pos < src.length && (src[pos] == 'e' || src[pos] == 'E')) {
            isFloat = true
            pos++
            if (pos < src.length && (src[pos] == '+' || src[pos] == '-')) pos++
            if (pos >= src.length || src[pos] !in '0'..'9') {
                throw JSONException("Invalid exponent at position $start")
            }
            while (pos < src.length && src[pos] in '0'..'9') pos++
        }
        val token = src.substring(start, pos)
        if (isFloat) {
            return token.toDoubleOrNull() ?: throw JSONException("Invalid double: $token")
        }
        val asLong = token.toLongOrNull()
        if (asLong != null) {
            return if (asLong in Int.MIN_VALUE..Int.MAX_VALUE) asLong.toInt() else asLong
        }
        return token.toDoubleOrNull() ?: throw JSONException("Invalid number: $token")
    }

    private fun expect(expected: Char) {
        if (pos >= src.length || src[pos] != expected) {
            throw JSONException("Expected '$expected' at position $pos")
        }
        pos++
    }
}
