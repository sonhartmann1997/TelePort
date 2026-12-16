package com.teleport.app.testfakes.android.security.keystore

import java.security.InvalidKeyException
import java.security.spec.AlgorithmParameterSpec

object KeyProperties {
    const val KEY_ALGORITHM_AES: String = "AES"
    const val PURPOSE_ENCRYPT: Int = 1
    const val PURPOSE_DECRYPT: Int = 2
    const val BLOCK_MODE_GCM: String = "GCM"
    const val ENCRYPTION_PADDING_NONE: String = "NoPadding"
}

class KeyPermanentlyInvalidatedException : InvalidKeyException {
    constructor() : super()
    constructor(message: String?) : super(message)
    constructor(message: String?, cause: Throwable?) : super(message, cause)
}

class KeyGenParameterSpec private constructor(
    private val keystoreAlias: String,
    private val purposes: Int,
    private val keySize: Int,
    private val blockModes: Array<String>,
    private val encryptionPaddings: Array<String>,
    private val randomizedEncryptionRequired: Boolean,
    private val userAuthenticationRequired: Boolean
) : AlgorithmParameterSpec {

    fun getKeystoreAlias(): String = keystoreAlias
    fun getPurposes(): Int = purposes
    fun getKeySize(): Int = keySize
    fun getBlockModes(): Array<String> = blockModes.copyOf()
    fun getEncryptionPaddings(): Array<String> = encryptionPaddings.copyOf()
    fun isRandomizedEncryptionRequired(): Boolean = randomizedEncryptionRequired
    fun isUserAuthenticationRequired(): Boolean = userAuthenticationRequired

    class Builder(
        private val keystoreAlias: String,
        private val purposes: Int
    ) {
        private var keySize: Int = 256
        private var blockModes: Array<String> = emptyArray()
        private var encryptionPaddings: Array<String> = emptyArray()
        private var randomizedEncryptionRequired: Boolean = true
        private var userAuthenticationRequired: Boolean = false

        fun setBlockModes(vararg blockModes: String): Builder {
            this.blockModes = arrayOf(*blockModes)
            return this
        }

        fun setEncryptionPaddings(vararg paddings: String): Builder {
            this.encryptionPaddings = arrayOf(*paddings)
            return this
        }

        fun setKeySize(keySize: Int): Builder {
            this.keySize = keySize
            return this
        }

        fun setRandomizedEncryptionRequired(required: Boolean): Builder {
            this.randomizedEncryptionRequired = required
            return this
        }

        fun setUserAuthenticationRequired(required: Boolean): Builder {
            this.userAuthenticationRequired = required
            return this
        }

        fun build(): KeyGenParameterSpec {
            return KeyGenParameterSpec(
                keystoreAlias = keystoreAlias,
                purposes = purposes,
                keySize = keySize,
                blockModes = blockModes,
                encryptionPaddings = encryptionPaddings,
                randomizedEncryptionRequired = randomizedEncryptionRequired,
                userAuthenticationRequired = userAuthenticationRequired
            )
        }
    }
}
