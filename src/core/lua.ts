/**
 * A strict parser for Lua *data* files such as KOReader sidecars (`metadata.epub.lua`).
 *
 * Accepts exactly `return <table>` (comments allowed anywhere whitespace is), where a table holds
 * `["key"] = value`, `[n] = value`, `[true] = value` or bare (positional) values separated by `,`
 * or `;`. Values: tables, strings (`"…"`/`'…'` with Lua escapes, long strings `[[…]]`/`[==[…]==]`),
 * numbers (decimal, exponent, hex, with an optional leading minus), `true`, `false`, `nil`.
 * Anything else — identifiers, calls, operators, `name = value` fields — is a LuaParseError.
 * Nothing is ever evaluated.
 *
 * Result: a table whose keys are exactly 1..n becomes an array (an empty table is `[]`); any other
 * table becomes a null-prototype object keyed by the stringified keys. `nil` values are dropped.
 */

export class LuaParseError extends Error {
  constructor(message: string, public offset: number) {
    super(`${message} at offset ${offset}`);
    this.name = "LuaParseError";
  }
}

const MAX_DEPTH = 64;
type Key = string | number | boolean;

export function parseLuaTable(src: string): unknown {
  return new Parser(src).parse();
}

class Parser {
  private i = 0;
  private depth = 0;
  constructor(private s: string) {}

  parse(): unknown {
    this.ws();
    if (!this.word("return")) this.fail("expected 'return'");
    this.ws();
    if (this.s[this.i] !== "{") this.fail("expected a table after 'return'");
    const v = this.table();
    this.ws();
    if (this.s[this.i] === ";") { this.i++; this.ws(); }
    if (this.i !== this.s.length) this.fail("unexpected trailing input");
    return v;
  }

  private fail(msg: string): never {
    throw new LuaParseError(msg, this.i);
  }

  /** Keyword `w` not followed by an identifier character. */
  private word(w: string): boolean {
    if (!this.s.startsWith(w, this.i) || /[A-Za-z0-9_]/.test(this.s[this.i + w.length] ?? "")) return false;
    this.i += w.length;
    return true;
  }

  /** Skip whitespace and comments. */
  private ws(): void {
    for (;;) {
      const c = this.s[this.i];
      if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f" || c === "\v" || c === "﻿") { this.i++; continue; }
      if (c === "-" && this.s[this.i + 1] === "-") {
        this.i += 2;
        const lvl = this.longOpen();
        if (lvl >= 0) { this.longBody(lvl); continue; }
        while (this.i < this.s.length && this.s[this.i] !== "\n") this.i++;
        continue;
      }
      return;
    }
  }

  /** At `[` followed by `=`* and `[`: consume the opener and return its level; else -1 (nothing consumed). */
  private longOpen(): number {
    if (this.s[this.i] !== "[") return -1;
    let j = this.i + 1;
    while (this.s[j] === "=") j++;
    if (this.s[j] !== "[") return -1;
    const lvl = j - this.i - 1;
    this.i = j + 1;
    return lvl;
  }

  private atLongOpen(): boolean {
    let j = this.i + 1;
    while (this.s[j] === "=") j++;
    return this.s[this.i] === "[" && this.s[j] === "[";
  }

  private longBody(lvl: number): string {
    const close = "]" + "=".repeat(lvl) + "]";
    const end = this.s.indexOf(close, this.i);
    if (end < 0) this.fail("unterminated long string or comment");
    let body = this.s.slice(this.i, end);
    this.i = end + close.length;
    // a newline right after the opener is not part of the string
    if (body.startsWith("\r\n") || body.startsWith("\n\r")) body = body.slice(2);
    else if (body.startsWith("\n") || body.startsWith("\r")) body = body.slice(1);
    return body;
  }

  private table(): unknown {
    if (++this.depth > MAX_DEPTH) this.fail("tables nested too deeply");
    this.i++; // {
    const entries = new Map<Key, unknown>();
    let pos = 1;
    for (;;) {
      this.ws();
      const c = this.s[this.i];
      if (c === "}") { this.i++; break; }
      if (c === undefined) this.fail("unterminated table");
      let key: Key;
      if (c === "[" && !this.atLongOpen()) {
        this.i++;
        this.ws();
        const k = this.value();
        this.ws();
        if (this.s[this.i] !== "]") this.fail("expected ']'");
        this.i++;
        this.ws();
        if (this.s[this.i] !== "=") this.fail("expected '='");
        this.i++;
        this.ws();
        if (k === null || (typeof k === "number" && Number.isNaN(k))) this.fail("invalid table key");
        if (typeof k !== "string" && typeof k !== "number" && typeof k !== "boolean") this.fail("invalid table key");
        key = k;
        const v = this.value();
        if (v === null) entries.delete(key); else entries.set(key, v);
      } else {
        // positional value (a long-string opener `[[` lands here too)
        const v = this.value();
        key = pos++;
        if (v === null) entries.delete(key); else entries.set(key, v);
      }
      this.ws();
      const sep = this.s[this.i];
      if (sep === "," || sep === ";") { this.i++; continue; }
      if (sep === "}") { this.i++; break; }
      this.fail("expected ',' or '}'");
    }
    this.depth--;
    return toJs(entries);
  }

  /** A value; Lua `nil` is returned as null. */
  private value(): unknown {
    const c = this.s[this.i];
    if (c === "{") return this.table();
    if (c === '"' || c === "'") return this.quoted(c);
    if (c === "[") {
      const lvl = this.longOpen();
      if (lvl < 0) this.fail("unexpected '['");
      return this.longBody(lvl);
    }
    if (c === "-" || c === "." || (c !== undefined && c >= "0" && c <= "9")) return this.number();
    if (this.word("true")) return true;
    if (this.word("false")) return false;
    if (this.word("nil")) return null;
    this.fail("unexpected token");
  }

  private number(): number {
    const m = /^-?(?:0[xX](?:[0-9a-fA-F]+(?:\.[0-9a-fA-F]*)?|\.[0-9a-fA-F]+)(?:[pP][+-]?\d+)?|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/.exec(this.s.slice(this.i, this.i + 64));
    if (!m) this.fail("bad number");
    const t = m[0];
    if (/[A-Za-z0-9_.]/.test(this.s[this.i + t.length] ?? "")) this.fail("bad number");
    this.i += t.length;
    const neg = t.startsWith("-");
    const body = neg ? t.slice(1) : t;
    let n: number;
    if (/^0[xX]/.test(body)) {
      const hm = /^0[xX]([0-9a-fA-F]*)(?:\.([0-9a-fA-F]*))?(?:[pP]([+-]?\d+))?$/.exec(body)!;
      n = parseInt(hm[1] || "0", 16);
      if (hm[2]) n += parseInt(hm[2], 16) / 16 ** hm[2].length;
      if (hm[3]) n *= 2 ** Number(hm[3]);
    } else n = Number(body);
    if (!Number.isFinite(n)) this.fail("bad number");
    return neg ? -n : n;
  }

  /** A quoted string; bytes from escapes are collected and decoded as UTF-8 at the end. */
  private quoted(q: string): string {
    this.i++;
    const bytes: number[] = [];
    const enc = new TextEncoder();
    const pushText = (t: string) => { for (const b of enc.encode(t)) bytes.push(b); };
    for (;;) {
      const c = this.s[this.i];
      if (c === undefined || c === "\n" || c === "\r") this.fail("unterminated string");
      if (c === q) { this.i++; break; }
      if (c !== "\\") {
        const cp = this.s.codePointAt(this.i)!;
        const ch = String.fromCodePoint(cp);
        pushText(ch);
        this.i += ch.length;
        continue;
      }
      this.i++;
      const e = this.s[this.i];
      const simple: Record<string, number> = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, "\\": 92, '"': 34, "'": 39 };
      if (e !== undefined && e in simple) { bytes.push(simple[e]); this.i++; continue; }
      if (e === "\n" || e === "\r") {
        // backslash-newline (how %q writes a newline); \r\n and \n\r count as one
        bytes.push(10);
        this.i++;
        const n = this.s[this.i];
        if ((n === "\n" || n === "\r") && n !== e) this.i++;
        continue;
      }
      if (e === "x") {
        const h = /^[0-9a-fA-F]{2}/.exec(this.s.slice(this.i + 1, this.i + 3));
        if (!h) this.fail("bad \\x escape");
        bytes.push(parseInt(h[0], 16));
        this.i += 3;
        continue;
      }
      if (e === "z") {
        this.i++;
        while (/[ \t\n\r\f\v]/.test(this.s[this.i] ?? "")) this.i++;
        continue;
      }
      if (e === "u") {
        const u = /^\{([0-9a-fA-F]{1,8})\}/.exec(this.s.slice(this.i + 1, this.i + 12));
        if (!u) this.fail("bad \\u escape");
        const cp = parseInt(u[1], 16);
        if (cp > 0x10ffff) this.fail("bad \\u escape");
        pushText(cp >= 0xd800 && cp <= 0xdfff ? "�" : String.fromCodePoint(cp));
        this.i += 1 + u[0].length;
        continue;
      }
      if (e !== undefined && e >= "0" && e <= "9") {
        const d = /^\d{1,3}/.exec(this.s.slice(this.i, this.i + 3))![0];
        const n = Number(d);
        if (n > 255) this.fail("decimal escape too large");
        bytes.push(n);
        this.i += d.length;
        continue;
      }
      this.fail("invalid escape");
    }
    return new TextDecoder("utf-8").decode(new Uint8Array(bytes));
  }
}

function toJs(entries: Map<Key, unknown>): unknown {
  const n = entries.size;
  let seq = true;
  for (let k = 1; k <= n; k++) if (!entries.has(k)) { seq = false; break; }
  if (seq) return Array.from({ length: n }, (_, k) => entries.get(k + 1));
  const out = Object.create(null) as Record<string, unknown>;
  for (const [k, v] of entries) out[String(k)] = v;
  return out;
}
