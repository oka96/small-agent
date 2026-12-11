import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { TurnStore, type Turn } from "../src/history";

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
        env: { ...process.env, XDG_STATE_HOME: join(project, "state"), OPENAI_MODEL: args.length ? "overridden-model" : "fixture-model", OPENAI_API_KEY: "offline-fixture" },
        stdin: new Blob([args.length ? "" : "Make the file\n"]), stdout: "pipe", stderr: "pipe",
      });
      const [status, stdout, stderr] = await Promise.all([
        child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
      ]);
      expect(stderr).toMatch(/^Turn [0-9a-f-]{36}\n→ write hello\.txt\n$/);
      expect(status).toBe(0);
      expect(stdout).toBe("Wrote hello.txt\n");
      expect(await readFile(join(project, "hello.txt"), "utf8")).toBe("hello");
      await rm(join(project, "hello.txt"));
    }
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("separate CLI processes resume a saved parent and preserve sibling branches", async () => {
  const project = await mkdtemp(join(tmpdir(), "small-agent-branches-"));
  try {
    const state = join(project, "state");
    const hash = createHash("sha256").update(await realpath(project)).digest("hex");
    const dir = join(state, "small-agent", "conversations", hash);
    const stub = join(project, "offline-chat.js");
    await writeFile(stub, `
      globalThis.fetch = async (_, init) => {
        const { input } = JSON.parse(init.body);
        const text = input.filter(item => item.role === "user").map(item => item.content).join(" / ");
        return Response.json({ status: "completed", output: [
          { type: "message", role: "assistant", id: "msg_1", content: [{ type: "output_text", text }] }
        ] });
      };
    `);
    async function run(prompt: string, parent?: string) {
      const args = parent ? ["--resume", parent, prompt] : [prompt];
      const child = Bun.spawn([process.execPath, "--preload", stub, join(import.meta.dir, "../src/cli.ts"), ...args], {
        cwd: project, env: { ...process.env, OPENAI_API_KEY: "fixture", XDG_STATE_HOME: state },
        stdout: "pipe", stderr: "pipe",
      });
      const [code, answer, log] = await Promise.all([
        child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
      ]);
      expect(code).toBe(0);
      const id = /^Turn ([a-f0-9-]{36})\n$/.exec(log)?.[1];
      expect(id).toBeDefined();
      const path = join(dir, id + ".json");
      const record: Turn = JSON.parse(await readFile(path, "utf8"));
      expect(record.id).toBe(id!);
      expect(record.parentId).toBe(parent ?? null);
      expect(record.status).toBe("completed");
      expect(record.items).toHaveLength(2);
      expect(record.items[0]).toEqual({ role: "user", content: prompt });
      expect((await stat(path)).mode & 0o777).toBe(0o600);
      return { id: record.id, answer: answer.trim() };
    }
    const root = await run("root");
    const [left, right] = await Promise.all([run("left", root.id), run("right", root.id)]);
    expect(left.answer).toBe("root / left");
    expect(right.answer).toBe("root / right");
    expect(left.id).not.toBe(right.id);
    expect((await run("leaf", left.id)).answer).toBe("root / left / leaf");
    expect((await run("fresh")).answer).toBe("fresh");
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

function startChat(args: string[], cwd = process.cwd(), env: NodeJS.ProcessEnv = {}) {
  let output = "";
  const decoder = new TextDecoder();
  const terminal = new Bun.Terminal({
    cols: 100, rows: 24,
    data(_, chunk) { output += decoder.decode(chunk, { stream: true }); },
  });
  const child = Bun.spawn([process.execPath, ...args], {
    terminal, cwd, env: { ...process.env, OPENAI_API_KEY: "offline-fixture", TERM: "xterm-256color", ...env },
  });
  async function expectOutput(text: string) {
    const visible = () => stripVTControlCharacters(output).replaceAll("\r", "");
    const deadline = Date.now() + 2000;
    while (!visible().includes(text) && Date.now() < deadline) await Bun.sleep(10);
    const received = visible();
    expect(received).toContain(text);
    output = "";
    return received;
  }
  return { terminal, child, expectOutput };
}

test("interactive slash suggestions filter while typing and Tab completes before Enter runs the command", async () => {
  const { terminal, child, expectOutput } = startChat([join(import.meta.dir, "../src/cli.ts")]);
  try {
    await expectOutput("> ");
    terminal.write("/");
    await expectOutput("/help  /reset  /tree  /exit\n> /");
    terminal.write("r");
    await expectOutput("/reset\n> /r");
    terminal.write("\t");
    await expectOutput("eset");
    terminal.write("\r");
    await expectOutput("Conversation cleared.");
    terminal.write("/\r");
    await expectOutput("/exit  Quit the session.");
    terminal.write("/e\t");
    await expectOutput("xit");
    terminal.write("\r");
    expect(await child.exited).toBe(0);
  } finally {
    child.kill();
    terminal.close();
  }
});

test("session tree browses only the active root, shows the chosen JSON, and preserves the chat parent", async () => {
  const project = await mkdtemp(join(tmpdir(), "small-agent-tree-"));
  try {
    const state = join(project, "state");
    const bin = join(project, "bin");
    await mkdir(bin);
    const store = await TurnStore.forProject(project, state);
    const makeTurn = (label: string, parentId: string | null): Turn => ({
      version: 1, id: crypto.randomUUID(), parentId, model: "fixture", status: "completed",
      createdAt: "2026-01-01T00:00:00Z", items: [{ role: "user", content: label }],
    });
    const root = makeTurn("root prompt", null);
    const left = makeTurn("left prompt", root.id);
    const right = makeTurn("right prompt", root.id);
    right.createdAt = "2026-01-02T00:00:00Z";
    right.status = "failed";
    const leaf = makeTurn("deep prompt", right.id);
    const other = makeTurn("unrelated prompt", null);
    for (const turn of [other, leaf, right, left, root]) await store.save(turn);

    const stub = join(project, "offline-tree.js");
    await writeFile(stub, `
      globalThis.fetch = async () => {
        const response = { object: "response", id: "resp_1" };
        const output = [{ type: "message", role: "assistant", id: "msg_1", status: "completed",
          content: [{ type: "output_text", text: "ok", annotations: [] }] }];
        const events = [
          { type: "response.created", response: { ...response, status: "in_progress", output: [] } },
          { type: "response.completed", response: { ...response, status: "completed", output } }
        ];
        return new Response(events.map((event, i) => "data: " + JSON.stringify({ ...event, sequence_number: i }) + "\\n\\n").join(""),
          { headers: { "content-type": "text/event-stream" } });
      };
    `);
    const args = ["--preload", stub, join(import.meta.dir, "../src/cli.ts"), "--resume", left.id];
    const { terminal, child, expectOutput } = startChat(args, project, { XDG_STATE_HOME: state, PATH: bin });
    try {
      await expectOutput("> ");
      terminal.write("/tree\r");
      const tree = await expectOutput("turn> ");
      expect(tree).toContain("1. " + root.id.slice(0, 8));
      expect(tree).toContain(`↳ #1 ${left.id.slice(0, 8)} [completed] (current) left prompt`);
      expect(tree).toContain(`↳ #1 ${right.id.slice(0, 8)} [failed] right prompt`);
      expect(tree).toContain(`↳ #3 ${leaf.id.slice(0, 8)} [completed] deep prompt`);
      expect(tree).not.toContain("unrelated prompt");
      terminal.write("99\r");
      expect(await expectOutput("turn> ")).toContain("Choose a turn from 1 to 4");

      terminal.write("3\r");
      const plain = await expectOutput("turn> ");
      expect(plain).toContain(JSON.stringify(right, null, 2));
      // Install a batcat stand-in on the isolated PATH and check its exact input and options.
      const captured = join(project, "bat-input.json");
      await writeFile(join(bin, "batcat"), '#!/bin/sh\n/bin/cat > bat-input.json\necho "batcat $*"\n', { mode: 0o755 });
      terminal.write("4\r");
      expect(await expectOutput("turn> ")).toContain("batcat --no-config --language=json --style=numbers,grid");
      expect(await Bun.file(captured).json()).toEqual(leaf);
      terminal.write("q\r");
      await expectOutput("> ");
      terminal.write("Continue\r");
      const reply = await expectOutput("> ");
      const id = /Turn ([0-9a-f-]{36})/.exec(reply)?.[1];
      expect(id).toBeDefined();
      expect((await store.read(id!)).parentId).toBe(left.id);
      terminal.write("/reset\r/tree\r");
      await expectOutput("No saved turns in this session");
      terminal.write("/exit\r");
      expect(await child.exited).toBe(0);
      expect(await store.summaries()).toHaveLength(6);
    } finally {
      child.kill();
      terminal.close();
    }
  } finally { await rm(project, { recursive: true, force: true }); }
});
