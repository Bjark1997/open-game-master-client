package com.opendungeonmaster.app;

import static org.junit.Assert.assertEquals;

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
}
