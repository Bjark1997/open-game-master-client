package com.opendungeonmaster.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class ChildProcessesTest {

    @Test
    public void readsTheParentPidAfterTheCommandName() {
        assertEquals(9874, ChildProcesses.parentPid("10024 (node) S 9874 10024 1145 0 -1 4194560 52344 0 0 0 512 223"));
    }

    @Test
    public void aCommandNameWithSpacesAndParenthesesDoesNotShiftTheFields() {
        // Next renames its process "next-server (v16.4.6)", and the kernel's
        // comm keeps the first 15 bytes of it.
        assertEquals(9874, ChildProcesses.parentPid("10024 (next-server (v1) S 9874 10024 1145 0 -1"));
    }

    @Test
    public void aLineWithoutACommandNameHasNoParent() {
        assertEquals(-1, ChildProcesses.parentPid("garbage"));
    }
}
