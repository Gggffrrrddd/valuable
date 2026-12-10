package com.brightcreators.valuable;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Do Not Disturb while a focus session runs, plus the native end-of-session
 * alarm that puts the phone back the way it was.
 *
 * Android has no API to make one app's DND "scoped": setInterruptionFilter()
 * changes the device-wide filter, which is why every write is paired with a
 * restore of the value that was there before. On Android 15+ the call maps to
 * an implicit AutomaticZenRule, so another active mode can win; we never read
 * that as success, we only ever add and remove our own request.
 *
 * Two gaps are closed here:
 *  - a session that ends while the app is backgrounded or the screen is locked
 *    still restores DND and alerts, because the work is done by an
 *    AlarmManager alarm + BroadcastReceiver (FocusDndAlarmReceiver) instead of
 *    the WebView;
 *  - the alert is delivered as an alarm-category notification on a channel
 *    whose AudioAttributes are USAGE_ALARM, so "Alarms only" lets it through.
 *
 * Everything here is idempotent and never throws to JS. restore() is safe to
 * call from any thread, any number of times, and the alarm is a single
 * PendingIntent that is replaced on every schedule and cancelled on every
 * session exit.
 */
@CapacitorPlugin(name = "FocusDnd")
public class FocusDndPlugin extends Plugin {

    static final String PREFS = "valuable_dnd";
    static final String KEY_PREV = "valuable_dnd_prev_filter";
    static final String KEY_ACTIVE = "valuable_dnd_active";
    static final String KEY_SET_AT = "valuable_dnd_set_at";
    /** Non-zero while one end-of-session alarm is armed (the one-shot marker). */
    static final String KEY_ALARM_AT = "valuable_dnd_alarm_at";
    static final String KEY_ALARM_TITLE = "valuable_dnd_alarm_title";
    static final String KEY_ALARM_BODY = "valuable_dnd_alarm_body";
    static final String KEY_ALARM_NOTIFY = "valuable_dnd_alarm_notify";
    /** Anything older than this cannot be a live session. */
    static final long STALE_MS = 12L * 60L * 60L * 1000L;

    /** Alarm-category channel; the old id could never carry USAGE_ALARM. */
    static final String CHANNEL_ID = "valuable_session_alarm_v1";
    static final String LEGACY_CHANNEL_ID = "valuable_session_alerts";
    static final int NOTIFICATION_ID = 4201;
    static final int ALARM_REQUEST_CODE = 4202;
    static final int CONTENT_REQUEST_CODE = 4203;
    static final String SOUND_RES_NAME = "valuable_session_end";
    static final String DEFAULT_TITLE = "Session complete";
    static final String DEFAULT_BODY = "Your focus session is over - time for a break.";

    private NotificationManager notifier() {
        return (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
    }

    static SharedPreferences prefs(Context context) {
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

    /**
     * Whether Android will accept an exact alarm from this app. Always true
     * before Android 12, where exact alarms need no special access.
     */
    private static boolean canScheduleExact(Context context) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
            AlarmManager am =
                    (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            return am != null && am.canScheduleExactAlarms();
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Core restore, safe to call from any thread and any number of times.
     * Shared with FocusDndAlarmReceiver so the alarm path cannot drift from
     * the in-app restore(): only undoes our own change (the filter must still
     * be alarms-only) and only when we actually muted the device.
     */
    static void restoreNow(Context context) {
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

    private static Uri soundUri(Context context) {
        try {
            int id = context.getResources()
                    .getIdentifier(SOUND_RES_NAME, "raw", context.getPackageName());
            if (id == 0) return null;
            return Uri.parse("android.resource://" + context.getPackageName() + "/" + id);
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * Creates the alarm-typed channel (once; existing user settings win) and
     * removes the old notification-typed one, whose AudioAttributes cannot be
     * changed in place.
     */
    static void ensureNotificationChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            NotificationManager nm =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            try {
                nm.deleteNotificationChannel(LEGACY_CHANNEL_ID);
            } catch (Exception ignored) {
                // Nothing to delete, or the channel is already gone.
            }
            if (nm.getNotificationChannel(CHANNEL_ID) != null) return;
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Session complete",
                    NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Tells you when a focus session ends.");
            channel.enableVibration(true);
            Uri sound = soundUri(context);
            if (sound != null) {
                AudioAttributes attributes = new AudioAttributes.Builder()
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .build();
                channel.setSound(sound, attributes);
            }
            nm.createNotificationChannel(channel);
        } catch (Exception e) {
            // A missing channel only costs us the sound, never the session.
        }
    }

    private static PendingIntent alarmPendingIntent(Context context) {
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        Intent intent = new Intent(context, FocusDndAlarmReceiver.class);
        intent.setAction(FocusDndAlarmReceiver.ACTION_SESSION_END);
        return PendingIntent.getBroadcast(context, ALARM_REQUEST_CODE, intent, flags);
    }

    /**
     * One exact alarm at the session end. Replaces any previous one, so pause/
     * resume or a re-computed end time can never leave two queued. Exactness is
     * best effort: without canScheduleExactAlarms() it degrades to an inexact
     * idle-allowed alarm instead of failing.
     */
    static boolean scheduleEndAlarm(Context context, long atMs, String title, String body, boolean notify) {
        try {
            if (atMs <= System.currentTimeMillis()) {
                cancelEndAlarm(context);
                return false;
            }
            AlarmManager am =
                    (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (am == null) {
                cancelEndAlarm(context);
                return false;
            }
            prefs(context)
                    .edit()
                    .putLong(KEY_ALARM_AT, atMs)
                    .putString(KEY_ALARM_TITLE, title == null ? DEFAULT_TITLE : title)
                    .putString(KEY_ALARM_BODY, body == null ? DEFAULT_BODY : body)
                    .putBoolean(KEY_ALARM_NOTIFY, notify)
                    .apply();
            ensureNotificationChannel(context);
            PendingIntent pending = alarmPendingIntent(context);
            boolean exact = canScheduleExact(context);
            try {
                if (exact) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pending);
                } else {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pending);
                }
            } catch (SecurityException se) {
                // Exact-alarm access revoked between the check and the call.
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pending);
            }
            return true;
        } catch (Exception e) {
            cancelEndAlarm(context);
            return false;
        }
    }

    /** Drops the pending end alarm and its stored payload. Idempotent. */
    static void cancelEndAlarm(Context context) {
        try {
            AlarmManager am =
                    (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            PendingIntent pending = alarmPendingIntent(context);
            if (am != null) am.cancel(pending);
            pending.cancel();
        } catch (Exception e) {
            // No alarm manager, no pending intent: nothing to cancel.
        }
        try {
            prefs(context)
                    .edit()
                    .remove(KEY_ALARM_AT)
                    .remove(KEY_ALARM_TITLE)
                    .remove(KEY_ALARM_BODY)
                    .remove(KEY_ALARM_NOTIFY)
                    .apply();
        } catch (Exception e) {
            // Storage unavailable; the alarm itself is already cancelled.
        }
    }

    /**
     * Alarm-category notification on the USAGE_ALARM channel: the only shape
     * that "Alarms only" lets through. Silently does nothing when the user has
     * notifications off.
     */
    static void postSessionEndNotification(Context context, String title, String body) {
        try {
            if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return;
            ensureNotificationChannel(context);
            Intent open = new Intent(context, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent contentIntent =
                    PendingIntent.getActivity(context, CONTENT_REQUEST_CODE, open, flags);
            String safeTitle = title == null || title.isEmpty() ? DEFAULT_TITLE : title;
            String safeBody = body == null || body.isEmpty() ? DEFAULT_BODY : body;
            NotificationCompat.Builder builder =
                    new NotificationCompat.Builder(context, CHANNEL_ID)
                            .setSmallIcon(R.mipmap.ic_launcher)
                            .setContentTitle(safeTitle)
                            .setContentText(safeBody)
                            .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
                            .setCategory(NotificationCompat.CATEGORY_ALARM)
                            .setPriority(NotificationCompat.PRIORITY_HIGH)
                            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                            .setAutoCancel(true)
                            .setOnlyAlertOnce(false)
                            .setShowWhen(true)
                            .setWhen(System.currentTimeMillis())
                            .setContentIntent(contentIntent);
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                Uri sound = soundUri(context);
                if (sound != null) builder.setSound(sound);
                builder.setDefaults(
                        NotificationCompat.DEFAULT_VIBRATE | NotificationCompat.DEFAULT_LIGHTS);
            }
            Notification notification = builder.build();
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, notification);
        } catch (Exception e) {
            // Missing permission, revoked channel, OEM quirk: no alert, no crash.
        }
    }

    @Override
    public void load() {
        ensureNotificationChannel(getContext());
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

    /**
     * This app's own notification settings page. Needed because a denied
     * POST_NOTIFICATIONS can never be re-prompted from the app: Android stops
     * showing the dialog and the user has to re-enable it in Settings.
     */
    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            } else {
                // Pre-O has no per-app notification page.
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open notification settings", "SETTINGS_UNAVAILABLE");
        }
    }

    /**
     * Whether the system currently allows exact alarms. The JS side uses this
     * to decide whether the one-time "Alarms & reminders" screen still needs to
     * be shown when the end-of-session alert is switched on.
     */
    @PluginMethod
    public void isExactAlarmGranted(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", canScheduleExact(getContext()));
        call.resolve(result);
    }

    /**
     * Android's per-app "Alarms & reminders" screen. From Android 14 the
     * SCHEDULE_EXACT_ALARM permission is denied by default for new installs,
     * so the user has to allow it once before an exact end-of-session alarm
     * can be armed; without it scheduleEndAlarm() falls back to an inexact
     * idle-allowed alarm.
     */
    @PluginMethod
    public void openExactAlarmSettings(PluginCall call) {
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open exact alarm settings", "SETTINGS_UNAVAILABLE");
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

    /**
     * Arms the single end-of-session alarm. Never rejects: the JS layer treats
     * this as best effort and the in-app completion path still runs.
     */
    @PluginMethod
    public void scheduleEnd(PluginCall call) {
        boolean scheduled = false;
        try {
            Double atMsRaw = call.getDouble("atMs");
            long atMs = atMsRaw == null ? 0L : (long) (double) atMsRaw;
            String title = call.getString("title", DEFAULT_TITLE);
            String body = call.getString("body", DEFAULT_BODY);
            Boolean notifyFlag = call.getBoolean("notify", Boolean.TRUE);
            boolean notify = notifyFlag == null || notifyFlag;
            scheduled = scheduleEndAlarm(getContext(), atMs, title, body, notify);
        } catch (Exception e) {
            scheduled = false;
        }
        JSObject result = new JSObject();
        result.put("scheduled", scheduled);
        call.resolve(result);
    }

    /** Cancels the end-of-session alarm. Idempotent, never rejects. */
    @PluginMethod
    public void cancelEnd(PluginCall call) {
        try {
            cancelEndAlarm(getContext());
        } catch (Exception e) {
            // Nothing to cancel.
        }
        call.resolve();
    }
}
