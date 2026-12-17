import { createHash } from "node:crypto";

// Canonical JSON for the golden files (tests/golden/README.md, Normalization rule 4): keys sorted, numbers rounded to
// 6 decimal places and written without an exponent, no NaN or infinity.

export class NotJsonError extends Error {
  constructor(message) {
    super(message);
    this.name = "NotJsonError";
  }
}

function canonNumber(n, at) {
  if (!Number.isFinite(n)) throw new NotJsonError(`${at}: ${n} can't be recorded`);
  const rounded = Number(n.toFixed(6));
  const result = Object.is(rounded, -0) ? 0 : rounded;
  if (/e/i.test(String(result))) throw new NotJsonError(`${at}: ${n} needs an exponent to be written`);
  return result;
}

export function canon(value, at = "$") {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return canonNumber(value, at);
  if (Array.isArray(value)) return value.map((item, i) => canon(item, `${at}[${i}]`));
  if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = canon(value[key], `${at}.${key}`);
    }
    return out;
  }
  throw new NotJsonError(`${at}: a ${value === undefined ? "undefined value" : (value?.constructor?.name ?? typeof value)} isn't JSON`);
}

export function canonicalString(value) {
  return JSON.stringify(canon(value));
}

export function parseJson(text, what) {
  try {
    return JSON.parse(text);
  } catch {
    throw new NotJsonError(`${what} isn't valid JSON`);
  }
}

// A queue, event or hand-off body that was a JSON string on the wire is recorded as the parsed object.
export function parseJsonObject(text, what) {
  const value = parseJson(text, what);
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new NotJsonError(`${what} isn't a JSON object`);
  return value;
}

export function toBytes(body, what) {
  if (typeof body === "string") return Buffer.from(body, "utf8");
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  throw new NotJsonError(`${what}: expected a string or bytes, got ${body?.constructor?.name ?? typeof body}`);
}

// Digest of an object body: UTF-8 bytes with LF line ends (CRLF is normalized first).
export function contentDigest(bytes) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replaceAll("\r\n", "\n");
  const normalized = Buffer.from(text, "utf8");
  const lineCount = text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  return {
    byteLength: normalized.byteLength,
    lineCount,
    sha256: createHash("sha256").update(normalized).digest("hex"),
  };
}

// An SDK v3 streaming body (Readable, web stream, async iterable) or a string or bytes, read fully.
export async function readBody(body, what) {
  if (typeof body === "string" || body instanceof Uint8Array) return toBytes(body, what);
  if (body && typeof body[Symbol.asyncIterator] === "function") {
    const chunks = [];
    for await (const chunk of body) chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : Buffer.from(chunk));
    return Buffer.concat(chunks);
  }
  throw new NotJsonError(`${what}: can't read a ${body?.constructor?.name ?? typeof body} body`);
}
