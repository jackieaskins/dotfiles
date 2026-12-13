// Run by `npm run gen-schema` after the generator: marks twm.schema.json as a
// schema for JSONC, so editors that follow VS Code's JSON language service
// don't flag comments or trailing commas. The generator can't emit these
// keywords. They only count at the root of a schema whose root isn't a
// `$ref` (draft-07 ignores keys beside one), hence `--no-top-ref`.
// src/twm/config/json.test.ts adds the same ones.

import { readFileSync, writeFileSync } from "node:fs";

const path = "twm.schema.json";
const schema = JSON.parse(readFileSync(path, "utf8"));
schema.allowComments = true;
schema.allowTrailingCommas = true;
writeFileSync(path, JSON.stringify(schema, null, 2));
