package com.auralis.music;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Re-arms the notification cycle after a reboot or an in-place app update. */
public class NotificationBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            NotificationScheduler.scheduleNext(context);
            HolidayTheme.sync(context);
        } else if (Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            // Changing the clock or timezone can cross the Christmas cutoff in
            // either direction; keep the launcher alias and alarm in sync.
            HolidayTheme.sync(context);
        }
    }
}
