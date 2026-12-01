package com.brightcreators.valuable;

import android.content.pm.ApplicationInfo;
import android.os.Bundle;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Custom helper for immersive-sticky bars (must precede the bridge).
        registerPlugin(ImmersiveBarsPlugin.class);
        super.onCreate(savedInstanceState);
        // Debug builds only: allows chrome://inspect to attach to the WebView.
        // Release builds keep the false value from capacitor.config.ts.
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (debuggable) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
    }
}