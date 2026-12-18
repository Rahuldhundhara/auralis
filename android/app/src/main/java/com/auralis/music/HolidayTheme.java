package com.auralis.music;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;

import java.util.Calendar;

/**
 * Temporary Christmas branding, active through 10 Jan 2027 and reverted
 * automatically from 11 Jan 2027 00:00 local time.
 *
 * <p>The launcher entry is switched between two activity-aliases. The
 * original alias points at the untouched {@code @mipmap/ic_launcher}
 * resources; the Christmas alias uses the temporary holiday resources. The
 * original assets and code path are never deleted. An alarm at the cutoff
 * flips the aliases even if the app has not been opened since the update.</p>
 *
 * <p>Disabling the alias that hosts the visible task makes Android close that
 * task, so while the app is in the foreground the old alias is kept enabled
 * until {@code onStop}; the new alias is enabled immediately, which keeps the
 * launcher icon correct without kicking the user out of the app.</p>
 */
public final class HolidayTheme {
    private static final String TAG = "AuralisHoliday";
    public static final String ACTION_APPLY_HOLIDAY_THEME =
            "com.auralis.music.action.APPLY_HOLIDAY_THEME";
    private static final int ALARM_REQUEST_CODE = 7401;
    /** Small grace period so the receiver always observes a post-cutoff clock. */
    private static final long CUTOFF_GRACE_MS = 1_000L;

    /** True between MainActivity.onCreate/onResume and onStop. */
    private static volatile boolean appInForeground = false;

    private HolidayTheme() {
    }

    /** Local midnight at the start of 11 Jan 2027: the Christmas theme ends. */
    public static long christmasEndMs() {
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.YEAR, 2027);
        cal.set(Calendar.MONTH, Calendar.JANUARY);
        cal.set(Calendar.DAY_OF_MONTH, 11);
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    public static boolean isChristmasActive() {
        return System.currentTimeMillis() < christmasEndMs();
    }

    public static void setAppInForeground(boolean foreground) {
        appInForeground = foreground;
    }

    /** Startup / boot / package-replaced entry point: sync icon and arm cutoff. */
    public static void sync(Context context) {
        applyLauncherTheme(context);
        scheduleCutoffAlarm(context);
    }

    /** Called from MainActivity.onStop: finish any deferred alias switch. */
    public static void onAppBackgrounded(Context context) {
        appInForeground = false;
        applyLauncherTheme(context);
    }

    /** Called from MainActivity.onResume so manual clock changes are picked up. */
    public static void applyLauncherTheme(Context context) {
        boolean christmas = isChristmasActive();
        boolean foreground = appInForeground;
        PackageManager pm = context.getPackageManager();
        String appPackage = context.getPackageName();
        String javaPackage = HolidayTheme.class.getPackage() != null
                ? HolidayTheme.class.getPackage().getName()
                : "com.auralis.music";
        ComponentName christmasAlias = new ComponentName(
                appPackage, javaPackage + ".MainActivityChristmas");
        ComponentName originalAlias = new ComponentName(
                appPackage, javaPackage + ".MainActivityOriginal");

        if (christmas) {
            // Enable the new launcher entry before disabling the old one so the
            // app never briefly disappears from the launcher.
            setEnabled(pm, christmasAlias, true, true);
            if (!foreground) {
                setEnabled(pm, originalAlias, false, false);
            } else if (isEffectivelyEnabled(pm, originalAlias, false)) {
                Log.i(TAG, "Deferring disable of " + originalAlias.getClassName()
                        + " until the app leaves the foreground");
            }
        } else {
            setEnabled(pm, originalAlias, true, false);
            if (!foreground) {
                setEnabled(pm, christmasAlias, false, true);
            } else if (isEffectivelyEnabled(pm, christmasAlias, true)) {
                Log.i(TAG, "Deferring disable of " + christmasAlias.getClassName()
                        + " until the app leaves the foreground");
            }
        }
    }

    private static boolean isEffectivelyEnabled(
            PackageManager pm, ComponentName component, boolean defaultEnabled) {
        try {
            int state = pm.getComponentEnabledSetting(component);
            if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) return true;
            if (state == PackageManager.COMPONENT_ENABLED_STATE_DISABLED
                    || state == PackageManager.COMPONENT_ENABLED_STATE_DISABLED_USER
                    || state == PackageManager.COMPONENT_ENABLED_STATE_DISABLED_UNTIL_USED) {
                return false;
            }
            return defaultEnabled;
        } catch (Throwable error) {
            Log.w(TAG, "Could not read launcher alias state " + component, error);
            return false;
        }
    }

    private static void setEnabled(
            PackageManager pm, ComponentName component, boolean enabled, boolean defaultEnabled) {
        try {
            boolean effective = isEffectivelyEnabled(pm, component, defaultEnabled);
            if (effective == enabled) return;
            pm.setComponentEnabledSetting(
                    component,
                    enabled
                            ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                            : PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP);
            Log.i(TAG, (enabled ? "Enabled " : "Disabled ") + component.getClassName());
        } catch (Throwable error) {
            Log.w(TAG, "Could not update launcher alias " + component, error);
        }
    }

    public static void scheduleCutoffAlarm(Context context) {
        try {
            AlarmManager alarmManager =
                    (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) return;
            PendingIntent pendingIntent = cutoffPendingIntent(context);
            long now = System.currentTimeMillis();
            long end = christmasEndMs();
            if (now >= end) {
                alarmManager.cancel(pendingIntent);
                pendingIntent.cancel();
                return;
            }
            long triggerAt = end + CUTOFF_GRACE_MS;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
            } else {
                alarmManager.set(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
            }
        } catch (Throwable error) {
            Log.w(TAG, "Could not schedule holiday cutoff alarm", error);
        }
    }

    private static PendingIntent cutoffPendingIntent(Context context) {
        Intent intent = new Intent(context, HolidayThemeReceiver.class)
                .setAction(ACTION_APPLY_HOLIDAY_THEME);
        return PendingIntent.getBroadcast(
                context,
                ALARM_REQUEST_CODE,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
