package com.example.bx.intake;

import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class PlaceholderTest {

    @Test
    void runsOnTheJdkThatBuildsTheLab() {
        // The estate targets Java 17 (maven.compiler.release); the build JDK is 21 or newer.
        assertTrue(Runtime.version().feature() >= 17);
    }
}
