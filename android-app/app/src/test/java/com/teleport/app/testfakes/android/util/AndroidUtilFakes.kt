package com.teleport.app.testfakes.android.util

import java.io.Closeable
import java.io.IOException
import java.io.Reader

enum class JsonToken {
    BEGIN_ARRAY,
    END_ARRAY,
    BEGIN_OBJECT,
    END_OBJECT,
    NAME,
    STRING,
    NUMBER,
    BOOLEAN,
    NULL,
    END_DOCUMENT
}

/**
 * Minimal RFC 8259 streaming `android.util.JsonReader` fake for `IsolatedAndroidTestRuntime` JVM tests.
 */
class JsonReader(private val input: Reader) : Closeable {
    private companion object {
        const val SCOPE_EMPTY_DOCUMENT = 0
        const val SCOPE_NONEMPTY_DOCUMENT = 1
        const val SCOPE_EMPTY_ARRAY = 2
        const val SCOPE_NONEMPTY_ARRAY = 3
        const val SCOPE_EMPTY_OBJECT = 4
        const val SCOPE_DANGLING_NAME = 5
        const val SCOPE_NONEMPTY_OBJECT = 6
    }

    private val stack = IntArray(64)
    private var stackSize = 0
    private var peeked: JsonToken? = null
    private var peekedString: String? = null
    private var peekedBoolean: Boolean = false
    private var pushbackChar: Int = -2 // -2 = none, -1 = EOF

    init {
        pushScope(SCOPE_EMPTY_DOCUMENT)
    }

    private fun pushScope(scope: Int) {
        if (stackSize >= stack.size) {
            throw IOException("JsonReader nesting limit exceeded")
        }
        stack[stackSize++] = scope
    }

    private fun readChar(): Int {
        if (pushbackChar != -2) {
            val c = pushbackChar
            pushbackChar = -2
            return c
        }
        return input.read()
    }

    private fun unreadChar(ch: Int) {
        pushbackChar = ch
    }

    private fun nextNonWhitespace(throwOnEof: Boolean): Int {
        while (true) {
            val c = readChar()
            if (c == -1) {
                if (throwOnEof) throw IOException("Unexpected end of JSON input")
                return -1
            }
            if (c == ' '.code || c == '\t'.code || c == '\r'.code || c == '\n'.code) {
                continue
            }
            return c
        }
    }

    private fun doPeek(): JsonToken {
        val peekStack = stack[stackSize - 1]
        when (peekStack) {
            SCOPE_EMPTY_ARRAY -> {
                stack[stackSize - 1] = SCOPE_NONEMPTY_ARRAY
            }
            SCOPE_NONEMPTY_ARRAY -> {
                val c = nextNonWhitespace(true)
                when (c) {
                    ']'.code -> return JsonToken.END_ARRAY.also { peeked = it }
                    ','.code -> { /* continue to next element */ }
                    else -> throw IOException("Unterminated array in JSON")
                }
            }
            SCOPE_EMPTY_OBJECT, SCOPE_NONEMPTY_OBJECT -> {
                stack[stackSize - 1] = SCOPE_DANGLING_NAME
                if (peekStack == SCOPE_NONEMPTY_OBJECT) {
                    val c = nextNonWhitespace(true)
                    when (c) {
                        '}'.code -> return JsonToken.END_OBJECT.also { peeked = it }
                        ','.code -> { /* continue to next name */ }
                        else -> throw IOException("Unterminated object in JSON")
                    }
                }
                val c = nextNonWhitespace(true)
                return when (c) {
                    '"'.code -> {
                        peekedString = readQuotedString()
                        JsonToken.NAME.also { peeked = it }
                    }
                    '}'.code -> {
                        if (peekStack != SCOPE_NONEMPTY_OBJECT) {
                            JsonToken.END_OBJECT.also { peeked = it }
                        } else {
                            throw IOException("Expected property name before '}'")
                        }
                    }
                    else -> throw IOException("Expected property name in JSON object")
                }
            }
            SCOPE_DANGLING_NAME -> {
                stack[stackSize - 1] = SCOPE_NONEMPTY_OBJECT
                val c = nextNonWhitespace(true)
                if (c != ':'.code) {
                    throw IOException("Expected ':' after property name")
                }
            }
            SCOPE_EMPTY_DOCUMENT -> {
                stack[stackSize - 1] = SCOPE_NONEMPTY_DOCUMENT
            }
            SCOPE_NONEMPTY_DOCUMENT -> {
                val c = nextNonWhitespace(false)
                if (c == -1) {
                    return JsonToken.END_DOCUMENT.also { peeked = it }
                }
                throw IOException("Unexpected trailing character after JSON document: '${c.toChar()}'")
            }
        }

        val c = nextNonWhitespace(peekStack != SCOPE_EMPTY_DOCUMENT)
        if (c == -1) {
            return JsonToken.END_DOCUMENT.also { peeked = it }
        }
        return when (c) {
            ']'.code -> {
                if (peekStack == SCOPE_EMPTY_ARRAY) {
                    JsonToken.END_ARRAY.also { peeked = it }
                } else {
                    throw IOException("Unexpected ']' in JSON")
                }
            }
            '['.code -> JsonToken.BEGIN_ARRAY.also { peeked = it }
            '{'.code -> JsonToken.BEGIN_OBJECT.also { peeked = it }
            '"'.code -> {
                peekedString = readQuotedString()
                JsonToken.STRING.also { peeked = it }
            }
            't'.code -> {
                expectLiteral("rue")
                peekedBoolean = true
                JsonToken.BOOLEAN.also { peeked = it }
            }
            'f'.code -> {
                expectLiteral("alse")
                peekedBoolean = false
                JsonToken.BOOLEAN.also { peeked = it }
            }
            'n'.code -> {
                expectLiteral("ull")
                JsonToken.NULL.also { peeked = it }
            }
            else -> {
                if (c == '-'.code || (c in '0'.code..'9'.code)) {
                    peekedString = readNumberString(c)
                    JsonToken.NUMBER.also { peeked = it }
                } else {
                    throw IOException("Unexpected token starting with '${c.toChar()}'")
                }
            }
        }
    }

    private fun expectLiteral(rest: String) {
        for (ch in rest) {
            val c = readChar()
            if (c != ch.code) {
                throw IOException("Invalid JSON literal")
            }
        }
    }

    private fun readQuotedString(): String {
        val sb = StringBuilder()
        while (true) {
            val c = readChar()
            if (c == -1) throw IOException("Unterminated JSON string")
            when (c) {
                '"'.code -> return sb.toString()
                '\\'.code -> {
                    val esc = readChar()
                    if (esc == -1) throw IOException("Unterminated escape in JSON string")
                    when (esc) {
                        '"'.code -> sb.append('"')
                        '\\'.code -> sb.append('\\')
                        '/'.code -> sb.append('/')
                        'b'.code -> sb.append('\b')
                        'f'.code -> sb.append('\u000C')
                        'n'.code -> sb.append('\n')
                        'r'.code -> sb.append('\r')
                        't'.code -> sb.append('\t')
                        'u'.code -> {
                            val hex = CharArray(4)
                            for (i in 0 until 4) {
                                val hc = readChar()
                                if (hc == -1) throw IOException("Truncated unicode escape in JSON string")
                                hex[i] = hc.toChar()
                            }
                            val codePoint = String(hex).toIntOrNull(16)
                                ?: throw IOException("Invalid unicode escape in JSON string")
                            sb.append(codePoint.toChar())
                        }
                        else -> throw IOException("Invalid escape '\\${esc.toChar()}' in JSON string")
                    }
                }
                else -> {
                    if (c < 0x20) throw IOException("Unescaped control character in JSON string")
                    sb.append(c.toChar())
                }
            }
        }
    }

    private fun readNumberString(firstChar: Int): String {
        val sb = StringBuilder()
        sb.append(firstChar.toChar())
        while (true) {
            val c = readChar()
            if (c == -1) break
            val ch = c.toChar()
            if (ch in '0'..'9' || ch == '.' || ch == 'e' || ch == 'E' || ch == '+' || ch == '-') {
                sb.append(ch)
            } else {
                unreadChar(c)
                break
            }
        }
        val numStr = sb.toString()
        if (numStr.toDoubleOrNull() == null) {
            throw IOException("Malformed JSON number: $numStr")
        }
        return numStr
    }

    fun peek(): JsonToken {
        return peeked ?: doPeek()
    }

    fun hasNext(): Boolean {
        val p = peek()
        return p != JsonToken.END_OBJECT && p != JsonToken.END_ARRAY && p != JsonToken.END_DOCUMENT
    }

    fun beginArray() {
        val p = peek()
        if (p != JsonToken.BEGIN_ARRAY) throw IllegalStateException("Expected BEGIN_ARRAY but was $p")
        pushScope(SCOPE_EMPTY_ARRAY)
        peeked = null
    }

    fun endArray() {
        val p = peek()
        if (p != JsonToken.END_ARRAY) throw IllegalStateException("Expected END_ARRAY but was $p")
        stackSize--
        peeked = null
    }

    fun beginObject() {
        val p = peek()
        if (p != JsonToken.BEGIN_OBJECT) throw IllegalStateException("Expected BEGIN_OBJECT but was $p")
        pushScope(SCOPE_EMPTY_OBJECT)
        peeked = null
    }

    fun endObject() {
        val p = peek()
        if (p != JsonToken.END_OBJECT) throw IllegalStateException("Expected END_OBJECT but was $p")
        stackSize--
        peeked = null
    }

    fun nextName(): String {
        val p = peek()
        if (p != JsonToken.NAME) throw IllegalStateException("Expected NAME but was $p")
        val result = peekedString ?: ""
        peeked = null
        peekedString = null
        return result
    }

    fun nextString(): String {
        val p = peek()
        if (p != JsonToken.STRING && p != JsonToken.NUMBER) {
            throw IllegalStateException("Expected STRING or NUMBER but was $p")
        }
        val result = peekedString ?: ""
        peeked = null
        peekedString = null
        return result
    }

    fun nextBoolean(): Boolean {
        val p = peek()
        if (p != JsonToken.BOOLEAN) throw IllegalStateException("Expected BOOLEAN but was $p")
        val result = peekedBoolean
        peeked = null
        return result
    }

    fun nextNull() {
        val p = peek()
        if (p != JsonToken.NULL) throw IllegalStateException("Expected NULL but was $p")
        peeked = null
    }

    fun skipValue() {
        var count = 0
        do {
            when (val p = peek()) {
                JsonToken.BEGIN_ARRAY -> {
                    beginArray()
                    count++
                }
                JsonToken.BEGIN_OBJECT -> {
                    beginObject()
                    count++
                }
                JsonToken.END_ARRAY -> {
                    endArray()
                    count--
                }
                JsonToken.END_OBJECT -> {
                    endObject()
                    count--
                }
                JsonToken.NAME -> {
                    nextName()
                }
                JsonToken.STRING, JsonToken.NUMBER -> {
                    nextString()
                }
                JsonToken.BOOLEAN -> {
                    nextBoolean()
                }
                JsonToken.NULL -> {
                    nextNull()
                }
                JsonToken.END_DOCUMENT -> {
                    return
                }
            }
        } while (count != 0)
    }

    override fun close() {
        peeked = null
        peekedString = null
        input.close()
    }
}
