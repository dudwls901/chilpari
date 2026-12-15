package kr.chilpari.board.settings

import android.content.Context
import android.content.pm.ApplicationInfo
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * Android Keystore의 AES 키(앱 밖으로 꺼낼 수 없는 키). 없으면 만든다.
 * 기기에서만 시험할 수 있다(JVM에는 AndroidKeyStore가 없다). 실패는 [CryptoException]으로만 알린다.
 */
class KeystoreKeyProvider(private val alias: String = DEFAULT_ALIAS) : KeyProvider {
    override fun key(): SecretKey {
        try {
            val ks = KeyStore.getInstance(PROVIDER).apply { load(null) }
            (ks.getKey(alias, null) as? SecretKey)?.let { return it }
            val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
            gen.init(
                KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .setRandomizedEncryptionRequired(true)
                    .build(),
            )
            return gen.generateKey()
        } catch (e: GeneralSecurityException) {
            throw CryptoException()
        } catch (e: IOException) {
            throw CryptoException()
        } catch (e: RuntimeException) {
            throw CryptoException()
        }
    }

    companion object {
        private const val PROVIDER = "AndroidKeyStore"
        const val DEFAULT_ALIAS = "chilpari_settings_v1"
    }
}

/** 앱 전용 폴더의 파일 한 개. 임시 파일에 쓰고 이름을 바꿔 반쯤 쓴 상태가 남지 않게 한다. */
class FileBlobStore(private val file: File) : BlobStore {
    override fun read(): ByteArray? = if (file.exists()) file.readBytes() else null

    override fun write(data: ByteArray) {
        file.parentFile?.mkdirs()
        val tmp = File(file.path + ".tmp")
        tmp.writeBytes(data)
        if (!tmp.renameTo(file)) {
            tmp.delete()
            throw IOException()
        }
    }

    override fun delete() {
        if (file.exists() && !file.delete()) throw IOException()
    }
}

/** 실제 기기용 조립. 파일은 `filesDir`(백업에서 제외됨) 아래에 둔다. */
object SettingsStores {
    fun create(context: Context): SettingsStore {
        val dir = File(context.filesDir, "settings")
        return SettingsStore(
            AesGcmCipher(KeystoreKeyProvider()),
            FileBlobStore(File(dir, "connection.bin")),
            FileBlobStore(File(dir, "board.json")),
            allowLocalCleartext = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0,
        )
    }
}
