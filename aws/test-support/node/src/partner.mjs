import { NotJsonError, parseJsonObject } from "./canonical.mjs";
import { RecorderViolation } from "./errors.mjs";

// The partner API as a fetch-compatible function. Each call is one `http.call` effect (one per attempt), so a retry
// shows as the next numbered attempt. The outcome comes from a script; no call leaves the process and nothing waits.
//
// script: a function ({ attempt, method, path, body }) => outcome, or an array of outcomes indexed by attempt (the last
// one repeats). An outcome is `{ status, body? }` or `{ timeout: true }`.
//
// The timeout comes from the code under test. fetch exposes only an AbortSignal, whose duration can't be read, so
// `trackSignalTimeouts` wraps AbortSignal.timeout while an invocation runs and remembers the duration of every signal
// it creates. The stub reads the request's `init.signal` and fails a request with no signal, or with a signal that
// wasn't made by AbortSignal.timeout (or AbortSignal.any over such signals) during the invocation.
//
// `timeoutMs` is optional: the value the test expects the function to use. A different value from the code is a violation.

const TIMEOUTS = new WeakMap();
let tracking = null;

// Wraps AbortSignal.timeout and AbortSignal.any until the returned function is called. Calls nest and may overlap
// (interleaved invocations), so the originals come back when the last one releases.
//
// A signal made by AbortSignal.any aborts at the first of its inputs, so its timeout is the smallest timeout among the
// inputs that have one. Inputs without a timeout (an AbortController the code aborts itself) add none. With no timed
// input at all, the combined signal has no timeout, and the stub reports it.
export function trackSignalTimeouts() {
  if (!tracking) {
    const original = { timeout: AbortSignal.timeout, any: AbortSignal.any };
    AbortSignal.timeout = function timeout(ms) {
      const signal = original.timeout.call(AbortSignal, ms);
      TIMEOUTS.set(signal, ms);
      return signal;
    };
    if (original.any) {
      AbortSignal.any = function any(signals) {
        const inputs = [...signals];
        const combined = original.any.call(AbortSignal, inputs);
        const timeouts = inputs.map((signal) => TIMEOUTS.get(signal)).filter((ms) => ms !== undefined);
        if (timeouts.length > 0) TIMEOUTS.set(combined, Math.min(...timeouts));
        return combined;
      };
    }
    tracking = { original, holders: 0 };
  }
  tracking.holders += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    tracking.holders -= 1;
    if (tracking.holders === 0) {
      AbortSignal.timeout = tracking.original.timeout;
      if (tracking.original.any) AbortSignal.any = tracking.original.any;
      tracking = null;
    }
  };
}

export function createPartnerFetch(rec, { script, timeoutMs: declared, idempotencyHeader = "Idempotency-Key" }) {
  if (declared !== undefined && (!Number.isInteger(declared) || declared < 1)) throw new Error("partnerStub: timeoutMs, when given, is a positive integer");
  const outcomeOf = typeof script === "function" ? script : (call) => script[Math.min(call.attempt, script.length) - 1];

  return async function fetchStub(input, init = {}) {
    const url = new URL(typeof input === "string" ? input : (input.url ?? String(input)));
    const method = String(init.method ?? input.method ?? "GET").toUpperCase();
    try {
      rec.estate.resolve("partner", url.origin, "HTTP request host");
      if (!["GET", "POST", "PUT"].includes(method)) throw new RecorderViolation(`HTTP ${method} isn't a recorded method (GET, POST, PUT)`);
      if (!init.signal) throw new RecorderViolation(`HTTP ${method} ${url.pathname}: the request has no timeout; pass signal: AbortSignal.timeout(ms) (hazard H09)`);
      const timeoutMs = TIMEOUTS.get(init.signal);
      if (timeoutMs === undefined) {
        throw new RecorderViolation(`HTTP ${method} ${url.pathname}: the request's signal has no timeout the recorder can read; create it with AbortSignal.timeout(ms) during the invocation (hazard H09)`);
      }
      if (declared !== undefined && declared !== timeoutMs) {
        throw new RecorderViolation(`HTTP ${method} ${url.pathname}: the code sets a ${timeoutMs} ms timeout but the test declares ${declared} ms`);
      }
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
