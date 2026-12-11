package com.eray.convo24;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Small secrets (API keys, the app's data key) encrypted with an AES-256-GCM key that lives in the
 * Android Keystore (hardware-backed where the phone supports it) and never leaves it.
 * Ciphertext is kept in private SharedPreferences.
 */
@CapacitorPlugin(name = "SecureStore")
public class SecureStorePlugin extends Plugin {
    private static final String ALIAS = "convo24_master";
    private static final String PREFS = "convo24_secure";

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            ks.deleteEntry(ALIAS);
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return kg.generateKey();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String k = call.getString("key");
        String v = call.getString("value");
        if (k == null || v == null) {
            call.reject("key and value are required");
            return;
        }
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] iv = c.getIV();
            byte[] ct = c.doFinal(v.getBytes(StandardCharsets.UTF_8));
            ByteBuffer bb = ByteBuffer.allocate(1 + iv.length + ct.length);
            bb.put((byte) iv.length);
            bb.put(iv);
            bb.put(ct);
            prefs().edit().putString(k, Base64.encodeToString(bb.array(), Base64.NO_WRAP)).commit();
            call.resolve();
        } catch (Exception e) {
            call.reject("SecureStore.set failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void get(PluginCall call) {
        String k = call.getString("key");
        String s = k == null ? null : prefs().getString(k, null);
        JSObject ret = new JSObject();
        if (s == null) {
            call.resolve(ret);
            return;
        }
        try {
            byte[] all = Base64.decode(s, Base64.NO_WRAP);
            int ivLen = all[0];
            byte[] iv = Arrays.copyOfRange(all, 1, 1 + ivLen);
            byte[] ct = Arrays.copyOfRange(all, 1 + ivLen, all.length);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
            ret.put("value", new String(c.doFinal(ct), StandardCharsets.UTF_8));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("SecureStore.get failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String k = call.getString("key");
        if (k != null) prefs().edit().remove(k).commit();
        call.resolve();
    }
}
