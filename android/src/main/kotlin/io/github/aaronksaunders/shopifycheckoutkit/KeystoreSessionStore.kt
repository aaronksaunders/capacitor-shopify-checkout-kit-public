package io.github.aaronksaunders.shopifycheckoutkit

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * [CustomerSessionStore] that encrypts each blob with AES-256-GCM under a key kept in the Android
 * Keystore (never exported), and saves `base64(iv + ciphertext)` in a private SharedPreferences file.
 *
 * A blob that no longer decrypts (key lost after a backup restore to another device, or a cleared
 * Keystore) reads as absent, so the customer simply signs in again. [save] does not catch: a Keystore
 * or cipher failure throws, and [CustomerAccount] handles it by keeping the session in memory only and
 * logging the exception class. The preferences file should be excluded from backups by apps that use Auto Backup; see "Customer sign-in" in docs/GUIDE.md.
 */
internal class KeystoreSessionStore(context: Context) : CustomerSessionStore {
    /** Private preferences holding the encrypted blobs. */
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    /** See [CustomerSessionStore.load]. */
    override fun load(key: String): String? {
        val stored = prefs.getString(key, null) ?: return null
        return runCatching {
            val bytes = Base64.getDecoder().decode(stored)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, bytes, 0, IV_SIZE))
            String(cipher.doFinal(bytes, IV_SIZE, bytes.size - IV_SIZE), Charsets.UTF_8)
        }.getOrNull()
    }

    /**
     * See [CustomerSessionStore.save]. Throws when the Keystore key or the cipher fails, or when the write
     * does not reach disk. The write is synchronous (`commit`, not `apply`): a refresh rotates the refresh
     * token, so a session lost to a process ending right after `apply` would leave the dead old token behind.
     * Callers run on the customer executor, never the main thread.
     */
    override fun save(key: String, value: String) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val sealed = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        check(prefs.edit().putString(key, Base64.getEncoder().encodeToString(sealed)).commit()) { "write failed" }
    }

    /**
     * See [CustomerSessionStore.delete]. Synchronous (`commit`) so a sign-out is on disk before it resolves, and
     * throws when the write does not reach disk.
     */
    override fun delete(key: String) {
        check(prefs.edit().remove(key).commit()) { "delete failed" }
    }

    /** The Keystore key, created on first use. */
    private fun secretKey(): SecretKey {
        val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    /** Names used by the store. */
    private companion object {
        /** SharedPreferences file name. */
        const val PREFS_NAME = "io.github.aaronksaunders.shopifycheckoutkit.customer-session"
        /** Android Keystore provider. */
        const val KEYSTORE = "AndroidKeyStore"
        /** Alias of the AES key. */
        const val KEY_ALIAS = "io.github.aaronksaunders.shopifycheckoutkit.customer-session"
        /** Cipher transformation. */
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        /** GCM IV length chosen by the Keystore, in bytes. */
        const val IV_SIZE = 12
    }
}
