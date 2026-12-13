package com.eray.convo24;

import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;

/**
 * Receives text and screenshots shared to Convo 24 from other apps (WhatsApp, Instagram, the gallery…)
 * through Android's share sheet. Only what the user explicitly shares arrives here.
 */
@CapacitorPlugin(name = "Inbox")
public class InboxPlugin extends Plugin {
    private static final int MAX_BYTES = 12 * 1024 * 1024;
    private JSObject pending = null;

    @Override
    public void load() {
        capture(getActivity().getIntent(), false);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        capture(intent, true);
    }

    private void capture(Intent intent, boolean notify) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        JSObject data = new JSObject();
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text != null) data.put("text", text);
        JSArray images = new JSArray();
        ArrayList<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else {
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        }
        for (Uri u : uris) {
            try {
                String mime = getContext().getContentResolver().getType(u);
                if (mime == null || !mime.startsWith("image/")) continue;
                InputStream in = getContext().getContentResolver().openInputStream(u);
                if (in == null) continue;
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                int total = 0;
                while ((n = in.read(buf)) > 0) {
                    total += n;
                    if (total > MAX_BYTES) break;
                    out.write(buf, 0, n);
                }
                in.close();
                if (total > MAX_BYTES) continue;
                JSObject img = new JSObject();
                img.put("mime", mime);
                img.put("data", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
                images.put(img);
            } catch (Exception ignored) {
                // unreadable item: skip it, keep the rest
            }
        }
        if (images.length() > 0) data.put("images", images);
        if (text == null && images.length() == 0) return;
        pending = data;
        // consume the intent so a rotation or fold/unfold does not import it twice
        getActivity().setIntent(new Intent(Intent.ACTION_MAIN));
        if (notify) notifyListeners("shared", data, true);
    }

    @PluginMethod
    public void take(PluginCall call) {
        JSObject ret = pending != null ? pending : new JSObject();
        pending = null;
        call.resolve(ret);
    }
}
