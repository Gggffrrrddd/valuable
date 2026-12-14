package com.brightcreators.valuable;

import android.os.Build;
import android.content.pm.ActivityInfo;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Toast;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Small companion to Capacitor's core SystemBars plugin.
 *
 * SystemBars hides/shows both bars. It does not switch them to "sticky"
 * immersive (an edge swipe would otherwise leave the bars on screen) and it
 * cannot let the layout draw into the display cutout, which is what left a
 * strip at the cutout edge on the rotated focus stage. This helper only does
 * those two things, so no behaviour is duplicated.
 *
 * Nothing here can crash the app: every call is guarded.
 */
@CapacitorPlugin(name = "ImmersiveBars")
public class ImmersiveBarsPlugin extends Plugin {

    @PluginMethod
    public void exitHint(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            Toast.makeText(getContext(), "Press back again to exit", Toast.LENGTH_SHORT).show();
            call.resolve();
        });
    }

    private WindowInsetsControllerCompat controller() {
        Window window = getActivity().getWindow();
        return WindowCompat.getInsetsController(window, window.getDecorView());
    }

    private void setCutoutMode(Window window, boolean edgeToEdge) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            return;
        }
        WindowManager.LayoutParams params = window.getAttributes();
        if (edgeToEdge && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        } else if (edgeToEdge) {
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        } else {
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
        }
        window.setAttributes(params);
    }

    @PluginMethod
    public void enter(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                Window window = getActivity().getWindow();
                WindowInsetsControllerCompat controller = controller();
                // Hiding the bars alone does not reclaim their space: with
                // "decor fits system windows" still on, the WebView keeps a
                // status-bar sized inset (45px on a 1.875x device), which on the
                // rotated stage shows up as an empty strip along its left edge.
                // Turning it off lets the page cover the whole screen.
                WindowCompat.setDecorFitsSystemWindows(window, false);
                controller.setSystemBarsBehavior(
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                );
                controller.hide(WindowInsetsCompat.Type.systemBars());
                // Cover the cutout so no strip is left over the rotated stage.
                setCutoutMode(window, true);
            } catch (Exception e) {
                // A system-bar tweak must never take the app down.
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void exit(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                Window window = getActivity().getWindow();
                WindowInsetsControllerCompat controller = controller();
                // Back to the normal inset layout before the bars return, so no
                // screen ever draws under the status bar.
                WindowCompat.setDecorFitsSystemWindows(window, true);
                controller.show(WindowInsetsCompat.Type.systemBars());
                controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_DEFAULT);
                setCutoutMode(window, false);
            } catch (Exception e) {
                // Ignore: the bars are already in their normal state.
            }
            call.resolve();
        });
    }
}
