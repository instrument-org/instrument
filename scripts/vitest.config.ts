import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    dir: import.meta.dirname,
    globalSetup: ["./test-turn.ts"],
    name: "scripts",
  },
});
