// Minimal YAML reader for aws/template.yaml, Node.js built-ins only (no YAML package is installed in CI for the
// repository script tests). It reads the subset that file is written in and throws on anything else, so a construct
// it does not understand fails loudly instead of being read wrongly:
//   * block mappings and block sequences, indented with spaces;
//   * plain, "double-quoted" and 'single-quoted' scalars, single-line flow sequences of scalars, and `>-` / `>`
//     folded block scalars;
//   * CloudFormation short-form tags on a scalar: !Ref, !GetAtt (dotted) and !Sub, which become the long-form
//     objects ({ Ref }, { "Fn::GetAtt": [...] }, { "Fn::Sub": ... }); any other tag becomes { "Fn::<Tag>": value }.
// Not supported: anchors and aliases, multi-line flow collections, `|` literal blocks, multiple documents, tabs.

function fail(lineNo, message) {
  throw new Error(`YAML subset reader: line ${lineNo}: ${message}`);
}

function stripComment(text) {
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(text[i - 1]))) {
      return text.slice(0, i);
    }
  }
  return text;
}

function splitKey(content, lineNo) {
  let quote = null;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ":" && (i === content.length - 1 || content[i + 1] === " ")) {
      return { key: parseScalar(content.slice(0, i).trim(), lineNo), rest: content.slice(i + 1).trim() };
    }
  }
  return null;
}

function unquoteDouble(text, lineNo) {
  try {
    return JSON.parse(text);
  } catch {
    return fail(lineNo, `cannot read the double-quoted string ${text}`);
  }
}

function splitFlowItems(inner, lineNo) {
  const items = [];
  let quote = null;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[" || ch === "{") {
      fail(lineNo, "nested flow collections are not supported");
    } else if (ch === ",") {
      items.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  items.push(inner.slice(start));
  return items.map((item) => item.trim()).filter((item) => item !== "");
}

export function parseScalar(raw, lineNo = 0) {
  const text = raw.trim();
  if (text === "") return null;
  if (text.startsWith("!")) {
    const match = /^!([A-Za-z]+)\s*(.*)$/.exec(text);
    if (!match) return fail(lineNo, `cannot read the tag in ${text}`);
    const [, tag, body] = match;
    if (body === "") return fail(lineNo, `the tag !${tag} has no value on its line`);
    const value = parseScalar(body, lineNo);
    if (tag === "Ref") return { Ref: value };
    if (tag === "GetAtt") {
      if (typeof value !== "string") return fail(lineNo, "!GetAtt takes a dotted string");
      const dot = value.indexOf(".");
      return { "Fn::GetAtt": dot < 0 ? [value] : [value.slice(0, dot), value.slice(dot + 1)] };
    }
    return { [`Fn::${tag}`]: value };
  }
  if (text.startsWith("&") || text.startsWith("*")) return fail(lineNo, "anchors and aliases are not supported");
  if (text.startsWith("|")) return fail(lineNo, "literal block scalars are not supported");
  if (text.startsWith('"')) return unquoteDouble(text, lineNo);
  if (text.startsWith("'")) {
    if (!text.endsWith("'") || text.length < 2) return fail(lineNo, `unterminated string ${text}`);
    return text.slice(1, -1).replaceAll("''", "'");
  }
  if (text.startsWith("[")) {
    if (!text.endsWith("]")) return fail(lineNo, "a flow sequence must end on its own line");
    return splitFlowItems(text.slice(1, -1), lineNo).map((item) => parseScalar(item, lineNo));
  }
  if (text.startsWith("{")) return text === "{}" ? {} : fail(lineNo, "flow mappings are not supported");
  if (text === "true") return true;
  if (text === "false") return false;
  if (text === "null" || text === "~") return null;
  if (/^-?\d+$/.test(text)) return Number(text);
  if (/^-?\d+\.\d+$/.test(text)) return Number(text);
  return text;
}

function tokenize(source) {
  if (source.includes("\t")) throw new Error("YAML subset reader: tabs are not allowed");
  return source.split(/\r?\n/).map((text, index) => ({ no: index + 1, text }));
}

export function parseYaml(source) {
  const raw = tokenize(source);
  // Content lines only, with the comment removed; block scalar bodies are re-read from `raw` by line number.
  const lines = [];
  for (const { no, text } of raw) {
    const stripped = stripComment(text).replace(/\s+$/, "");
    if (stripped.trim() === "") continue;
    if (/^---|^\.\.\./.test(stripped)) fail(no, "document markers are not supported");
    lines.push({ no, indent: stripped.length - stripped.trimStart().length, content: stripped.trim() });
  }

  let pos = 0;

  function readFolded(parentIndent, headerNo) {
    const parts = [];
    while (pos < lines.length && lines[pos].indent > parentIndent) {
      parts.push(lines[pos].content);
      pos += 1;
    }
    if (parts.length === 0) fail(headerNo, "empty block scalar");
    return parts.join(" ");
  }

  function valueAfterKey(rest, indent, no) {
    if (rest === ">-" || rest === ">") return readFolded(indent, no);
    if (rest === "") {
      const next = lines[pos];
      if (next && (next.indent > indent || (next.indent === indent && next.content.startsWith("- ")))) {
        return parseNode(next.indent);
      }
      return null;
    }
    return parseScalar(rest, no);
  }

  function parseNode(indent) {
    const first = lines[pos];
    if (first.content === "-" || first.content.startsWith("- ")) return parseSequence(indent);
    return parseMapping(indent);
  }

  function parseSequence(indent) {
    const list = [];
    while (pos < lines.length && lines[pos].indent === indent) {
      const line = lines[pos];
      if (!(line.content === "-" || line.content.startsWith("- "))) break;
      const body = line.content.slice(1).trim();
      if (body === "") {
        pos += 1;
        if (!lines[pos] || lines[pos].indent <= indent) fail(line.no, "empty sequence item");
        list.push(parseNode(lines[pos].indent));
      } else if (splitKey(body, line.no) && !body.startsWith("!") && !body.startsWith('"') && !body.startsWith("'")) {
        // "- key: value": the item is a mapping whose first line sits two columns in from the dash.
        const childIndent = indent + (line.content.length - body.length);
        lines[pos] = { no: line.no, indent: childIndent, content: body };
        list.push(parseMapping(childIndent));
      } else {
        pos += 1;
        list.push(parseScalar(body, line.no));
      }
    }
    return list;
  }

  function parseMapping(indent) {
    const map = {};
    while (pos < lines.length && lines[pos].indent === indent) {
      const line = lines[pos];
      if (line.content === "-" || line.content.startsWith("- ")) break;
      const entry = splitKey(line.content, line.no);
      if (!entry) fail(line.no, `expected "key: value", found ${line.content}`);
      if (Object.hasOwn(map, entry.key)) fail(line.no, `duplicate key ${entry.key}`);
      pos += 1;
      map[entry.key] = valueAfterKey(entry.rest, indent, line.no);
    }
    if (pos < lines.length && lines[pos].indent > indent) fail(lines[pos].no, "unexpected indentation");
    return map;
  }

  if (lines.length === 0) return null;
  const result = parseNode(lines[0].indent);
  if (pos < lines.length) fail(lines[pos].no, "unexpected content after the document");
  return result;
}
