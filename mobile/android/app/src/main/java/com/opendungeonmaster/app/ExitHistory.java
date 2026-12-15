package com.opendungeonmaster.app;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Why Android ended the app last time. The system keeps a record of each
 * process exit (Android 11 and later); the ones that are the system's
 * doing (low memory, a memory limit, too much CPU in the background, a
 * crash) used to leave nothing in the app, and a world that vanished read
 * as "stopped unexpectedly" or not at all. Each start writes the exits it
 * has not written before into the world's log, which Troubleshooting
 * shows, and keeps the last few for its summary.
 */
final class ExitHistory {

    private static final String TAG = "ODMExit";
    private static final String PREFS = "odm-exits";
    private static final String SEEN = "seenUntil";
    private static final String RECENT = "recent";
    private static final int READ = 16;
    private static final int KEPT = 5;

    // ApplicationExitInfo reasons by value, so the newer ones read on any
    // compileSdk: 17 is REASON_MEMORY_LIMITER (Android 17 QPR2).
    static final int REASON_LOW_MEMORY = 3;
    static final int REASON_CRASH = 4;
    static final int REASON_CRASH_NATIVE = 5;
    static final int REASON_ANR = 6;
    static final int REASON_INITIALIZATION_FAILURE = 7;
    static final int REASON_EXCESSIVE_RESOURCE_USAGE = 9;
    static final int REASON_DEPENDENCY_DIED = 12;
    static final int REASON_OTHER = 13;
    static final int REASON_FREEZER = 14;
    static final int REASON_MEMORY_LIMITER = 17;

    private ExitHistory() {}

    /** One exit as the system recorded it. */
    static final class Exit {
        final long timestamp;
        final int reason;
        final String process;
        final String description;
        final long pssKb;
        final long rssKb;

        Exit(long timestamp, int reason, String process, String description, long pssKb, long rssKb) {
            this.timestamp = timestamp;
            this.reason = reason;
            this.process = process != null ? process : "";
            this.description = description != null ? description : "";
            this.pssKb = pssKb;
            this.rssKb = rssKb;
        }
    }

    /**
     * Whether an exit was the system's doing and worth a line. The app's
     * own process only: the web view's renderer is ended whenever the page
     * is not needed. Stops the person asked for (swiping away, an update,
     * Force stop) are left out.
     */
    static boolean notable(Exit exit, String packageName) {
        if (!packageName.equals(exit.process)) return false;
        switch (exit.reason) {
            case REASON_LOW_MEMORY:
            case REASON_CRASH:
            case REASON_CRASH_NATIVE:
            case REASON_ANR:
            case REASON_INITIALIZATION_FAILURE:
            case REASON_EXCESSIVE_RESOURCE_USAGE:
            case REASON_DEPENDENCY_DIED:
            case REASON_FREEZER:
            case REASON_MEMORY_LIMITER:
                return true;
            case REASON_OTHER:
                return !exit.description.isEmpty();
            default:
                return false;
        }
    }

    /** What happened, in a few words; a memory limit is named whichever way the system reports it. */
    static String label(Exit exit) {
        String description = exit.description.toLowerCase(Locale.ROOT);
        if (exit.reason == REASON_MEMORY_LIMITER || description.contains("memorylimiter")) {
            return "over Android's memory limit for the app";
        }
        switch (exit.reason) {
            case REASON_LOW_MEMORY:
                return "the phone ran low on memory";
            case REASON_CRASH:
                return "the app crashed";
            case REASON_CRASH_NATIVE:
                return "the app crashed in native code";
            case REASON_ANR:
                return "the app stopped responding";
            case REASON_INITIALIZATION_FAILURE:
                return "the app failed to start";
            case REASON_EXCESSIVE_RESOURCE_USAGE:
                return description.contains("cpu")
                        ? "too much CPU in the background"
                        : "too much of the phone's resources";
            case REASON_DEPENDENCY_DIED:
                return "a process the app depends on ended";
            case REASON_FREEZER:
                return "frozen in the background and ended";
            default:
                return "ended by the system";
        }
    }

    private static String time(long timestamp) {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.ROOT);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(new Date(timestamp));
    }

    /** The summary's line for an exit: when, why, and how big the app was. */
    static String summary(Exit exit) {
        StringBuilder line = new StringBuilder(time(exit.timestamp)).append(' ').append(label(exit));
        if (exit.pssKb > 0 || exit.rssKb > 0) {
            line.append(" (pss ").append(exit.pssKb / 1024).append(" MB, rss ").append(exit.rssKb / 1024).append(" MB)");
        }
        return line.toString();
    }

    /** The log's line: the summary plus the system's own words. */
    static String logLine(Exit exit) {
        String line = "[app] Android ended the app at " + summary(exit);
        return exit.description.isEmpty() ? line : line + ": " + exit.description;
    }

    /**
     * Writes the exits not written before into the log and keeps the last
     * few for the summary. Cheap (one system call), so it runs on every
     * start; never throws.
     */
    static void record(Context context, File log) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return;
        try {
            ActivityManager manager = context.getSystemService(ActivityManager.class);
            if (manager == null) return;
            List<ApplicationExitInfo> infos = manager.getHistoricalProcessExitReasons(context.getPackageName(), 0, READ);
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            long seenUntil = prefs.getLong(SEEN, 0);
            long newest = seenUntil;
            List<Exit> fresh = new ArrayList<>();
            for (ApplicationExitInfo info : infos) {
                long at = info.getTimestamp();
                if (at <= seenUntil) continue;
                newest = Math.max(newest, at);
                Exit exit = new Exit(at, info.getReason(), info.getProcessName(), info.getDescription(), info.getPss(), info.getRss());
                if (notable(exit, context.getPackageName())) fresh.add(exit);
            }
            if (newest == seenUntil) return;
            // The system lists the newest first; the log reads oldest first.
            List<String> recent = new ArrayList<>();
            StringBuilder lines = new StringBuilder();
            for (int index = fresh.size() - 1; index >= 0; index--) {
                Exit exit = fresh.get(index);
                lines.append(logLine(exit)).append('\n');
                recent.add(summary(exit));
                Log.w(TAG, logLine(exit));
            }
            if (lines.length() > 0) append(log, lines.toString());
            prefs.edit().putLong(SEEN, newest).putString(RECENT, keep(prefs.getString(RECENT, ""), recent)).apply();
        } catch (RuntimeException e) {
            Log.w(TAG, "Could not read the app's exit history: " + e.getMessage());
        }
    }

    /** The newest KEPT lines of the old list and the new, one per line, oldest first. */
    static String keep(String old, List<String> added) {
        List<String> all = new ArrayList<>();
        for (String line : old.split("\n")) if (!line.isEmpty()) all.add(line);
        all.addAll(added);
        List<String> last = all.subList(Math.max(0, all.size() - KEPT), all.size());
        return String.join("\n", last);
    }

    /** The kept summary lines, oldest first, for Troubleshooting. */
    static List<String> recent(Context context) {
        String kept = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(RECENT, "");
        List<String> lines = new ArrayList<>();
        for (String line : kept.split("\n")) if (!line.isEmpty()) lines.add(line);
        return lines;
    }

    private static void append(File log, String text) {
        try (FileOutputStream out = new FileOutputStream(log, true)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            Log.w(TAG, "Could not write the exit history to the log: " + e.getMessage());
        }
    }
}
