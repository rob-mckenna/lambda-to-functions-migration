package com.example.bx.testsupport;

/** A call the recorder can't record faithfully. It fails the test even if the function under test swallows it. */
public class RecorderViolation extends RuntimeException {
    public RecorderViolation(String message) {
        super(message);
    }
}
