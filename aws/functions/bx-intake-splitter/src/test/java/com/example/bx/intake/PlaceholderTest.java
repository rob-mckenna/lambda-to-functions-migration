package com.example.bx.intake;

import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class PlaceholderTest {

    @Test
    void runsOnAJdkAtOrAboveTheReleaseTarget() {
        // The code targets Java 17 (maven.compiler.release), so any JDK 17 or newer can run it.
        assertTrue(Runtime.version().feature() >= 17);
    }
}
