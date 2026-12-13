package com.auralis.music;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.TimeZone;

/**
 * Plans Auralis notifications in IST.
 *
 * <p>Music nudges fire at 06:00 (morning greeting), then every 2.5 hours from
 * 09:00 to 21:30. There are no nudges overnight. App-update checks run twice a
 * day (10:00 and 17:00) and only post when GitHub has a newer version.</p>
 */
public final class NotificationScheduler {
    private static final String TAG = "AuralisNotify";

    public static final String CHANNEL_MUSIC = "auralis_daily";
    public static final String CHANNEL_UPDATES = "auralis_updates";

    public static final String PREFS = "auralis_notifications";
    public static final String KEY_TITLE = "title";
    public static final String KEY_MORNING = "morning_messages";
    public static final String KEY_DAY = "day_messages";
    private static final String KEY_NEXT_AT = "next_at";
    private static final String KEY_LAST_INDEX_PREFIX = "last_index_";

    public static final String SLOT_MUSIC = "music";
    public static final String SLOT_UPDATE = "update";
    public static final String KIND_MORNING = "morning";
    public static final String KIND_DAY = "day";

    /** Same URL the in-app updater reads. */
    public static final String UPDATE_URL =
            "https://raw.githubusercontent.com/Rahuldhundhara/auralis/release/1.0.4-android/update.json";

    /** Reuses the legacy request code so an old repeating alarm is replaced. */
    private static final int REQUEST_CODE = 7701;
    private static final int NOTIFICATION_ID_MUSIC = 7701;
    private static final int NOTIFICATION_ID_UPDATE = 7702;

    private static final TimeZone IST = TimeZone.getTimeZone("Asia/Kolkata");

    /**
     * hour, minute, kind. 06:00 and 09:00 bracket the early-morning quiet
     * window the product wants: one sunrise nudge, then the day begins at 9.
     */
    private static final int[][] MUSIC_SLOTS = {
            {6, 0, 1},
            {9, 0, 0},
            {11, 30, 0},
            {14, 0, 0},
            {16, 30, 0},
            {19, 0, 0},
            {21, 30, 0},
    };

    private static final int[][] UPDATE_SLOTS = {
            {10, 0},
            {17, 0},
    };

    private static final String[] MORNING_FALLBACK = {
            "Good morning! ☀️ Chai, sukoon aur {artist} — din shuru karo 🎧",
            "Utho, muskurao, gaana lagao 😄 {artist} se morning boost!",
            "Subah ki pehli dhun 🎵 {artist} ke saath aaj ka din bright karo ✨",
            "Aaj ka mood set karo 🎶 {artist} ka gaana, nayi energy ⚡",
            "Morning playlist ready hai ☕ {artist} ke saath din shuru! 🎵",
    };

    private static final String[] DAY_FALLBACK = {
            "Uski yaad aa rahi hai? 🥺 {artist} ke gaano ke saath yaad karein 🎧",
            "Ek chai ☕ aur {artist} ke gaane 🎵 — perfect break sorted!",
            "Mood low hai? ⚡ {artist} ka ek gaana aur battery 100% 🔋",
            "Aaj khud ko thoda pamper karo 🛁 {artist} + tum = perfect combo ✨",
            "Tumhare dil ki playlist ready hai 💖 {artist} on repeat! 🔁",
    };

    private NotificationScheduler() {
    }

    /** Called from the WebView bridge with the latest rotating message pool. */
    public static void setMessages(Context context, String title, String morning, String day) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        prefs.edit()
                .putString(KEY_TITLE, title == null || title.isEmpty() ? "Auralis" : title)
                .putString(KEY_MORNING, morning == null ? "" : morning)
                .putString(KEY_DAY, day == null ? "" : day)
                .apply();
        scheduleNext(context);
    }

    /** Schedules the single next notification. Safe to call at any time. */
    public static void scheduleNext(Context context) {
        try {
            ensureChannels(context);
            Calendar now = Calendar.getInstance(IST);
            long nowMs = now.getTimeInMillis();
            long bestAt = Long.MAX_VALUE;
            String bestSlot = null;
            String bestKind = null;

            for (int day = 0; day <= 8 && bestSlot == null; day += 1) {
                for (int[] slot : MUSIC_SLOTS) {
                    long at = slotTime(now, day, slot[0], slot[1]);
                    if (at <= nowMs) continue;
                    if (at < bestAt) {
                        bestAt = at;
                        bestSlot = SLOT_MUSIC;
                        bestKind = slot[2] == 1 ? KIND_MORNING : KIND_DAY;
                    }
                }
                for (int[] slot : UPDATE_SLOTS) {
                    long at = slotTime(now, day, slot[0], slot[1]);
                    if (at <= nowMs) continue;
                    if (at < bestAt) {
                        bestAt = at;
                        bestSlot = SLOT_UPDATE;
                        bestKind = null;
                    }
                }
            }
            if (bestSlot == null) return;

            Intent intent = new Intent(context, DailyNotificationReceiver.class);
            intent.putExtra(DailyNotificationReceiver.EXTRA_SLOT, bestSlot);
            intent.putExtra(DailyNotificationReceiver.EXTRA_KIND, bestKind);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pending = PendingIntent.getBroadcast(context, REQUEST_CODE, intent, flags);

            AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarms == null) return;
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, bestAt, pending);
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .putLong(KEY_NEXT_AT, bestAt)
                    .apply();
            Log.i(TAG, "Next " + bestSlot + "/" + bestKind + " at "
                    + new SimpleDateFormat("dd MMM HH:mm", Locale.US).format(new Date(bestAt)));
        } catch (Throwable error) {
            Log.w(TAG, "could not schedule the next notification", error);
        }
    }

    public static void showMusic(Context context, String kind) {
        try {
            boolean morning = KIND_MORNING.equals(kind);
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String title = prefs.getString(KEY_TITLE, "Auralis");
            String joined = prefs.getString(morning ? KEY_MORNING : KEY_DAY, "");
            List<String> messages = parse(joined, morning ? MORNING_FALLBACK : DAY_FALLBACK);
            if (messages.isEmpty()) return;
            String message = pick(prefs, messages, morning ? "morning" : "day");
            Log.i(TAG, "showing music nudge (" + (morning ? KIND_MORNING : KIND_DAY)
                    + ", " + messages.size() + " choices)");
            post(context, CHANNEL_MUSIC, NOTIFICATION_ID_MUSIC, title, message, 77);
        } catch (Throwable error) {
            Log.w(TAG, "could not show the music nudge", error);
        }
    }

    /**
     * Checks the release channel and posts an update notification only when the
     * published version is newer than the installed app. Runs off the main
     * thread; callers should use goAsync() and finish() when done.
     */
    public static void checkUpdate(Context context) {
        HttpURLConnection connection = null;
        try {
            URL url = new URL(UPDATE_URL);
            connection = (HttpURLConnection) url.openConnection();
            connection.setConnectTimeout(8_000);
            connection.setReadTimeout(8_000);
            connection.setRequestProperty("User-Agent", "Auralis-Android/" + BuildConfig.VERSION_NAME);
            connection.setRequestProperty("Cache-Control", "no-cache");
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) return;

            InputStream input = connection.getInputStream();
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int read;
            while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
            input.close();

            JSONObject json = new JSONObject(output.toString("UTF-8"));
            int remoteCode = json.optInt("versionCode", 0);
            String remoteName = json.optString("versionName", "new version");
            if (remoteCode <= BuildConfig.VERSION_CODE) {
                Log.i(TAG, "update check: installed " + BuildConfig.VERSION_CODE
                        + ", published " + remoteCode);
                return;
            }
            post(context, CHANNEL_UPDATES, NOTIFICATION_ID_UPDATE,
                    "Auralis update available ✨",
                    "Version " + remoteName + " ready hai — tap karke update karo!",
                    78);
        } catch (Throwable error) {
            Log.w(TAG, "update check failed", error);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static void post(Context context, String channel, int id, String title, String message, int requestCode) {
        if (Build.VERSION.SDK_INT >= 33
                && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            Log.i(TAG, "notification permission is not granted");
            return;
        }
        ensureChannels(context);
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        PendingIntent open = null;
        if (launch != null) {
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
            open = PendingIntent.getActivity(context, requestCode, launch, flags);
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(title)
                .setContentText(message)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(message))
                .setAutoCancel(true);
        if (open != null) builder.setContentIntent(open);
        Log.i(TAG, "posting notification " + id + " on " + channel);
        manager.notify(id, builder.build());
    }

    public static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel music = new NotificationChannel(
                CHANNEL_MUSIC, "Music nudges", NotificationManager.IMPORTANCE_DEFAULT);
        music.setDescription("Cheesy lines, fresh releases and listening reminders from Auralis.");
        manager.createNotificationChannel(music);
        NotificationChannel updates = new NotificationChannel(
                CHANNEL_UPDATES, "App updates", NotificationManager.IMPORTANCE_DEFAULT);
        updates.setDescription("A quiet heads-up when a new Auralis version is ready.");
        manager.createNotificationChannel(updates);
    }

    private static long slotTime(Calendar now, int dayOffset, int hour, int minute) {
        Calendar slot = (Calendar) now.clone();
        slot.add(Calendar.DAY_OF_YEAR, dayOffset);
        slot.set(Calendar.HOUR_OF_DAY, hour);
        slot.set(Calendar.MINUTE, minute);
        slot.set(Calendar.SECOND, 0);
        slot.set(Calendar.MILLISECOND, 0);
        return slot.getTimeInMillis();
    }

    private static List<String> parse(String joined, String[] fallback) {
        List<String> messages = new ArrayList<>();
        if (joined != null) {
            for (String part : joined.split("\\|")) {
                String trimmed = part.trim();
                if (!trimmed.isEmpty()) messages.add(trimmed);
            }
        }
        if (messages.isEmpty()) {
            for (String line : fallback) messages.add(line);
        }
        return messages;
    }

    private static String pick(SharedPreferences prefs, List<String> messages, String bucket) {
        if (messages.size() == 1) return messages.get(0);
        String key = KEY_LAST_INDEX_PREFIX + bucket;
        int last = prefs.getInt(key, -1);
        int pick;
        Random random = new Random(System.currentTimeMillis() ^ System.nanoTime());
        do {
            pick = random.nextInt(messages.size());
        } while (pick == last);
        prefs.edit().putInt(key, pick).apply();
        return messages.get(pick);
    }
}
