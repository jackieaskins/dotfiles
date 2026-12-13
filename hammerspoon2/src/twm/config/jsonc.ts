// A parser for JSONC: JSON with `//` and `/* */` comments and trailing commas,
// as `twm.jsonc` is written. It's its own parser rather than comments stripped
// before `JSON.parse`, because JavaScriptCore's `JSON.parse` errors don't say
// where the mistake is, and an error without a line is no help in a long file.

export type JsoncResult = { value: unknown } | { error: string };

/**
 * Parses `text` as JSONC. An error starts with its line and column, as an
 * editor counts them.
 */
export function parseJsonc(text: string): JsoncResult {
  const parser = new Parser(text);
  try {
    return { value: parser.document() };
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    const { line, column } = position(text, parser.errorAt);
    return {
      error: `line ${String(line)}, column ${String(column)}: ${e.message}`,
    };
  }
}

/** Line and column, from 1, of `index` in `text`. */
function position(
  text: string,
  index: number,
): { line: number; column: number } {
  const before = text.slice(0, index).split("\n");
  return { line: before.length, column: (before.at(-1)?.length ?? 0) + 1 };
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const WORD = /[\w$]+/y;
const ESCAPES: Partial<Record<string, string>> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

class Parser {
  private i = 0;
  /** Where the error that was thrown is. */
  errorAt = 0;

  constructor(private readonly text: string) {}

  document(): unknown {
    this.skip();
    const value = this.value();
    this.skip();
    if (this.i < this.text.length) {
      this.fail(`unexpected ${this.describe()} after the end of the value`);
    }
    return value;
  }

  private value(): unknown {
    const c = this.text[this.i];
    if (c === "{") return this.object();
    if (c === "[") return this.array();
    if (c === '"') return this.string();
    if (c === "-" || (c >= "0" && c <= "9")) return this.number();
    WORD.lastIndex = this.i;
    const word = WORD.exec(this.text)?.[0];
    if (word === "true" || word === "false" || word === "null") {
      this.i += word.length;
      return word === "true" ? true : word === "false" ? false : null;
    }
    return this.fail(`expected a value, not ${this.describe()}`);
  }

  private object(): Record<string, unknown> {
    const object: Record<string, unknown> = {};
    this.i++;
    this.skip();
    while (this.text[this.i] !== "}") {
      if (this.text[this.i] !== '"') {
        this.fail(`expected a key in double quotes, not ${this.describe()}`);
      }
      const keyAt = this.i;
      const key = this.string();
      if (Object.hasOwn(object, key)) {
        this.i = keyAt;
        this.fail(`duplicate key ${JSON.stringify(key)}`);
      }
      this.skip();
      this.expect(":");
      this.skip();
      // Like JSON.parse, so that "__proto__" is a key like any other.
      Object.defineProperty(object, key, {
        value: this.value(),
        enumerable: true,
        writable: true,
        configurable: true,
      });
      if (!this.separator("}")) break;
    }
    this.i++;
    return object;
  }

  private array(): unknown[] {
    const array: unknown[] = [];
    this.i++;
    this.skip();
    while (this.text[this.i] !== "]") {
      array.push(this.value());
      if (!this.separator("]")) break;
    }
    this.i++;
    return array;
  }

  /**
   * After an entry: skips a comma and whatever follows it, and says whether
   * another entry may follow. Leaves `i` at `close` when the list ends.
   */
  private separator(close: string): boolean {
    this.skip();
    if (this.text[this.i] === ",") {
      this.i++;
      this.skip();
      return true;
    }
    if (this.text[this.i] !== close) {
      this.fail(`expected "," or "${close}", not ${this.describe()}`);
    }
    return false;
  }

  private string(): string {
    const start = this.i;
    let out = "";
    this.i++;
    for (;;) {
      const c = this.text[this.i] as string | undefined;
      if (c === undefined || c === "\n" || c === "\r") {
        this.i = start;
        this.fail("unterminated string");
      }
      if (c === '"') break;
      if (c < " ")
        this.fail(`control character ${JSON.stringify(c)} in string`);
      if (c === "\\") {
        const e = this.text[this.i + 1] as string | undefined;
        if (e === "u") {
          const hex = this.text.slice(this.i + 2, this.i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail("bad \\u escape");
          out += String.fromCharCode(parseInt(hex, 16));
          this.i += 6;
          continue;
        }
        const escaped = e === undefined ? undefined : ESCAPES[e];
        if (escaped === undefined) this.fail(`bad escape \\${e ?? ""}`);
        out += escaped;
        this.i += 2;
        continue;
      }
      out += c;
      this.i++;
    }
    this.i++;
    return out;
  }

  private number(): number {
    NUMBER.lastIndex = this.i;
    const match = NUMBER.exec(this.text)?.[0];
    if (match === undefined)
      return this.fail(`expected a value, not ${this.describe()}`);
    this.i += match.length;
    return Number(match);
  }

  /** Skips whitespace and comments. */
  private skip(): void {
    for (;;) {
      const c = this.text[this.i];
      if (c === " " || c === "\t" || c === "\n" || c === "\r") {
        this.i++;
      } else if (this.text.startsWith("//", this.i)) {
        const end = this.text.indexOf("\n", this.i);
        this.i = end === -1 ? this.text.length : end;
      } else if (this.text.startsWith("/*", this.i)) {
        const end = this.text.indexOf("*/", this.i + 2);
        if (end === -1) this.fail("unterminated comment");
        this.i = end + 2;
      } else {
        return;
      }
    }
  }

  private expect(c: string): void {
    if (this.text[this.i] !== c) {
      this.fail(`expected "${c}", not ${this.describe()}`);
    }
    this.i++;
  }

  /** What's at `i`, for an error. */
  private describe(): string {
    if (this.i >= this.text.length) return "the end of the file";
    WORD.lastIndex = this.i;
    const word = WORD.exec(this.text)?.[0];
    return JSON.stringify(word ?? this.text[this.i]);
  }

  private fail(message: string): never {
    this.errorAt = this.i;
    throw new SyntaxError(message);
  }
}
