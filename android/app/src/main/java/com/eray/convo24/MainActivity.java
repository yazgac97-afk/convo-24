package com.eray.convo24;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecureStorePlugin.class);
        registerPlugin(VoicePlugin.class);
        registerPlugin(InboxPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
