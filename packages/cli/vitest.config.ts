import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // These tests are about the words. No terminal may change their result.
    env: { NO_COLOR: "1", FORCE_COLOR: "" },
    include: ["test/**/*.test.ts"],
  },
});
