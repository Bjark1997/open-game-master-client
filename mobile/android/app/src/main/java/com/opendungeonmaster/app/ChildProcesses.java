package com.opendungeonmaster.app;

import android.util.Log;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Ends a child process the app started (the world's Node server, the share
 * tunnel's cloudflared). Android's Process.destroyForcibly() sends the same
 * SIGTERM as destroy(), so a child that does not exit on SIGTERM lived on: a
 * Next server closes its port on SIGTERM, then waits for every open
 * connection, and the app's own page holds its event stream open. "Stop
 * world" left the server in memory that way. After the grace period the child
 * is found in /proc (Process has no pid on these Android versions) and gets
 * SIGKILL, which an app may send to its own processes.
 */
final class ChildProcesses {

    private static final String TAG = "ODMChildren";

    private ChildProcesses() {}

    /** SIGTERM, five seconds to exit, then SIGKILL. Blocks, so call it off the main thread. */
    static void end(Process child, File binary) {
        if (child == null || !child.isAlive()) return;
        child.destroy();
        if (exited(child, 5)) return;
        List<Integer> pids = runningChildren(binary);
        for (int pid : pids) android.os.Process.killProcess(pid);
        if (!exited(child, 2)) Log.w(TAG, binary.getName() + " did not end (found " + pids.size() + " to kill)");
    }

    private static boolean exited(Process child, int seconds) {
        try {
            return child.waitFor(seconds, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return !child.isAlive();
        }
    }

    /** The app's own child processes running `binary`. */
    static List<Integer> runningChildren(File binary) {
        List<Integer> found = new ArrayList<>();
        int self = android.os.Process.myPid();
        File[] entries = new File("/proc").listFiles();
        if (entries == null) return found;
        String wanted = canonical(binary);
        for (File entry : entries) {
            int pid = parseInt(entry.getName());
            if (pid <= 0 || pid == self) continue;
            try {
                String stat = new String(Files.readAllBytes(new File(entry, "stat").toPath()), StandardCharsets.UTF_8);
                if (parentPid(stat) != self) continue;
                // The exe link, not the command line: Next renames its process
                // title ("next-server (v16...)") over argv.
                if (wanted.equals(canonical(new File(entry, "exe")))) found.add(pid);
            } catch (IOException | RuntimeException ignored) {
                // Gone between the listing and the read, or not ours to read.
            }
        }
        return found;
    }

    /**
     * The parent pid from a /proc/[pid]/stat line: "pid (comm) state ppid ...".
     * The command name may hold spaces and parentheses, so it is read from
     * the last ")".
     */
    static int parentPid(String stat) {
        int close = stat.lastIndexOf(')');
        if (close < 0) return -1;
        String[] fields = stat.substring(close + 1).trim().split("\\s+");
        return fields.length > 1 ? parseInt(fields[1]) : -1;
    }

    private static String canonical(File file) {
        try {
            return file.getCanonicalPath();
        } catch (IOException e) {
            return file.getAbsolutePath();
        }
    }

    private static int parseInt(String text) {
        try {
            return Integer.parseInt(text);
        } catch (NumberFormatException e) {
            return -1;
        }
    }
}
