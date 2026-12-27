import { test as base } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export { expect } from "@playwright/test";

const FIRST_PORT = Number(process.env.E2E_PORT ?? 8765);

/** Each test gets its own server, database and copy of the packs, so tests can't see each other's
 * quizzes or edits. Serves the built frontend (run `npm run build` first). */
export const test = base.extend({
  baseURL: async ({}, use, info) => {
    const port = FIRST_PORT + info.parallelIndex;
    const url = `http://127.0.0.1:${port}`;
    const dir = mkdtempSync(join(tmpdir(), "mequizme-e2e-"));
    const args = ["run", "--project", "../backend", "python", "../backend/tests/e2e_server.py", String(port), dir];
    const posix = process.platform !== "win32";
    // Its own process group on Linux/macOS, so stopping `uv` also stops the Python it started.
    const server = spawn("uv", args, { detached: posix, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    server.stdout.on("data", (d) => (log += d));
    server.stderr.on("data", (d) => (log += d));
    server.on("error", (e) => (log += e));
    const exited = once(server, "exit").catch(() => {});
    try {
      const giveUp = Date.now() + 25_000;
      // Wait for our own server's log line: a health check could be answered by some other server on this port.
      while (!log.includes("Uvicorn running on")) {
        if (server.exitCode !== null || server.pid === undefined || Date.now() > giveUp)
          throw new Error(`the test server didn't start on ${url}:\n${log}`);
        await new Promise((r) => setTimeout(r, 50));
      }
      await use(url);
    } finally {
      if (server.pid !== undefined && server.exitCode === null) {
        if (posix) process.kill(-server.pid, "SIGKILL");
        else spawnSync("taskkill", ["/T", "/F", "/PID", String(server.pid)]);
        await exited;
      }
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  },
});
