import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("CLI accepts argument and piped prompts, applies a tool call, and separates output streams", async () => {
  const project = await mkdtemp(join(tmpdir(), "small-agent-cli-"));
  const cli = join(import.meta.dir, "../src/cli.ts");
  const stub = join(project, "offline-fetch.js");
  try {
    await writeFile(join(project, "AGENTS.md"), "Keep the test fixture small.");
    await writeFile(stub, `
      globalThis.fetch = async (url, init) => {
        const request = JSON.parse(init.body);
        if (String(url) !== "https://api.openai.com/v1/responses") throw Error("Unexpected endpoint");
        if (!request.instructions.includes("Keep the test fixture small.")) throw Error("Missing instructions");
        if (request.input[0].content !== "Make the file" || request.model !== "fixture-model") {
          throw Error("Incorrect prompt or model");
        }
        const last = request.input.at(-1);
        const output = last.type === "function_call_output"
          ? { type: "message", role: "assistant", content: [{ type: "output_text", text: last.output }] }
          : { type: "function_call", call_id: "call_1", name: "write",
              arguments: JSON.stringify({ path: "hello.txt", content: "hello" }) };
        return Response.json({ object: "response", status: "completed", output: [output] });
      };
    `);
    for (const args of [["--model", "fixture-model", "Make the file"], []]) {
      const child = Bun.spawn([process.execPath, "--preload", stub, cli, ...args], {
        cwd: project,
        env: { ...process.env, OPENAI_MODEL: args.length ? "overridden-model" : "fixture-model", OPENAI_API_KEY: "offline-fixture" },
        stdin: new Blob([args.length ? "" : "Make the file\n"]), stdout: "pipe", stderr: "pipe",
      });
      const [status, stdout, stderr] = await Promise.all([
        child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
      ]);
      expect(stderr).toBe("→ write hello.txt\n");
      expect(status).toBe(0);
      expect(stdout).toBe("Wrote hello.txt\n");
      expect(await readFile(join(project, "hello.txt"), "utf8")).toBe("hello");
      await rm(join(project, "hello.txt"));
    }
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
