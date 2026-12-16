import { defineConfig } from "rolldown";

export default defineConfig({
  input: "src/plugin.ts",
  output: { dir: "com.aldomacias.codex-deck.sdPlugin/bin", entryFileNames: "plugin.js", format: "esm" },
  transform: { decorator: { legacy: true } },
  platform: "node",
  resolve: { conditionNames: ["node"] },
  plugins: [
    {
      name: "esm",
      generateBundle() {
        this.emitFile({ fileName: "package.json", source: '{"type":"module"}', type: "asset" });
      },
    },
  ],
});
