package com.example.bx.intake;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import software.amazon.awssdk.core.ResponseInputStream;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.http.AbortableInputStream;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectResponse;
import software.amazon.awssdk.services.sqs.SqsClient;
import software.amazon.awssdk.services.sqs.model.SendMessageRequest;
import software.amazon.awssdk.services.sqs.model.SendMessageResponse;

/**
 * Hazard H12: a file far larger than the heap is split without holding it in memory. The surefire configuration runs
 * the tests with a 64 MB heap; the file generated here is more than twice that, and is never materialized: the object
 * arrives as a stream that makes up its lines on demand, and the part uploads are counted and discarded. A function
 * that read the whole object, or a whole part, into memory would run out of heap.
 */
class IntakeSplitterLargeFileTest {
    private static final int LINES_PER_TYPE = 600_000;
    private static final String[] DETAIL_ACTIONS = {"NEW", "CHANGE", "CLOSE"};

    /** The batch file, generated on demand: a header, the detail lines cycling through the three actions, a trailer. */
    private static final class GeneratedBatchFile extends InputStream {
        private final byte[] header;
        private final byte[][] details = new byte[DETAIL_ACTIONS.length][];
        private final byte[] trailer;
        private final long detailLines = (long) LINES_PER_TYPE * DETAIL_ACTIONS.length;
        private long emitted;
        private boolean trailerSent;
        private byte[] current;
        private int position;

        GeneratedBatchFile() {
            header = ("H|BX-BATCH|1|BX-699999|PARTNER-09|2026-11-08T16:04:25Z|" + detailLines + "\n").getBytes(StandardCharsets.UTF_8);
            for (int i = 0; i < details.length; i++) {
                details[i] = ("D|REC-000001|" + DETAIL_ACTIONS[i] + "|ACCT-000001|2026-11-16|SEG-A|1|Sample account 000001\n")
                        .getBytes(StandardCharsets.UTF_8);
            }
            trailer = ("T|" + detailLines + "|" + LINES_PER_TYPE + "|" + LINES_PER_TYPE + "|" + LINES_PER_TYPE + "|" + detailLines + "\n")
                    .getBytes(StandardCharsets.UTF_8);
            current = header;
        }

        @Override
        public int read() {
            byte[] one = new byte[1];
            return read(one, 0, 1) < 0 ? -1 : one[0] & 0xff;
        }

        @Override
        public int read(byte[] target, int offset, int length) {
            if (length == 0) {
                return 0;
            }
            while (current != null && position == current.length) {
                position = 0;
                if (emitted < detailLines) {
                    current = details[(int) (emitted++ % details.length)];
                } else if (!trailerSent) {
                    trailerSent = true;
                    current = trailer;
                } else {
                    current = null;
                }
            }
            if (current == null) {
                return -1;
            }
            int count = Math.min(length, current.length - position);
            System.arraycopy(current, position, target, offset, count);
            position += count;
            return count;
        }
    }

    @Test
    void aFileLargerThanTheHeapIsSplitWithoutHoldingItInMemory() throws Exception {
        GeneratedBatchFile file = new GeneratedBatchFile();
        S3Client s3 = mock(S3Client.class);
        when(s3.getObject(any(GetObjectRequest.class)))
                .thenReturn(new ResponseInputStream<>(GetObjectResponse.builder().build(), AbortableInputStream.create(file)));
        List<Long> uploaded = new ArrayList<>();
        when(s3.putObject(any(PutObjectRequest.class), any(RequestBody.class))).thenAnswer(invocation -> {
            RequestBody body = invocation.getArgument(1);
            long bytes = 0;
            try (InputStream in = body.contentStreamProvider().newStream()) {
                byte[] buffer = new byte[8192];
                for (int read = in.read(buffer); read >= 0; read = in.read(buffer)) {
                    bytes += read;
                }
            }
            uploaded.add(bytes);
            return PutObjectResponse.builder().build();
        });
        List<String> messages = new ArrayList<>();
        SqsClient sqs = mock(SqsClient.class);
        when(sqs.sendMessage(any(SendMessageRequest.class))).thenAnswer(invocation -> {
            messages.add(invocation.<SendMessageRequest>getArgument(0).messageBody());
            return SendMessageResponse.builder().build();
        });

        IntakeSplitterHandler handler = new IntakeSplitterHandler(s3, sqs, mock(DynamoDbClient.class), Map.of(
                "BATCHES_TABLE_NAME", "table-a",
                "STAGED_BUCKET_NAME", "bucket-a",
                "VALIDATE_QUEUE_URL", "https://queue.example.test/queue-a"), IntakeSplitterTest.CLOCK);
        handler.handleRequest(IntakeSplitterTest.event("bucket-b", "incoming/BX-699999.dat", "v-0001"), null);

        long lineBytes = "D|REC-000001|CLOSE|ACCT-000001|2026-11-16|SEG-A|1|Sample account 000001\n".length();
        assertEquals(3, uploaded.size());
        assertEquals(List.of((long) LINES_PER_TYPE * (lineBytes - 2), (long) LINES_PER_TYPE * (lineBytes + 1), (long) LINES_PER_TYPE * lineBytes), uploaded);
        assertEquals(3, messages.size());
    }
}
