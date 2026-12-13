import { format } from "prettier";
import { createGenerator } from "ts-json-schema-generator";
import { describe, expect, it } from "vitest";

// Same options as the `gen-schema` script, and the same keywords added after
// (scripts/schema-jsonc.mjs). Paths are relative to the repo root, where
// Vitest runs.
function generateSchema(): string {
  const schema = createGenerator({
    path: "src/twm/config/json.ts",
    type: "TwmJson",
    tsconfig: "tsconfig.json",
    skipTypeCheck: true,
    topRef: false,
  }).createSchema("TwmJson");
  return JSON.stringify(
    {
      ...(sortKeys(schema) as object),
      allowComments: true,
      allowTrailingCommas: true,
    },
    null,
    2,
  );
}

// The CLI writes keys sorted; the API keeps them in source order.
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, v]) => [key, sortKeys(v)]),
  );
}

describe("twm.schema.json", () => {
  it("matches the JSON config's types (run `npm run gen-schema` if not)", async () => {
    const schema = await format(generateSchema(), { parser: "json" });
    await expect(schema).toMatchFileSnapshot("../../../twm.schema.json");
  });
});
