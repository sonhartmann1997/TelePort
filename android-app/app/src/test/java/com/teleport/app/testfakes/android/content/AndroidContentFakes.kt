package com.teleport.app.testfakes.android.content

import android.content.ClipData
import android.content.Context
import android.graphics.Rect

class ComponentName(
    private val pkg: String,
    private val cls: String
) {
    fun getPackageName(): String = pkg
    fun getClassName(): String = cls

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is ComponentName) return false
        return pkg == other.pkg && cls == other.cls
    }

    override fun hashCode(): Int = 31 * pkg.hashCode() + cls.hashCode()

    override fun toString(): String = "ComponentName{$pkg/$cls}"
}

open class Intent {
    companion object {
        const val FLAG_GRANT_READ_URI_PERMISSION: Int = 0x00000001
        const val FLAG_GRANT_WRITE_URI_PERMISSION: Int = 0x00000002
        const val FLAG_GRANT_PERSISTABLE_URI_PERMISSION: Int = 0x00000040
        const val FLAG_GRANT_PREFIX_URI_PERMISSION: Int = 0x00000080
        const val FLAG_ACTIVITY_NEW_TASK: Int = 0x10000000
    }

    private var actionName: String? = null
    private var flagsValue: Int = 0
    private var packageNameValue: String? = null
    private var componentValue: ComponentName? = null
    private var selectorValue: Intent? = null
    private var clipDataValue: ClipData? = null
    private var sourceBoundsValue: Rect? = null
    private var identifierValue: String? = null
    private val extrasMap = LinkedHashMap<String, Any?>()

    constructor()

    constructor(action: String?) {
        this.actionName = action
    }

    constructor(other: Intent) {
        this.actionName = other.actionName
        this.flagsValue = other.flagsValue
        this.packageNameValue = other.packageNameValue
        this.componentValue = other.componentValue
        this.selectorValue = other.selectorValue?.let { Intent(it) }
        this.clipDataValue = other.clipDataValue
        this.sourceBoundsValue = other.sourceBoundsValue
        this.identifierValue = other.identifierValue
        this.extrasMap.putAll(other.extrasMap)
    }

    constructor(context: Context, cls: Class<*>) {
        this.packageNameValue = context.packageName
        this.componentValue = ComponentName(context.packageName, cls.name)
    }

    fun getAction(): String? = actionName

    fun setAction(action: String?): Intent {
        this.actionName = action
        return this
    }

    fun getFlags(): Int = flagsValue

    fun setFlags(flags: Int): Intent {
        this.flagsValue = flags
        return this
    }

    fun addFlags(flags: Int): Intent {
        this.flagsValue = this.flagsValue or flags
        return this
    }

    fun getPackage(): String? = packageNameValue

    fun setPackage(packageName: String?): Intent {
        this.packageNameValue = packageName
        return this
    }

    fun getComponent(): ComponentName? = componentValue

    fun setComponent(component: ComponentName?): Intent {
        this.componentValue = component
        return this
    }

    fun getSelector(): Intent? = selectorValue

    fun setSelector(selector: Intent?) {
        this.selectorValue = selector
    }

    fun getClipData(): ClipData? = clipDataValue

    fun setClipData(clip: ClipData?) {
        this.clipDataValue = clip
    }

    fun getSourceBounds(): Rect? = sourceBoundsValue

    fun setSourceBounds(r: Rect?) {
        this.sourceBoundsValue = r
    }

    fun getIdentifier(): String? = identifierValue

    fun setIdentifier(identifier: String?): Intent {
        this.identifierValue = identifier
        return this
    }

    fun putExtra(name: String, value: Long): Intent {
        extrasMap[name] = value
        return this
    }

    fun putExtra(name: String, value: Int): Intent {
        extrasMap[name] = value
        return this
    }

    fun putExtra(name: String, value: String?): Intent {
        extrasMap[name] = value
        return this
    }

    fun getLongExtra(name: String, defaultValue: Long): Long {
        return (extrasMap[name] as? Long) ?: defaultValue
    }

    fun getIntExtra(name: String, defaultValue: Int): Int {
        return (extrasMap[name] as? Int) ?: defaultValue
    }

    fun getStringExtra(name: String): String? {
        return extrasMap[name] as? String
    }

    fun filterEquals(other: Intent?): Boolean {
        if (other == null) return false
        return actionName == other.actionName &&
            packageNameValue == other.packageNameValue &&
            componentValue == other.componentValue
    }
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
