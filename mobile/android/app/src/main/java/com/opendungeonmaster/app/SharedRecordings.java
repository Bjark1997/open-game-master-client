package com.opendungeonmaster.app;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import androidx.core.content.IntentCompat;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Recordings shared to the app from another one ("Share" in a voice
 * recorder, a file manager or a browser's downloads), for a GM to bring a
 * session into a campaign. ShareInPlugin hands them to the page.
 *
 * Each share is copied into the app's cache at once: the grant to read
 * another app's file ends with this activity, and an upload of a long
 * session can outlive both it and the process. The copy is read in pieces
 * with a seek (a share's own stream often cannot seek), and is kept, with a
 * small record beside it, until the next share or two days, so an upload
 * cut off by Android ending the app carries on from the same files.
 *
 * Only the newest share is kept: sharing again replaces one not yet
 * brought in.
 */
final class SharedRecordings {

    interface Listener {
        void changed(JSONObject batch);
    }

    private static final String FOLDER = "shared-recordings";
    private static final String RECORD = "batch.json";
    private static final long KEEP_MS = 2L * 24 * 60 * 60 * 1000;
    private static final int MAX_FILES = 16;
    private static final ExecutorService COPIER = Executors.newSingleThreadExecutor(runnable -> new Thread(runnable, "odm-shared-recordings"));

    private static JSONObject current;
    private static Listener listener;

    private SharedRecordings() {}

    static synchronized void setListener(Listener next) {
        listener = next;
    }

    static boolean isShare(Intent intent) {
        if (intent == null) return false;
        String action = intent.getAction();
        return Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action);
    }

    // The files of a share, read off the intent. The intent is handled once:
    // its action is cleared, so a configuration change or a return to the
    // activity does not bring the same share in twice.
    static void receive(Context context, Intent intent) {
        if (!isShare(intent)) return;
        Set<Uri> uris = new LinkedHashSet<>();
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            Uri one = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (one != null) uris.add(one);
        } else {
            ArrayList<Uri> many = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (many != null) uris.addAll(many);
        }
        ClipData clip = intent.getClipData();
        if (clip != null) {
            for (int index = 0; index < clip.getItemCount(); index++) {
                Uri uri = clip.getItemAt(index).getUri();
                if (uri != null) uris.add(uri);
            }
        }
        String sharedType = intent.getType();
        intent.setAction(Intent.ACTION_MAIN);
        Context app = context.getApplicationContext();
        List<String> own = ownRoots(app);
        for (Iterator<Uri> each = uris.iterator(); each.hasNext(); ) {
            Uri uri = each.next();
            if (!foreign(uri.getScheme(), uri.getAuthority(), canonicalPath(uri), app.getPackageName(), own)) each.remove();
        }
        if (uris.isEmpty()) return;
        String id = UUID.randomUUID().toString();
        File folder = new File(root(app), id);
        JSONObject batch = new JSONObject();
        JSONArray files = new JSONArray();
        try {
            batch.put("id", id);
            batch.put("state", "copying");
            batch.put("receivedAt", System.currentTimeMillis());
            batch.put("tooMany", uris.size() > MAX_FILES);
            int index = 0;
            for (Uri uri : uris) {
                if (index >= MAX_FILES) break;
                files.put(describe(app.getContentResolver(), uri, sharedType, index));
                index++;
            }
            batch.put("files", files);
        } catch (Exception error) {
            return;
        }
        List<Uri> list = new ArrayList<>(uris);
        synchronized (SharedRecordings.class) {
            JSONObject previous = current;
            current = batch;
            if (previous != null) deleteFolder(new File(root(app), previous.optString("id")));
        }
        sweep(app, id);
        announce(batch);
        COPIER.execute(() -> copy(app, folder, batch, list));
    }

    // The newest share, from memory or, after the process was ended, from
    // its record on disk; null when there is none.
    static synchronized JSONObject pending(Context context) {
        if (current != null) return current;
        File[] folders = root(context.getApplicationContext()).listFiles();
        if (folders == null) return null;
        JSONObject newest = null;
        for (File folder : folders) {
            File record = new File(folder, RECORD);
            if (!record.isFile()) continue;
            try {
                JSONObject batch = new JSONObject(new String(java.nio.file.Files.readAllBytes(record.toPath()), StandardCharsets.UTF_8));
                if (!"ready".equals(batch.optString("state"))) continue;
                if (newest == null || batch.optLong("receivedAt") > newest.optLong("receivedAt")) newest = batch;
            } catch (Exception ignored) {
                // A record half written when the app was ended: not offered.
            }
        }
        current = newest;
        return current;
    }

    // The bytes of one file of a share, from offset; fewer at its end.
    static byte[] read(Context context, String batchId, int index, long offset, int length) throws Exception {
        File file = fileOf(context, batchId, index);
        try (java.io.RandomAccessFile input = new java.io.RandomAccessFile(file, "r")) {
            long size = input.length();
            if (offset < 0 || offset > size) throw new IllegalArgumentException("That piece lies outside the recording.");
            int wanted = (int) Math.min(length, size - offset);
            byte[] bytes = new byte[wanted];
            input.seek(offset);
            input.readFully(bytes);
            return bytes;
        }
    }

    // The share is in (or let go): its copies go.
    static void release(Context context, String batchId) {
        synchronized (SharedRecordings.class) {
            if (current != null && batchId.equals(current.optString("id"))) current = null;
        }
        deleteFolder(new File(root(context.getApplicationContext()), batchId));
    }

    private static File fileOf(Context context, String batchId, int index) throws Exception {
        JSONObject batch = pending(context);
        if (batch == null || !batchId.equals(batch.optString("id"))) throw new IllegalStateException("That share is gone.");
        JSONObject entry = batch.getJSONArray("files").getJSONObject(index);
        File folder = new File(root(context.getApplicationContext()), batchId);
        File file = new File(folder, entry.getString("stored"));
        if (!file.getCanonicalPath().startsWith(folder.getCanonicalPath() + File.separator)) throw new SecurityException("Not a shared file.");
        return file;
    }

    private static File root(Context context) {
        return new File(context.getCacheDir(), FOLDER);
    }

    // A share names its files by address, and the app opens that address as
    // itself. An address pointing back into the app's own storage (a file
    // path under its data folders, or its own file provider) would have it
    // copy out its saved sign-ins or a world's database as a "recording",
    // which another app on the phone could ask for. Only a file some other
    // app holds is a share; anything else is left out.
    static boolean foreign(String scheme, String authority, String canonicalPath, String packageName, List<String> ownRoots) {
        if ("content".equals(scheme)) {
            return authority == null || !(authority.equals(packageName) || authority.startsWith(packageName + "."));
        }
        if (!"file".equals(scheme) || canonicalPath == null) return false;
        // The app's files are reachable through /proc as well.
        if (canonicalPath.startsWith("/proc/")) return false;
        for (String root : ownRoots) {
            if (canonicalPath.equals(root) || canonicalPath.startsWith(root + File.separator)) return false;
        }
        return true;
    }

    // Links resolved, so a path that only leads into the app's storage is
    // seen for what it is; null when it cannot be resolved (not read then).
    private static String canonicalPath(Uri uri) {
        if (!"file".equals(uri.getScheme()) || uri.getPath() == null) return null;
        try {
            return new File(uri.getPath()).getCanonicalPath();
        } catch (Exception error) {
            return null;
        }
    }

    private static List<String> ownRoots(Context context) {
        List<File> folders = new ArrayList<>();
        folders.add(context.getDataDir());
        folders.add(context.getFilesDir());
        folders.add(context.getCacheDir());
        folders.add(context.getCodeCacheDir());
        folders.add(context.getNoBackupFilesDir());
        File[] outside = context.getExternalFilesDirs(null);
        if (outside != null) for (File folder : outside) folders.add(folder);
        File[] outsideCache = context.getExternalCacheDirs();
        if (outsideCache != null) for (File folder : outsideCache) folders.add(folder);
        List<String> roots = new ArrayList<>();
        for (File folder : folders) {
            if (folder == null) continue;
            try {
                roots.add(folder.getCanonicalPath());
            } catch (Exception error) {
                roots.add(folder.getAbsolutePath());
            }
        }
        return roots;
    }

    private static JSONObject describe(ContentResolver resolver, Uri uri, String sharedType, int index) throws Exception {
        String name = null;
        long size = -1;
        long modified = 0;
        try (Cursor cursor = resolver.query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int nameAt = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int sizeAt = cursor.getColumnIndex(OpenableColumns.SIZE);
                int modifiedAt = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
                int addedAt = cursor.getColumnIndex("date_modified");
                if (nameAt >= 0 && !cursor.isNull(nameAt)) name = cursor.getString(nameAt);
                if (sizeAt >= 0 && !cursor.isNull(sizeAt)) size = cursor.getLong(sizeAt);
                if (modifiedAt >= 0 && !cursor.isNull(modifiedAt)) modified = cursor.getLong(modifiedAt);
                // MediaStore keeps seconds, not milliseconds.
                else if (addedAt >= 0 && !cursor.isNull(addedAt)) modified = cursor.getLong(addedAt) * 1000L;
            }
        } catch (Exception ignored) {
            // A provider that will not be asked still lets the file be read.
        }
        if (modified <= 0 && "file".equals(uri.getScheme()) && uri.getPath() != null) modified = new File(uri.getPath()).lastModified();
        String mime = resolver.getType(uri);
        if (mime == null) mime = sharedType == null ? "" : sharedType;
        if (name == null || name.trim().isEmpty()) name = uri.getLastPathSegment();
        name = withExtension(safeName(name, index), mime);
        JSONObject entry = new JSONObject();
        entry.put("index", index);
        entry.put("name", name);
        entry.put("mime", mime);
        entry.put("size", size);
        entry.put("lastModified", modified);
        entry.put("stored", "file-" + index);
        entry.put("uri", uri.toString());
        return entry;
    }

    private static String safeName(String raw, int index) {
        String name = raw == null ? "" : raw;
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (slash >= 0) name = name.substring(slash + 1);
        name = name.replaceAll("[\\p{Cntrl}]", "").trim();
        if (name.length() > 180) name = name.substring(name.length() - 180);
        return name.isEmpty() ? "Recording " + (index + 1) : name;
    }

    // A recorder may share "Voice 012" with its type alone; the server reads
    // the name's ending, so the type's usual one is added.
    static String withExtension(String name, String mime) {
        String lower = name.toLowerCase(Locale.ROOT);
        int dot = lower.lastIndexOf('.');
        if (dot > 0 && dot >= lower.length() - 6) return name;
        String type = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
        String extension;
        switch (type) {
            case "audio/mpeg":
            case "audio/mp3":
                extension = "mp3";
                break;
            case "audio/mp4":
            case "audio/m4a":
            case "audio/x-m4a":
            case "audio/aac":
            case "audio/aac-adts":
                extension = "m4a";
                break;
            case "audio/ogg":
            case "application/ogg":
                extension = "ogg";
                break;
            case "audio/opus":
                extension = "opus";
                break;
            case "audio/wav":
            case "audio/x-wav":
            case "audio/wave":
                extension = "wav";
                break;
            case "audio/flac":
            case "audio/x-flac":
                extension = "flac";
                break;
            case "audio/webm":
                extension = "webm";
                break;
            case "application/zip":
            case "application/x-zip-compressed":
                extension = "zip";
                break;
            default:
                extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(type);
        }
        return extension == null || extension.isEmpty() ? name : name + "." + extension;
    }

    private static void copy(Context context, File folder, JSONObject batch, List<Uri> uris) {
        ContentResolver resolver = context.getContentResolver();
        String failure = null;
        try {
            if (!folder.mkdirs() && !folder.isDirectory()) throw new IllegalStateException("The app could not make room for the recording.");
            JSONArray files = batch.getJSONArray("files");
            byte[] buffer = new byte[256 * 1024];
            for (int index = 0; index < files.length(); index++) {
                JSONObject entry = files.getJSONObject(index);
                File target = new File(folder, entry.getString("stored"));
                long written = 0;
                try (InputStream input = resolver.openInputStream(uris.get(index)); OutputStream output = new FileOutputStream(target)) {
                    if (input == null) throw new IllegalStateException(entry.getString("name") + " could not be opened.");
                    int read;
                    while ((read = input.read(buffer)) > 0) {
                        output.write(buffer, 0, read);
                        written += read;
                    }
                }
                synchronized (SharedRecordings.class) {
                    entry.put("size", written);
                    entry.remove("uri");
                }
            }
        } catch (SecurityException error) {
            failure = "The app that shared the recording did not let Open Game Master read it. Share it again from Files or from the recorder itself.";
        } catch (Exception error) {
            String message = error.getMessage();
            failure = message != null && message.contains("ENOSPC")
                ? "The phone is out of space for a copy of the recording. Free some space, then share it again."
                : "The recording could not be read from the app that shared it. Share it again, or from Files.";
        }
        synchronized (SharedRecordings.class) {
            try {
                if (failure == null) {
                    batch.put("state", "ready");
                    try (OutputStream output = new FileOutputStream(new File(folder, RECORD))) {
                        output.write(batch.toString().getBytes(StandardCharsets.UTF_8));
                    }
                } else {
                    batch.put("state", "failed");
                    batch.put("error", failure);
                }
            } catch (Exception ignored) {
                // The copies stand; only the record of them for a later run is missing.
            }
        }
        if (failure != null) deleteFolder(folder);
        announce(batch);
    }

    private static void announce(JSONObject batch) {
        Listener target;
        synchronized (SharedRecordings.class) {
            target = listener;
        }
        if (target != null) target.changed(batch);
    }

    // Shares older than two days, and any other than the one kept, go.
    private static void sweep(Context context, String keep) {
        File[] folders = root(context).listFiles();
        if (folders == null) return;
        long now = System.currentTimeMillis();
        for (File folder : folders) {
            if (folder.getName().equals(keep)) continue;
            if (now - folder.lastModified() > KEEP_MS || !new File(folder, RECORD).isFile()) deleteFolder(folder);
        }
    }

    static void sweepOld(Context context) {
        File[] folders = root(context.getApplicationContext()).listFiles();
        if (folders == null) return;
        long now = System.currentTimeMillis();
        for (File folder : folders) {
            if (now - folder.lastModified() > KEEP_MS) deleteFolder(folder);
        }
    }

    private static void deleteFolder(File folder) {
        File[] children = folder.listFiles();
        if (children != null) {
            for (File child : children) {
                if (child.isDirectory()) deleteFolder(child);
                else child.delete();
            }
        }
        folder.delete();
    }
}
