import { describe, expect, it } from "vitest";

import { parseJsonc } from "./jsonc";

const value = (text: string) => {
  const result = parseJsonc(text);
  if ("error" in result) throw new Error(result.error);
  return result.value;
};

const error = (text: string) => {
  const result = parseJsonc(text);
  return "error" in result ? result.error : undefined;
};

describe("parseJsonc", () => {
  it("parses plain JSON as JSON.parse does", () => {
    const text = JSON.stringify({
      a: [1, -2.5, 3e2, true, false, null],
      b: { c: 'd\n"e"\\ é \t', "": {} },
      f: [],
    });
    expect(value(text)).toEqual(JSON.parse(text));
    expect(value(' "\\u00e9\\/" ')).toBe("é/");
  });

  it("ignores line comments", () => {
    expect(
      value('// top\n{\n  "a": 1, // after\n  // alone\n  "b": 2\n}// end'),
    ).toEqual({ a: 1, b: 2 });
  });

  it("ignores block comments, on one line or several", () => {
    expect(value('/* top */ { /* a\n b */ "a": /**/ 1 /* * / */ }')).toEqual({
      a: 1,
    });
  });

  it("leaves comments and commas inside strings alone", () => {
    expect(
      value(
        '{ "url": "https://example.com", "b": "/* no */", "c": "a,]", "d": "x,}" }',
      ),
    ).toEqual({
      url: "https://example.com",
      b: "/* no */",
      c: "a,]",
      d: "x,}",
    });
  });

  it("reads escaped quotes inside strings", () => {
    expect(value('["a\\"// b", "\\\\", "c\\"," ]')).toEqual([
      'a"// b',
      "\\",
      'c",',
    ]);
  });

  it("allows a trailing comma in an array or an object", () => {
    expect(value("[1, 2,]")).toEqual([1, 2]);
    expect(value('{ "a": 1, }')).toEqual({ a: 1 });
    expect(value('{ "a": [ { "b": [], }, ], }')).toEqual({ a: [{ b: [] }] });
  });

  it("allows comments between a trailing comma and its bracket", () => {
    expect(value("[1, // one\n /* end */ ]")).toEqual([1]);
    expect(value('{ "a": 1, /* end */\n // really\n}')).toEqual({ a: 1 });
  });

  it("rejects a comma that isn't trailing", () => {
    expect(error("[1,, 2]")).toBe(
      'line 1, column 4: expected a value, not ","',
    );
    expect(error("[,]")).toBe('line 1, column 2: expected a value, not ","');
    expect(error("{,}")).toBe(
      'line 1, column 2: expected a key in double quotes, not ","',
    );
    expect(error("[1 2]")).toBe(
      'line 1, column 4: expected "," or "]", not "2"',
    );
  });

  it("reports an unterminated comment where it starts", () => {
    expect(error('{\n  "a": 1 /* never\n  ends\n}')).toBe(
      "line 2, column 10: unterminated comment",
    );
  });

  it("reports an unterminated string where it starts", () => {
    expect(error('{ "a": "b\n}')).toBe("line 1, column 8: unterminated string");
    expect(error('"abc')).toBe("line 1, column 1: unterminated string");
  });

  it("counts lines and columns after comments", () => {
    const text = '/* one\n two */ {\n  // three\n  "a": tru\n}';
    expect(error(text)).toBe('line 4, column 8: expected a value, not "tru"');
  });

  it("reports other mistakes with their positions", () => {
    expect(error("")).toBe(
      "line 1, column 1: expected a value, not the end of the file",
    );
    expect(error('{ "a" 1 }')).toBe('line 1, column 7: expected ":", not "1"');
    expect(error("{ a: 1 }")).toBe(
      'line 1, column 3: expected a key in double quotes, not "a"',
    );
    expect(error("[1] [2]")).toBe(
      'line 1, column 5: unexpected "[" after the end of the value',
    );
    expect(error("[01]")).toBe(
      'line 1, column 3: expected "," or "]", not "1"',
    );
    expect(error('"\\x"')).toBe("line 1, column 2: bad escape \\x");
    expect(error("[1, 2")).toBe(
      'line 1, column 6: expected "," or "]", not the end of the file',
    );
  });

  it("rejects a duplicate key", () => {
    expect(error('{ "a": 1,\n  "a": 2 }')).toBe(
      'line 2, column 3: duplicate key "a"',
    );
  });

  it("keeps __proto__ as a key like any other", () => {
    const parsed = value('{ "__proto__": { "polluted": true } }') as object;
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.keys(parsed)).toEqual(["__proto__"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
