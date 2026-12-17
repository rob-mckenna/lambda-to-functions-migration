// Generated values become tokens `<KIND:n>` (tests/golden/README.md, Normalization rule 2).
//
// The harness registers what is generated: an exact value (`literal`) or a pattern. Registration can happen at any time
// before the document is built. Values are first marked with their kind and raw value, so effects can be sorted with the
// tokens reduced to their kind; numbering then counts distinct raw values per kind in the order of first appearance.

const OPEN = "\u0001";
const MID = "\u0002";
const CLOSE = "\u0003";
const MARKER = /\u0001([A-Z_]+)\u0002([^\u0003]*)\u0003/g;
const KIND = /^[A-Z][A-Z_]*$/;

export const TOKEN_KINDS = Object.freeze(["BATCH_ID", "RECEIPT_ID", "IDEMPOTENCY_KEY", "MESSAGE_ID", "TIMESTAMP"]);

export class Tokenizer {
  #literals = [];
  #patterns = [];

  #kind(kind) {
    if (!KIND.test(kind) || !TOKEN_KINDS.includes(kind)) throw new Error(`unknown token kind "${kind}"; the kinds are ${TOKEN_KINDS.join(", ")}`);
  }

  literal(kind, value) {
    this.#kind(kind);
    if (typeof value !== "string" || value === "") throw new Error(`a ${kind} token needs a non-empty string value`);
    if (!this.#literals.some((l) => l.kind === kind && l.value === value)) this.#literals.push({ kind, value });
    return this;
  }

  pattern(kind, regex) {
    this.#kind(kind);
    this.#patterns.push({ kind, regex: new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`) });
    return this;
  }

  get empty() {
    return this.#literals.length === 0 && this.#patterns.length === 0;
  }

  #markString(text) {
    if (this.empty || text === "") return text;
    let parts = [{ text }];
    const literals = [...this.#literals].sort((a, b) => b.value.length - a.value.length);
    for (const { kind, value } of literals) {
      parts = parts.flatMap((part) => {
        if (part.marked) return [part];
        const pieces = part.text.split(value);
        return pieces.flatMap((piece, i) => (i === 0 ? [{ text: piece }] : [{ text: `${OPEN}${kind}${MID}${value}${CLOSE}`, marked: true }, { text: piece }]));
      });
    }
    for (const { kind, regex } of this.#patterns) {
      parts = parts.flatMap((part) => {
        if (part.marked) return [part];
        const out = [];
        let last = 0;
        for (const match of part.text.matchAll(regex)) {
          if (match[0] === "") continue;
          out.push({ text: part.text.slice(last, match.index) });
          out.push({ text: `${OPEN}${kind}${MID}${match[0]}${CLOSE}`, marked: true });
          last = match.index + match[0].length;
        }
        out.push({ text: part.text.slice(last) });
        return out;
      });
    }
    return parts.map((part) => part.text).join("");
  }

  // Deep copy of a JSON value with every registered generated value marked, in strings and in keys.
  mark(value) {
    if (typeof value === "string") return this.#markString(value);
    if (Array.isArray(value)) return value.map((item) => this.mark(item));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [this.#markString(k), this.mark(v)]));
    return value;
  }
}

// `<BATCH_ID:3>` becomes `<BATCH_ID>`, so token numbering can't change a sort order.
export function reduceMarks(text) {
  return text.replace(MARKER, "<$1>");
}

// Numbers the marks of a document, walking it in the order it is written.
export class Numberer {
  #seen = new Map();
  #counts = new Map();

  #token(kind, raw) {
    const id = `${kind}\u0000${raw}`;
    if (!this.#seen.has(id)) {
      const n = (this.#counts.get(kind) ?? 0) + 1;
      this.#counts.set(kind, n);
      this.#seen.set(id, n);
    }
    return `<${kind}:${this.#seen.get(id)}>`;
  }

  #string(text) {
    return text.replace(MARKER, (_, kind, raw) => this.#token(kind, raw));
  }

  visit(value) {
    if (typeof value === "string") return this.#string(value);
    if (Array.isArray(value)) return value.map((item) => this.visit(item));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [this.#string(k), this.visit(v)]));
    return value;
  }
}
