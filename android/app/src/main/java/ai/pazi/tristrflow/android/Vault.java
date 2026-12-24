package ai.pazi.tristrflow.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.security.KeyStore;
import java.util.Base64;
import java.util.ArrayList;
import java.util.List;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

import static java.nio.charset.StandardCharsets.UTF_8;

/** Call from the account worker only. Credentials and browser attempts are separately authenticated. */
final class Vault {
    static final String SESSION = "session";
    static final String ATTEMPT = "attempt";
    private static final String ALIAS = "tristr-flow-credentials-v1";
    private final SharedPreferences secrets;

    Vault(Context context) {
        secrets = context.getSharedPreferences("private", Context.MODE_PRIVATE);
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return generator.generateKey();
    }

    void write(String name, String secret) throws Exception {
        if (!secrets.edit().putString(name, encrypt(name, secret)).commit()) throw new IOException();
    }

    private String encrypt(String name, String secret) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        cipher.updateAAD(name.getBytes(UTF_8));
        byte[] iv = cipher.getIV();
        if (iv.length != 12) throw new IOException();
        byte[] data = cipher.doFinal(secret.getBytes(UTF_8));
        byte[] encoded = ByteBuffer.allocate(iv.length + data.length).put(iv).put(data).array();
        return Base64.getEncoder().encodeToString(encoded);
    }

    String read(String name) throws Exception {
        String encoded = secrets.getString(name, null);
        if (encoded == null) return null;
        byte[] bytes = Base64.getDecoder().decode(encoded);
        if (bytes.length < 28) throw new IOException();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, bytes, 0, 12));
        cipher.updateAAD(name.getBytes(UTF_8));
        return new String(cipher.doFinal(bytes, 12, bytes.length - 12), UTF_8);
    }

    void clear(String name) throws IOException {
        if (!secrets.edit().remove(name).commit()) throw new IOException();
    }

    // On the account worker, replace this device's credential with a logout-only proof atomically.
    void signOut(String token) throws Exception {
        SharedPreferences.Editor edit = secrets.edit().remove(SESSION).remove(ATTEMPT);
        if (Service.isDeviceToken(token)) {
            String name = "revoke." + java.util.UUID.randomUUID();
            edit.putString(name, encrypt(name, Service.proof(token)));
        }
        if (!edit.commit()) throw new IOException();
    }

    List<String> pending() {
        List<String> names = new ArrayList<>();
        for (String name : secrets.getAll().keySet()) if (name.startsWith("revoke.")) names.add(name);
        return names;
    }
}
