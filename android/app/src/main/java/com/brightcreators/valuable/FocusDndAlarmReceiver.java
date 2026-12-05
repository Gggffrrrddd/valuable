package com.brightcreators.valuable;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

/**
 * Fires at the session end time, with or without the WebView.
 *
 * Two jobs, in this order: put the Do Not Disturb filter back (no-op when the
 * user never muted, because valuable_dnd_active is false), then post the
 * alarm-category notification. The pending-alarm marker is claimed before
 * either job so a duplicate delivery can never produce a second notification.
 *
 * Everything is wrapped: a broadcast receiver that throws is an ANR/crash, and
 * the only acceptable failure here is silence.
 */
public class FocusDndAlarmReceiver extends BroadcastReceiver {

    static final String ACTION_SESSION_END = "com.brightcreators.valuable.action.SESSION_END";

    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            if (intent == null || !ACTION_SESSION_END.equals(intent.getAction())) return;
            SharedPreferences p = FocusDndPlugin.prefs(context);

            // One shot: read the payload, then clear the marker synchronously so
            // a second delivery of this broadcast exits immediately.
            long at = p.getLong(FocusDndPlugin.KEY_ALARM_AT, 0L);
            if (at <= 0L) return;
            String title = p.getString(FocusDndPlugin.KEY_ALARM_TITLE, FocusDndPlugin.DEFAULT_TITLE);
            String body = p.getString(FocusDndPlugin.KEY_ALARM_BODY, FocusDndPlugin.DEFAULT_BODY);
            boolean notify = p.getBoolean(FocusDndPlugin.KEY_ALARM_NOTIFY, true);
            p.edit()
                    .remove(FocusDndPlugin.KEY_ALARM_AT)
                    .remove(FocusDndPlugin.KEY_ALARM_TITLE)
                    .remove(FocusDndPlugin.KEY_ALARM_BODY)
                    .remove(FocusDndPlugin.KEY_ALARM_NOTIFY)
                    .commit();

            try {
                FocusDndPlugin.restoreNow(context);
            } catch (Exception e) {
                // DND stays muted until the next app open; the notification
                // must still be attempted.
            }

            if (notify) {
                try {
                    FocusDndPlugin.postSessionEndNotification(context, title, body);
                } catch (Exception e) {
                    // Notifications off, channel revoked, OEM quirk: stay silent.
                }
            }
        } catch (Exception e) {
            // Never crash the process from a broadcast.
        }
    }
}
