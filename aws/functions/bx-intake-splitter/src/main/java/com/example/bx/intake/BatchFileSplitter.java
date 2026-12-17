package com.example.bx.intake;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;

/**
 * Reads a partner batch file one line at a time and spools the detail records into one file per record type.
 *
 * <p>Layout of a batch file: a header line {@code H|BX-BATCH|1|<batch>|<partner>|<timestamp>|<detail count>}, any number
 * of detail lines {@code D|<record>|<NEW|CHANGE|CLOSE>|<account>|<date>|<segment>|<units>|<note>}, and a trailer line
 * {@code T|<total>|<new>|<change>|<close>|<units total>}.
 */
final class BatchFileSplitter {
    enum RecordType {
        NEW, CHANGE, CLOSE
    }

    /** A non-empty part spooled to disk. Numbers follow the record-type order and have no gaps. */
    record Part(int number, RecordType recordType, Path file, long detailCount) {
    }

    /** Either the parts of a consistent file, or the reason the file is rejected. */
    record Result(List<Part> parts, String rejectReason, String rejectDetail) {
        boolean rejected() {
            return rejectReason != null;
        }
    }

    static final String MALFORMED_FILE = "MALFORMED_FILE";
    static final String HEADER_MISMATCH = "HEADER_MISMATCH";
    static final String TRAILER_MISMATCH = "TRAILER_MISMATCH";
    static final String EMPTY_BATCH = "EMPTY_BATCH";

    private static final int HEADER_FIELDS = 7;
    private static final int DETAIL_FIELDS = 8;
    private static final int TRAILER_FIELDS = 6;

    private BatchFileSplitter() {
    }

    static Result split(InputStream file, Path workDir) throws IOException {
        Map<RecordType, BufferedWriter> writers = new EnumMap<>(RecordType.class);
        Map<RecordType, Long> counts = new EnumMap<>(RecordType.class);
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(file, StandardCharsets.UTF_8))) {
            long headerCount = 0;
            long unitsTotal = 0;
            long[] trailer = null;
            long lineNumber = 0;
            String line;
            while ((line = reader.readLine()) != null) {
                lineNumber++;
                if (trailer != null) {
                    if (line.isEmpty()) {
                        continue;
                    }
                    return malformed("line " + lineNumber + " follows the trailer");
                }
                String[] fields = line.split("\\|", -1);
                if (lineNumber == 1) {
                    if (!fields[0].equals("H") || fields.length != HEADER_FIELDS || !isNumber(fields[6])) {
                        return malformed("line 1 is not a header");
                    }
                    headerCount = Long.parseLong(fields[6]);
                } else if (fields[0].equals("D")) {
                    RecordType type = recordType(fields);
                    if (type == null || !isNumber(fields[6])) {
                        return malformed("line " + lineNumber + " is not a valid detail record");
                    }
                    writers.computeIfAbsent(type, t -> open(workDir, t)).write(line + "\n");
                    counts.merge(type, 1L, Long::sum);
                    unitsTotal += Long.parseLong(fields[6]);
                } else if (fields[0].equals("T")) {
                    trailer = trailer(fields);
                    if (trailer == null) {
                        return malformed("line " + lineNumber + " is not a valid trailer");
                    }
                } else {
                    return malformed("line " + lineNumber + " has an unknown line type");
                }
            }
            if (lineNumber == 0) {
                return malformed("the file is empty");
            }
            if (trailer == null) {
                return malformed("the file has no trailer");
            }
            return verified(headerCount, trailer, counts, unitsTotal, writers, workDir);
        } catch (UncheckedIOException e) {
            throw e.getCause();
        } finally {
            for (BufferedWriter writer : writers.values()) {
                writer.close();
            }
        }
    }

    private static Result verified(long headerCount, long[] trailer, Map<RecordType, Long> counts, long unitsTotal,
            Map<RecordType, BufferedWriter> writers, Path workDir) throws IOException {
        long total = counts.values().stream().mapToLong(Long::longValue).sum();
        if (headerCount != total) {
            return new Result(List.of(), HEADER_MISMATCH, "header counts " + headerCount + " detail records but the file has " + total);
        }
        if (trailer[0] != total || trailer[1] != counts.getOrDefault(RecordType.NEW, 0L)
                || trailer[2] != counts.getOrDefault(RecordType.CHANGE, 0L)
                || trailer[3] != counts.getOrDefault(RecordType.CLOSE, 0L) || trailer[4] != unitsTotal) {
            return new Result(List.of(), TRAILER_MISMATCH, "trailer says " + trailer[0] + " detail records (" + trailer[1] + " new, " + trailer[2]
                    + " change, " + trailer[3] + " close, " + trailer[4] + " units) but the file has " + total + " ("
                    + counts.getOrDefault(RecordType.NEW, 0L) + " new, " + counts.getOrDefault(RecordType.CHANGE, 0L) + " change, "
                    + counts.getOrDefault(RecordType.CLOSE, 0L) + " close, " + unitsTotal + " units)");
        }
        if (total == 0) {
            return new Result(List.of(), EMPTY_BATCH, "the file has no detail records");
        }
        for (BufferedWriter writer : writers.values()) {
            writer.flush();
        }
        List<Part> parts = new ArrayList<>();
        for (RecordType type : RecordType.values()) {
            if (counts.containsKey(type)) {
                parts.add(new Part(parts.size() + 1, type, partFile(workDir, type), counts.get(type)));
            }
        }
        return new Result(parts, null, null);
    }

    private static Result malformed(String detail) {
        return new Result(List.of(), MALFORMED_FILE, detail);
    }

    private static RecordType recordType(String[] fields) {
        if (fields.length != DETAIL_FIELDS) {
            return null;
        }
        try {
            return RecordType.valueOf(fields[2]);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** The trailer's five numbers (total, new, change, close, units), or null when it is not a trailer. */
    private static long[] trailer(String[] fields) {
        if (fields.length != TRAILER_FIELDS) {
            return null;
        }
        long[] numbers = new long[5];
        for (int i = 0; i < numbers.length; i++) {
            if (!isNumber(fields[i + 1])) {
                return null;
            }
            numbers[i] = Long.parseLong(fields[i + 1]);
        }
        return numbers;
    }

    private static boolean isNumber(String text) {
        if (text.isEmpty() || text.length() > 18) {
            return false;
        }
        for (int i = 0; i < text.length(); i++) {
            if (text.charAt(i) < '0' || text.charAt(i) > '9') {
                return false;
            }
        }
        return true;
    }

    private static Path partFile(Path workDir, RecordType type) {
        return workDir.resolve("part-" + type.name().toLowerCase() + ".dat");
    }

    private static BufferedWriter open(Path workDir, RecordType type) {
        try {
            return Files.newBufferedWriter(partFile(workDir, type), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
