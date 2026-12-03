package org.silo.tablet

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 플랫폼 창구 vault (app/lib/platform.js): 이 기기에 저장한 로그인 목록(글 한 덩어리)을 안전하게 둔다.
 * 안드로이드 Keystore 안에서 만든 AES-256 키(밖으로 꺼낼 수 없음)로 AES-GCM 암호화해 앱 데이터 폴더의 vault.bin 에 쓴다.
 * 파일을 다른 기기로 옮기거나 백업에서 되살려도 그 키가 없으니 풀리지 않는다 (그러면 빈 목록).
 */
class Vault(dir: File) {
    private val file = File(dir, "vault.bin")
    private val alias = "silo_vault"

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return gen.generateKey()
    }

    /** 저장한 글 (없거나 풀 수 없으면 null) */
    fun get(): String? {
        if (!file.exists()) return null
        return try {
            val raw = Base64.decode(file.readText(), Base64.NO_WRAP)
            val iv = raw.copyOfRange(0, 12)
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
            String(c.doFinal(raw.copyOfRange(12, raw.size)), Charsets.UTF_8)
        } catch (_: Exception) { null }
    }

    fun set(text: String) {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        val out = c.iv + c.doFinal(text.toByteArray(Charsets.UTF_8))
        val tmp = File(file.parentFile, "vault.bin.tmp")
        tmp.writeText(Base64.encodeToString(out, Base64.NO_WRAP))
        if (!tmp.renameTo(file)) { file.delete(); tmp.renameTo(file) }
    }
}
