import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LuaParseError, parseLuaTable } from "../src/core/lua";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/koreader/${name}`, import.meta.url), "utf8");
type T = Record<string, unknown>;

describe("parseLuaTable", () => {
  it("parses a v2026-style sidecar", () => {
    const v = parseLuaTable(fixture("v2026.lua")) as T;
    const anns = v.annotations as T[];
    expect(Array.isArray(anns)).toBe(true);
    expect(anns).toHaveLength(3);
    expect(anns[0].pos0).toBe("/body/DocFragment[14]/body/div/p[23]/text().120");
    expect(anns[0].color).toBe("red");
    expect(anns[0].datetime).toBe("2026-11-16 14:02:03");
    expect(anns[0].pageno).toBe(45);
    // backslash-newline, \\ and \ddd UTF-8 bytes
    expect(anns[0].note).toBe("First line\nsecond line with \\ backslash and café");
    expect(anns[0].chapter).toBe("Prologue \"1:1–20\"");
    // long string
    expect(anns[2].text).toBe("spanning\ntwo paragraphs");
    expect((v.doc_props as T).title).toBe("Synthetic Book");
    expect(v.percent_finished).toBe(0.25);
    expect(v.cre_dom_version).toBe(20240114);
  });

  it("handles values, escapes and keys", () => {
    // a nil leaves a hole: not a sequence any more, so an object keyed by index
    expect(parseLuaTable('return { "a", 2, true, false, nil, -3.5e2, 0x1F, }')).toEqual({ 1: "a", 2: 2, 3: true, 4: false, 6: -350, 7: 31 });
    expect(parseLuaTable('return { "a", 2 }')).toEqual(["a", 2]);
    expect(parseLuaTable('return { [1] = "x"; [2] = "y" }')).toEqual(["x", "y"]);
    expect(parseLuaTable('return { ["k"] = { }, [true] = 1 }')).toEqual({ k: [], true: 1 });
    expect(parseLuaTable('return { ["s"] = "\\a\\t\\x41\\65\\066\\u{48}\\z   \n  end\\\'\\0" }')).toEqual({ s: "\x07\tAAB" + "Hend'\0" });
    expect(parseLuaTable("return { ['q'] = 'single' }")).toEqual({ q: "single" });
    expect(parseLuaTable("return { [ [==[k]==] ] = [==[\nx]]y]==] }")).toEqual({ k: "x]]y" });
    expect(parseLuaTable("--[[ block\ncomment ]] return { 1 } -- trailing")).toEqual([1]);
  });

  it("does not let keys reach Object.prototype", () => {
    const v = parseLuaTable('return { ["__proto__"] = { ["polluted"] = true } }') as T;
    expect(({} as T).polluted).toBeUndefined();
    expect(Object.keys(v)).toEqual(["__proto__"]);
  });

  it("rejects code", () => {
    expect(() => parseLuaTable('return { x = os.execute("rm") }')).toThrow(LuaParseError);
    expect(() => parseLuaTable('return { ["x"] = os.execute("rm") }')).toThrow(LuaParseError);
    expect(() => parseLuaTable('return { ["x"] = 1 + 2 }')).toThrow(LuaParseError);
    expect(() => parseLuaTable('return { ["x"] = ("a"):rep(3) }')).toThrow(LuaParseError);
    expect(() => parseLuaTable('return { ["x"] = function() end }')).toThrow(LuaParseError);
    expect(() => parseLuaTable('os.execute("rm") return { }')).toThrow(LuaParseError);
    expect(() => parseLuaTable("return { } os.exit()")).toThrow(LuaParseError);
    expect(() => parseLuaTable('return { ["x"] = "unterminated }')).toThrow(LuaParseError);
    expect(() => parseLuaTable('return { ["x"] = "bad \\q escape" }')).toThrow(LuaParseError);
    expect(() => parseLuaTable("return " + "{".repeat(500) + "}".repeat(500))).toThrow(LuaParseError);
    expect(() => parseLuaTable(fixture("malformed.lua"))).toThrow(LuaParseError);
  });
});
