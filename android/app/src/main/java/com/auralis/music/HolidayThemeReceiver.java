package com.auralis.music;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Fired by the alarm scheduled at the Christmas-theme cutoff (and whenever the
 * clock is changed). Re-evaluates the date and swaps the launcher aliases back
 * to the original icon after 10 Jan 2027 without requiring the app to open.
 */
public class HolidayThemeReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null) return;
        HolidayTheme.applyLauncherTheme(context);
        HolidayTheme.scheduleCutoffAlarm(context);
    }
}
