package com.opendungeonmaster.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Keeps the device's world alive while nobody is looking at the app. The
 * world's server is a child process of the app, and Android ends a
 * background app (and its children) for using CPU or memory unless a
 * foreground service with a visible notification says the work is the
 * player's. So the service runs while the world is shared (friends depend
 * on it, even while the host has the app open) and while a world is up and
 * the player has left the app (a game paused in the background). Playing
 * alone with the app open shows no notification. "Stop world" stops the
 * server, "Stop sharing" only takes it off the internet. Swiping the app
 * away stops everything, as it always has.
 *
 * The service owns nothing itself: the server lives in {@link WorldRuntime},
 * the tunnel in {@link ShareTunnel}. They call {@link #sync} whenever either
 * changes, and the notification follows.
 *
 * Every stop waits on a child process (up to five seconds each), so the
 * service callbacks, which run on the main thread, hand that work to one
 * background lane instead of blocking the UI.
 */
public class WorldService extends Service {

    private static final String TAG = "ODMWorldService";
    public static final String ACTION_START = "com.opendungeonmaster.app.world.START";
    public static final String ACTION_STOP = "com.opendungeonmaster.app.world.STOP";
    public static final String ACTION_STOP_SHARE = "com.opendungeonmaster.app.world.STOP_SHARE";
    private static final String CHANNEL = "odm-world";
    private static final int NOTIFICATION_ID = 4201;

    /** Whether the service is in the foreground now; the notification is refreshed in place while it is. */
    private static volatile boolean running;

    /**
     * Whether the app's screen is in front (MainActivity between onStart and
     * onStop). A world only the player uses needs no notification while they
     * look at it; once they leave, it is what keeps the world alive.
     */
    private static volatile boolean appVisible = true;

    /**
     * Called by MainActivity as it comes to the front and as it leaves. The
     * service starts on the way out, while Android still counts the app as
     * just in front (it allows a start for a few seconds after that).
     */
    public static void setAppVisible(Context context, boolean visible) {
        appVisible = visible;
        sync(context);
    }

    /** One lane for the blocking stops, shared across service instances. */
    private static final ExecutorService WORK = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "odm-service-work");
        thread.setDaemon(true);
        return thread;
    });

    /**
     * Brings the service in line with the world: started (or its
     * notification refreshed) while the world is starting or running and
     * is either shared or out of the player's sight, stopped otherwise.
     * Safe from any thread and as often as anything changes.
     */
    public static void sync(Context context) {
        Context app = context.getApplicationContext();
        WorldRuntime runtime = WorldRuntime.get(app);
        String state = runtime.state();
        boolean up = "running".equals(state) || "starting".equals(state);
        boolean shared = ShareTunnel.get(app).running() || runtime.sharedOnLan();
        boolean wanted = up && (shared || !appVisible);
        if (!wanted) {
            if (running) app.stopService(new Intent(app, WorldService.class));
            return;
        }
        if (running) {
            ensureChannel(app);
            NotificationManager manager = app.getSystemService(NotificationManager.class);
            if (manager != null) manager.notify(NOTIFICATION_ID, buildNotification(app));
            return;
        }
        try {
            app.startForegroundService(new Intent(app, WorldService.class).setAction(ACTION_START));
        } catch (RuntimeException e) {
            // Android 12+ refuses a start from the background. The service
            // starts as the app leaves the screen or as the player shares from
            // it, so this is only a world restarted while the player was away.
            // It runs on without the notification.
            Log.w(TAG, "Could not start the world's notification: " + e.getMessage());
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        Context app = getApplicationContext();
        if (ACTION_STOP.equals(action)) {
            WORK.execute(() -> {
                ShareTunnel.get(app).stop();
                WorldRuntime.get(app).stop();
            });
            leaveForeground();
            return START_NOT_STICKY;
        }
        if (ACTION_STOP_SHARE.equals(action)) {
            // A tap on a notification left from an earlier run: nothing to keep up.
            if (!running) stopSelf(startId);
            WORK.execute(() -> {
                ShareTunnel.get(app).stop();
                sync(app);
            });
            return START_NOT_STICKY;
        }
        ensureChannel(app);
        Notification notification = buildNotification(app);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
        running = true;
        // The world may have stopped while the service was coming up.
        WORK.execute(() -> sync(app));
        return START_NOT_STICKY;
    }

    private void leaveForeground() {
        running = false;
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    private static void ensureChannel(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        // Created every time: an existing channel keeps its importance and
        // the player's settings, and takes the current name and description.
        NotificationChannel channel = new NotificationChannel(
            CHANNEL,
            "World running",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Shown while your world runs on this device.");
        manager.createNotificationChannel(channel);
    }

    private static Notification buildNotification(Context context) {
        String url = ShareTunnel.get(context).url();
        String lan = WorldRuntime.get(context).lanOrigin();
        boolean shared = !url.isEmpty() || !lan.isEmpty();
        String title = shared ? "Your world is shared" : "Your world is running";
        String text;
        if (!url.isEmpty()) text = "Friends can join at " + url + ".";
        else if (!lan.isEmpty()) text = "Friends on your Wi-Fi can join at " + lan + ".";
        else text = "It keeps running while you are away. Stop it here when you are done playing.";

        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(
            context,
            0,
            open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_world)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(tap)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW);
        if (!url.isEmpty()) builder.addAction(0, "Stop sharing", action(context, ACTION_STOP_SHARE, 2));
        builder.addAction(0, "Stop world", action(context, ACTION_STOP, 1));
        return builder.build();
    }

    private static PendingIntent action(Context context, String action, int requestCode) {
        return PendingIntent.getService(
            context,
            requestCode,
            new Intent(context, WorldService.class).setAction(action),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        Context app = getApplicationContext();
        WORK.execute(() -> {
            ShareTunnel.get(app).stop();
            WorldRuntime.get(app).stop();
        });
        leaveForeground();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
