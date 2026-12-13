package com.auralis.music;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;

/**
 * Delivers one scheduled Auralis notification and immediately queues the next
 * slot so the cycle survives the app being closed or the device sleeping.
 */
public class DailyNotificationReceiver extends BroadcastReceiver {
    public static final String EXTRA_SLOT = "slot";
    public static final String EXTRA_KIND = "kind";

    private static final String TAG = "AuralisNotify";

    @Override
    public void onReceive(Context context, Intent intent) {
        // Schedule first: even if posting or the update fetch fails, the next
        // notification still lands on time.
        NotificationScheduler.scheduleNext(context);

        String slot = intent == null ? null : intent.getStringExtra(EXTRA_SLOT);
        String kind = intent == null ? null : intent.getStringExtra(EXTRA_KIND);
        if (slot == null) {
            // A pre-1.0.8 alarm may still be pending after an in-place update.
            String legacy = intent == null ? null : intent.getStringExtra("messages");
            if (legacy != null && !legacy.isEmpty()) {
                SharedPreferences prefs =
                        context.getSharedPreferences(NotificationScheduler.PREFS, Context.MODE_PRIVATE);
                prefs.edit().putString(NotificationScheduler.KEY_DAY, legacy).apply();
            }
            slot = NotificationScheduler.SLOT_MUSIC;
        }

        if (NotificationScheduler.SLOT_UPDATE.equals(slot)) {
            final PendingResult pending = goAsync();
            final Context app = context.getApplicationContext();
            new Thread(() -> {
                try {
                    NotificationScheduler.checkUpdate(app);
                } catch (Throwable error) {
                    Log.w(TAG, "update notification failed", error);
                } finally {
                    pending.finish();
                }
            }, "auralis-update-check").start();
            return;
        }

        NotificationScheduler.showMusic(context, kind);
    }
}
