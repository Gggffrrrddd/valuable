package com.brightcreators.valuable;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Do Not Disturb while a focus session runs.
 *
 * Android has no API to make one app's DND "scoped": setInterruptionFilter()
 * changes the device-wide filter, which is why every write is paired with a
 * restore of the value that was there before. On Android 15+ the call maps to
 * an implicit AutomaticZenRule, so another active mode can win; we never read
 * that as success, we only ever add and remove our own request.
 *
 * The gap this closes: a user who force-stops the app mid-session would
 * otherwise be left on alarms-only with no in-app way back. restore() is
 * idempotent, never throws to JS, and a stale marker (older than STALE_MS) is
 * cleaned up on plugin load even if the WebView never runs again.
 */
@CapacitorPlugin(name = "FocusDnd")
public class FocusDndPlugin extends Plugin {

    private static final String PREFS = "valuable_dnd";
    private static final String KEY_PREV = "valuable_dnd_prev_filter";
    private static final String KEY_ACTIVE = "valuable_dnd_active";
    private static final String KEY_SET_AT = "valuable_dnd_set_at";
    /** Anything older than this cannot be a live session. */
    private static final long STALE_MS = 12L * 60L * 60L * 1000L;

    private NotificationManager notifier() {
        return (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static boolean granted(Context context) {
        try {
            NotificationManager nm =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            return nm != null && nm.isNotificationPolicyAccessGranted();
        } catch (Exception e) {
            return false;
        }
    }

    /** Core restore, safe to call from any thread and any number of times. */
    private static void restoreNow(Context context) {
        SharedPreferences p = prefs(context);
        if (!p.getBoolean(KEY_ACTIVE, false)) return;
        int previous = p.getInt(KEY_PREV, NotificationManager.INTERRUPTION_FILTER_ALL);
        try {
            NotificationManager nm =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && nm.isNotificationPolicyAccessGranted()) {
                // Only undo our own change. If the user (or another mode) moved
                // the filter in the meantime, their choice stands.
                if (nm.getCurrentInterruptionFilter()
                        == NotificationManager.INTERRUPTION_FILTER_ALARMS) {
                    nm.setInterruptionFilter(previous);
                }
            }
        } catch (Exception e) {
            // SecurityException on revoked access, or the manager went away.
            // The flag is cleared either way: leaving it set would make every
            // later session think it already owned the filter.
        } finally {
            p.edit().putBoolean(KEY_ACTIVE, false).remove(KEY_SET_AT).apply();
        }
    }

    /** Start-up safety net for a session that died without restoring. */
    static void restoreIfStale(Context context) {
        new Thread(() -> {
            try {
                SharedPreferences p = prefs(context);
                if (!p.getBoolean(KEY_ACTIVE, false)) return;
                long setAt = p.getLong(KEY_SET_AT, 0L);
                if (setAt <= 0L || System.currentTimeMillis() - setAt > STALE_MS) {
                    restoreNow(context);
                }
            } catch (Exception e) {
                // Never let a cleanup task crash the process.
            }
        }).start();
    }

    @Override
    public void load() {
        restoreIfStale(getContext());
    }

    @PluginMethod
    public void isAccessGranted(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", granted(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void openAccessSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open notification policy settings", "SETTINGS_UNAVAILABLE");
        }
    }

    @PluginMethod
    public void enable(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                Context context = getContext();
                if (!granted(context)) {
                    call.reject("Do Not Disturb access is not granted", "ACCESS_NOT_GRANTED");
                    return;
                }
                NotificationManager nm = notifier();
                if (nm == null) {
                    call.reject("Notification manager unavailable", "NO_MANAGER");
                    return;
                }
                SharedPreferences p = prefs(context);
                boolean alreadyActive = p.getBoolean(KEY_ACTIVE, false);
                int current = nm.getCurrentInterruptionFilter();
                JSObject result = new JSObject();
                if (!alreadyActive
                        && (current == NotificationManager.INTERRUPTION_FILTER_ALARMS
                        || current == NotificationManager.INTERRUPTION_FILTER_NONE)) {
                    // The device is already at least as strict as us. Touch
                    // nothing and remember that we own nothing.
                    result.put("changed", false);
                    result.put("previous", current);
                    call.resolve(result);
                    return;
                }
                if (!alreadyActive) {
                    p.edit()
                            .putInt(KEY_PREV, current)
                            .putBoolean(KEY_ACTIVE, true)
                            .putLong(KEY_SET_AT, System.currentTimeMillis())
                            .apply();
                }
                try {
                    nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALARMS);
                } catch (SecurityException se) {
                    p.edit().putBoolean(KEY_ACTIVE, false).remove(KEY_SET_AT).apply();
                    call.reject("Do Not Disturb permission was revoked", "ACCESS_NOT_GRANTED");
                    return;
                }
                result.put("changed", !alreadyActive);
                result.put("previous", p.getInt(KEY_PREV, current));
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Could not turn on Do Not Disturb", "DND_FAILED");
            }
        });
    }

    @PluginMethod
    public void restore(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                restoreNow(getContext());
            } catch (Exception e) {
                // restore() must never surface an error to JS.
            }
            call.resolve();
        });
    }
}