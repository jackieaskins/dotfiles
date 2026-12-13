import js from "@eslint/js";
import stylistic from "@stylistic/eslint-plugin";
import { defineConfig, globalIgnores } from "eslint/config";
import prettier from "eslint-config-prettier";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import ts from "typescript-eslint";

export default defineConfig([
  globalIgnores(["compiled", "Spoons", "hammerspoon.d.ts"]),

  {
    files: ["**/*.ts"],
    extends: [
      js.configs.recommended,
      ts.configs.strictTypeChecked,
      ts.configs.stylisticTypeChecked,
      stylistic.configs.recommended,
      prettier,
    ],
    plugins: {
      "simple-import-sort": simpleImportSort,
    },
    rules: {
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "object-shorthand": ["error", "always"],

      "@stylistic/quotes": [
        "error",
        "double",
        {
          avoidEscape: true,
          allowTemplateLiterals: "avoidEscape",
        },
      ],

      "simple-import-sort/imports": "error",
      "simple-import-sort/exports": "error",

      "@typescript-eslint/no-unused-vars": "off", // Let Typescript handle unused vars instead
      "no-undef": "off", // Recommended to disable for Typescript projects
    },
    languageOptions: {
      parserOptions: {
        parser: ts.parser,
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },

  {
    files: ["src/twm/engine/**/*.ts", "src/twm/config/**/*.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        {
          name: "hs",
          message:
            "engine/ and config/ must stay free of hs so they run in Node.",
        },
      ],
    },
  },
]);
