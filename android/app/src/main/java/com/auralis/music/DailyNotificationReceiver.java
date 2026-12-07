package com.auralis.music;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.core.app.NotificationCompat;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/** Shows the app's daily rotating music nudge. */
public class DailyNotificationReceiver extends BroadcastReceiver {
    public static final String CHANNEL_ID = "auralis_daily";
    private static final String PREFS = "auralis_daily_nudge";

    @Override
    public void onReceive(Context context, Intent intent) {
        String title = intent.getStringExtra("title");
        String joined = intent.getStringExtra("messages");
        if (joined == null || joined.isEmpty()) joined = intent.getStringExtra("message");
        if (title == null || title.isEmpty()) title = "Auralis";
        if (joined == null || joined.isEmpty()) return;

        List<String> messages = new ArrayList<>();
        for (String part : joined.split("\\|")) {
            String trimmed = part.trim();
            if (!trimmed.isEmpty()) messages.add(trimmed);
        }
        if (messages.isEmpty()) return;

        String message = pickMessage(context, messages);

        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID, "Daily music nudge", NotificationManager.IMPORTANCE_DEFAULT);
            channel.setDescription("A gentle daily reminder from Auralis.");
            manager.createNotificationChannel(channel);
        }

        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent open = launch == null ? null : PendingIntent.getActivity(context, 77, launch, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_music_note)
                .setContentTitle(title)
                .setContentText(message)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(message))
                .setAutoCancel(true);
        if (open != null) builder.setContentIntent(open);
        manager.notify(7701, builder.build());
    }

    private String pickMessage(Context context, List<String> messages) {
        if (messages.size() == 1) return messages.get(0);
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        int last = prefs.getInt("last_index", -1);
        int pick;
        Random random = new Random(System.currentTimeMillis() ^ System.nanoTime());
        do {
            pick = random.nextInt(messages.size());
        } while (pick == last);
        prefs.edit().putInt("last_index", pick).apply();
        return messages.get(pick);
    }
}
