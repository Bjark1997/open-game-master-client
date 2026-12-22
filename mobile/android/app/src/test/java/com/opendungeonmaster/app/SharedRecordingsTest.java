package com.opendungeonmaster.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.List;
import org.junit.Test;

// A recording shared with its type but a bare name ("Voice 012") gets the
// ending the server reads its kind from; a name that has one keeps it.
public class SharedRecordingsTest {

    @Test
    public void bareNamesGetTheirTypesEnding() {
        assertEquals("Voice 012.m4a", SharedRecordings.withExtension("Voice 012", "audio/mp4"));
        assertEquals("Voice 012.m4a", SharedRecordings.withExtension("Voice 012", "audio/x-m4a"));
        assertEquals("take.mp3", SharedRecordings.withExtension("take", "audio/mpeg"));
        assertEquals("take.ogg", SharedRecordings.withExtension("take", "application/ogg"));
        assertEquals("take.opus", SharedRecordings.withExtension("take", "AUDIO/OPUS"));
        assertEquals("tracks.zip", SharedRecordings.withExtension("tracks", "application/x-zip-compressed"));
    }

    @Test
    public void namedFilesKeepTheirEnding() {
        assertEquals("1-mara.flac", SharedRecordings.withExtension("1-mara.flac", "audio/flac"));
        assertEquals("Session 4.wav", SharedRecordings.withExtension("Session 4.wav", "audio/mpeg"));
        assertEquals("memo.amr", SharedRecordings.withExtension("memo.amr", "audio/amr"));
    }

    // A share that names the app's own storage (its saved sign-ins, a
    // world's database) is not a recording another app holds, and is never
    // copied in; a recorder's, a file manager's and a download's are.
    @Test
    public void onlyAnotherAppsFilesAreTaken() {
        String app = "com.opendungeonmaster.app";
        List<String> own = Arrays.asList("/data/data/" + app, "/storage/emulated/0/Android/data/" + app + "/files");
        assertTrue(SharedRecordings.foreign("content", "com.google.android.apps.recorder.fileprovider", null, app, own));
        assertTrue(SharedRecordings.foreign("content", "media", null, app, own));
        assertTrue(SharedRecordings.foreign("file", null, "/storage/emulated/0/Recordings/Voice 012.m4a", app, own));
        assertFalse(SharedRecordings.foreign("content", app + ".fileprovider", null, app, own));
        assertFalse(SharedRecordings.foreign("content", app, null, app, own));
        assertFalse(SharedRecordings.foreign("file", null, "/data/data/" + app + "/shared_prefs/CapacitorStorage.xml", app, own));
        assertFalse(SharedRecordings.foreign("file", null, "/storage/emulated/0/Android/data/" + app + "/files/world.sqlite", app, own));
        assertFalse(SharedRecordings.foreign("file", null, "/proc/self/cwd/odm.sqlite", app, own));
        assertFalse(SharedRecordings.foreign("file", null, null, app, own));
        assertFalse(SharedRecordings.foreign("android.resource", app, null, app, own));
        // A neighbour whose name only starts the same is another app.
        assertTrue(SharedRecordings.foreign("file", null, "/data/data/" + app + "2/files/a.mp3", app, own));
    }
}
