import { defineConfig } from "@playwright/test";

// Each test starts its own server; see e2e/server.ts.
export default defineConfig({
  testDir: "e2e",
  timeout: 45_000,
  use: { viewport: { width: 1280, height: 860 } },
});
