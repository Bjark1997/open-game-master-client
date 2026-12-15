package com.opendungeonmaster.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import org.junit.Test;

/** Which of the system's exit records reach the log, and how they read (ExitHistory). */
public class ExitHistoryTest {

    private static final String PKG = "com.opendungeonmaster.app";
    private static final long DEC_8 = 1765197165995L; // 2025-12-08T12:32:45.995Z

    private static ExitHistory.Exit exit(int reason, String process, String description) {
        return new ExitHistory.Exit(DEC_8, reason, process, description, 125L * 1024, 269L * 1024);
    }

    @Test
    public void theSystemsOwnEndsOfTheAppAreKept() {
        // As a Galaxy S20+ recorded them on 2026-12-06 and 2026-12-08.
        ExitHistory.Exit cpu = exit(ExitHistory.REASON_EXCESSIVE_RESOURCE_USAGE, PKG,
                "Caused by child process: excessive cpu 238860 during 300095 dur=12726835 limit=2");
        assertTrue(ExitHistory.notable(cpu, PKG));
        assertEquals("too much CPU in the background", ExitHistory.label(cpu));
        assertTrue(ExitHistory.notable(exit(ExitHistory.REASON_LOW_MEMORY, PKG, ""), PKG));
        assertTrue(ExitHistory.notable(exit(ExitHistory.REASON_CRASH_NATIVE, PKG, ""), PKG));
    }

    @Test
    public void aMemoryLimitIsNamedEitherWayAndroid17ReportsIt() {
        ExitHistory.Exit early = exit(ExitHistory.REASON_OTHER, PKG, "MemoryLimiter:AnonSwap");
        ExitHistory.Exit later = exit(ExitHistory.REASON_MEMORY_LIMITER, PKG, "");
        assertTrue(ExitHistory.notable(early, PKG));
        assertTrue(ExitHistory.notable(later, PKG));
        assertEquals("over Android's memory limit for the app", ExitHistory.label(early));
        assertEquals("over Android's memory limit for the app", ExitHistory.label(later));
    }

    @Test
    public void stopsThePersonAskedForAndTheWebViewsRendererAreLeftOut() {
        assertFalse(ExitHistory.notable(exit(10, PKG, "stop com.opendungeonmaster.app due to installPackageLI"), PKG));
        assertFalse(ExitHistory.notable(exit(ExitHistory.REASON_OTHER,
                "com.google.android.webview:sandboxed_process0:org.chromium.content.app.SandboxedProcessService0:0",
                "isolated not needed"), PKG));
        assertFalse(ExitHistory.notable(exit(ExitHistory.REASON_OTHER, PKG, ""), PKG));
    }

    @Test
    public void theLinesSayWhenWhyHowBigAndTheSystemsOwnWords() {
        ExitHistory.Exit cpu = exit(ExitHistory.REASON_EXCESSIVE_RESOURCE_USAGE, PKG, "excessive cpu");
        assertEquals("2025-12-08T12:32:45Z too much CPU in the background (pss 125 MB, rss 269 MB)", ExitHistory.summary(cpu));
        assertEquals("[app] Android ended the app at 2025-12-08T12:32:45Z too much CPU in the background (pss 125 MB, rss 269 MB): excessive cpu",
                ExitHistory.logLine(cpu));
    }

    @Test
    public void onlyTheLastFiveAreKept() {
        assertEquals("a\nb", ExitHistory.keep("a", Collections.singletonList("b")));
        assertEquals("c\nd\ne\nf\ng", ExitHistory.keep("a\nb\nc\nd", Arrays.asList("e", "f", "g")));
        assertEquals("", ExitHistory.keep("", Collections.emptyList()));
    }
}
