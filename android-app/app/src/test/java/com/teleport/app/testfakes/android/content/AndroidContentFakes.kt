package com.teleport.app.testfakes.android.content

open class Intent {
    private val actionName: String?

    constructor() {
        this.actionName = null
    }

    constructor(action: String?) {
        this.actionName = action
    }

    fun getAction(): String? = actionName
}

class ContentValues {
    private val values = LinkedHashMap<String, Any?>()

    constructor()

    constructor(from: ContentValues) {
        values.putAll(from.values)
    }

    fun put(key: String, value: String?) {
        values[key] = value
    }

    fun put(key: String, value: Byte?) {
        values[key] = value
    }

    fun put(key: String, value: Short?) {
        values[key] = value
    }

    fun put(key: String, value: Int?) {
        values[key] = value
    }

    fun put(key: String, value: Long?) {
        values[key] = value
    }

    fun put(key: String, value: Float?) {
        values[key] = value
    }

    fun put(key: String, value: Double?) {
        values[key] = value
    }

    fun put(key: String, value: Boolean?) {
        values[key] = value
    }

    fun put(key: String, value: ByteArray?) {
        values[key] = value
    }

    fun putNull(key: String) {
        values[key] = null
    }

    fun get(key: String): Any? = values[key]

    fun getAsString(key: String): String? = values[key]?.toString()

    fun getAsLong(key: String): Long? = when (val v = values[key]) {
        is Number -> v.toLong()
        is String -> v.toLongOrNull()
        else -> null
    }

    fun getAsInteger(key: String): Int? = when (val v = values[key]) {
        is Number -> v.toInt()
        is String -> v.toIntOrNull()
        else -> null
    }

    fun getAsDouble(key: String): Double? = when (val v = values[key]) {
        is Number -> v.toDouble()
        is String -> v.toDoubleOrNull()
        else -> null
    }

    fun containsKey(key: String): Boolean = values.containsKey(key)

    fun keySet(): Set<String> = values.keys

    fun size(): Int = values.size

    fun snapshotMap(): Map<String, Any?> = LinkedHashMap(values)
}
