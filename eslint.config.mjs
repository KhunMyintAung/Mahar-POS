import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Electron's main/preload and Node launchers are deliberately CommonJS.
  {
    files: [
      "electron/**/*.js", "electron/**/*.cjs", "scripts/**/*.cjs",
      // Legacy Node generators retain their existing .js entry-point names.
      "marketing/deck-src/build-deck.js", "marketing/deck-src/hybrid-tail.js", "marketing/posts/make-posts.js",
    ],
    languageOptions: { sourceType: "commonjs" },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    ".deploy/**",
    // The device engine: generated Prisma client and the built bundle.
    "src/generated/**",
    "public/device/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "release/**",
    ".desktop-check/**",
    "electron/node_modules/**",
  ]),
]);

export default eslintConfig;
