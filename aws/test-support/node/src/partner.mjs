import { NotJsonError, parseJsonObject } from "./canonical.mjs";
import { RecorderViolation } from "./errors.mjs";

// The partner API as a fetch-compatible function. Each call is one `http.call` effect (one per attempt), so a retry
// shows as the next numbered attempt. The outcome comes from a script; no call leaves the process and nothing waits.
//
// script: a function ({ attempt, method, path, body }) => outcome, or an array of outcomes indexed by attempt (the last
// one repeats). An outcome is `{ status, body? }` or `{ timeout: true }`.
//
// `timeoutMs` is what the function under test configured for its request. fetch exposes only an AbortSignal, whose
// duration can't be read, so the test declares the value it expects the function to use, from the function's settings.

export function createPartnerFetch(rec, { script, timeoutMs, idempotencyHeader = "Idempotency-Key" }) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new Error("partnerStub needs the timeoutMs the function is configured with");
  const outcomeOf = typeof script === "function" ? script : (call) => script[Math.min(call.attempt, script.length) - 1];

  return async function fetchStub(input, init = {}) {
    const url = new URL(typeof input === "string" ? input : (input.url ?? String(input)));
    const method = String(init.method ?? input.method ?? "GET").toUpperCase();
    try {
      rec.estate.resolve("partner", url.origin, "HTTP request host");
      if (!["GET", "POST", "PUT"].includes(method)) throw new RecorderViolation(`HTTP ${method} isn't a recorded method (GET, POST, PUT)`);
      const headers = new Headers(init.headers);
      const path = `${url.pathname}${url.search}`;
      const attempt = rec.nextAttempt(method, path);
      let body;
      if (init.body !== undefined && init.body !== null) {
        if (typeof init.body !== "string") throw new RecorderViolation("HTTP body must be a JSON string");
        body = parseJsonObject(init.body, "HTTP body");
      }
      const outcome = outcomeOf({ attempt, method, path, body, headers: Object.fromEntries(headers) });
      if (!outcome) throw new RecorderViolation(`the partner script has no outcome for attempt ${attempt} of ${method} ${path}`);
      const idempotencyKey = headers.get(idempotencyHeader);
      const contentType = headers.get("content-type");
      const effect = {
        kind: "http.call",
        target: "partner-api",
        method,
        path,
        ...(idempotencyKey || contentType ? { headers: { ...(idempotencyKey ? { idempotencyKey } : {}), ...(contentType ? { contentType } : {}) } } : {}),
        ...(body ? { body } : {}),
        timeoutMs,
        attempt,
      };
      if (outcome.timeout) {
        rec.emit({ ...effect, outcome: { type: "timeout" } });
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }
      if (!Number.isInteger(outcome.status)) throw new RecorderViolation("a partner outcome needs a status or timeout");
      rec.emit({ ...effect, outcome: { type: "response", status: outcome.status } });
      return new Response(JSON.stringify(outcome.body ?? {}), { status: outcome.status, headers: { "content-type": "application/json" } });
    } catch (error) {
      if (error instanceof RecorderViolation || error instanceof NotJsonError) rec.violate(error.message);
      throw error;
    }
  };
}
