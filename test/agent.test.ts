import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import OpenAI from "openai";
import type {
  ResponseCreateParamsNonStreaming, ResponseFunctionToolCall, ResponseInput, ResponseOutputMessage, ResponseReasoningItem,
} from "openai/resources/responses/responses";
import { instructionsFor, Session } from "../src/agent";
import { executeTool } from "../src/tools";
import { TurnStore, type Turn } from "../src/history";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "small-agent-")); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const signal = new AbortController().signal;
const quiet = () => {};

function message(text: string): ResponseOutputMessage {
  return { type: "message", id: "msg_1", role: "assistant", status: "completed",
    content: [{ type: "output_text", text, annotations: [] }] };
}

function call(name: string, id: string, args: Record<string, unknown>): ResponseFunctionToolCall {
  return { type: "function_call", name, call_id: id, arguments: JSON.stringify(args) };
}

function response(...output: object[]) {
  return Response.json({ id: "resp_fixture", object: "response", status: "completed", output });
}

test("the SDK replays instructions, reasoning, and matched local tool results across turns", async () => {
  await writeFile(join(root, "AGENTS.md"), "Document features before coding.");
  const reasoning: ResponseReasoningItem = { type: "reasoning", id: "rs_1", encrypted_content: "fixture", summary: [] };
  const replies = [
    response(reasoning, call("write", "a", { path: "lib/word", content: "red\n" }),
      call("edit", "b", { path: "lib/word", old_text: "red", new_text: "blue" })),
    response(call("read", "c", { path: "lib/word", start_line: null, limit: null }),
      call("bash", "d", { command: "cat lib/word" })),
    response(message("blue")), response(message("still blue")), response(message("fresh")),
  ];
  const requests: ResponseCreateParamsNonStreaming[] = [];
  const client = new OpenAI({ apiKey: "test", maxRetries: 0, fetch: async (url, init) => {
    expect(String(url)).toBe("https://api.openai.com/v1/responses");
    requests.push(JSON.parse(String(init?.body)));
    const next = replies.shift();
    if (!next) throw new Error("Unexpected API call");
    return next;
  } });
  const session = new Session(client, "test-model", root, await instructionsFor(root));
  const events: string[] = [];
  expect(await session.run("Change red to blue", signal, e => events.push(e))).toBe("blue");
  expect(events).toEqual(["write lib/word", "edit lib/word", "read lib/word", "bash cat lib/word"]);
  expect(await readFile(join(root, "lib/word"), "utf8")).toBe("blue\n");
  expect(requests[0].model).toBe("test-model");
  expect(requests[0].instructions).toContain("Document features before coding.");
  expect(requests[0].store).toBe(false);
  expect(requests[0].include).toContain("reasoning.encrypted_content");
  expect(requests[1].input).toContainEqual(reasoning);
  expect(requests[1].input).toContainEqual({ type: "function_call_output", call_id: "b", output: "Edited lib/word" });
  expect(requests[2].input).toContainEqual({ type: "function_call_output", call_id: "c", output: "Lines 1-1 of 1\nblue" });
  expect(requests[2].input).toContainEqual({ type: "function_call_output", call_id: "d", output: "Exit 0\nblue\n" });
  expect(await session.run("What was the word?", signal, quiet)).toBe("still blue");
  expect(requests[3].input).toContainEqual(message("blue"));
  session.reset();
  expect(await session.run("Start over", signal, quiet)).toBe("fresh");
  expect(requests[4].input).toEqual([{ role: "user", content: "Start over" }]);
});

test("a failed API call after a local change preserves the completed tool exchange", async () => {
  const requests: ResponseCreateParamsNonStreaming[] = [];
  const replies = [
    response(call("write", "a", { path: "hello", content: "saved" })),
    Response.json({ error: { message: "fixture failure" } }, { status: 503 }),
    response(message("recovered")),
  ];
  const client = new OpenAI({ apiKey: "test", maxRetries: 0, fetch: async (_, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return replies.shift()!;
  } });
  const store = await TurnStore.forProject(root, join(root, "state"));
  const session = new Session(client, "test", root, await instructionsFor(root), store);
  let failedId = "";
  await expect(session.run("Write hello", signal, quiet, undefined, id => { failedId = id; })).rejects.toThrow("503");
  const restored = new Session(client, "test", root, await instructionsFor(root), store);
  await restored.resume(failedId);
  await unlink(join(root, "hello"));
  expect(await restored.run("Continue", signal, quiet)).toBe("recovered");
  await expect(readFile(join(root, "hello"))).rejects.toThrow("ENOENT");
  expect(requests[2].input).toContainEqual({ type: "function_call_output", call_id: "a", output: "Wrote hello" });
});

test("interrupted tool batches survive restart, and reset begins a new root", async () => {
  const state = join(root, "state");
  const store = await TurnStore.forProject(root, state);
  const controller = new AbortController();
  const replies = [
    response(call("write", "a", { path: "first", content: "done" }), call("bash", "b", { command: "sleep 30" }),
      call("write", "c", { path: "last", content: "skipped" })),
    response(message("fresh")),
  ];
  const client = new OpenAI({ apiKey: "test", fetch: async () => replies.shift()! });
  const session = new Session(client, "test", root, "", store);
  let firstId = "";
  await expect(session.run("Start", controller.signal, activity => {
    if (activity.startsWith("bash ")) controller.abort();
  }, undefined, id => { firstId = id; })).rejects.toThrow();
  const items = await store.restore(firstId);
  expect(items.slice(-3)).toEqual([
    { type: "function_call_output", call_id: "a", output: "Wrote first" },
    { type: "function_call_output", call_id: "b", output: "Tool stopped before returning a result." },
    { type: "function_call_output", call_id: "c", output: "Tool was not run." },
  ]);
  await expect(readFile(join(root, "last"))).rejects.toThrow("ENOENT");
  session.reset();
  let newId = "";
  await session.run("New root", signal, quiet, undefined, id => { newId = id; });
  expect(await store.restore(newId)).toEqual([{ role: "user", content: "New root" }, message("fresh")]);
  expect(await store.restore(firstId)).toEqual(items);
});

test("restore rejects invalid IDs, other projects, unfinished turns, and broken parent chains", async () => {
  const state = join(root, "state");
  const store = await TurnStore.forProject(root, state);
  const id = crypto.randomUUID();
  const turn: Turn = {
    version: 1, id, parentId: null, model: "fixture", createdAt: new Date().toISOString(),
    status: "running", items: [{ role: "user", content: "Hello" }],
  };
  await store.save(turn);
  await expect(store.restore(id)).rejects.toThrow("not been finalized");
  await expect(store.restore("../other")).rejects.toThrow("UUID");
  await mkdir(join(root, "other"));
  const other = await TurnStore.forProject(join(root, "other"), state);
  await expect(other.restore(id)).rejects.toThrow("No saved turn");
  await store.save({ ...turn, status: "completed", parentId: crypto.randomUUID() });
  await expect(store.restore(id)).rejects.toThrow("No saved turn");
  await store.save({ ...turn, status: "completed", parentId: id });
  await expect(store.restore(id)).rejects.toThrow("Cycle");
});

test("tool errors preserve files and the model receives bounded command output with exit status", async () => {
  function run(name: string, args: Record<string, unknown>) {
    return executeTool(name, JSON.stringify(args), root, signal, quiet);
  }
  await writeFile(join(root, "sample"), "one\none\nthree\n");
  expect(await run("edit", { path: "sample", old_text: "one", new_text: "two" })).toContain("exactly once");
  expect(await readFile(join(root, "sample"), "utf8")).toBe("one\none\nthree\n");
  expect(await run("read", { path: "sample", start_line: 3, limit: 1 })).toBe("Lines 3-3 of 3\nthree");
  expect(await run("read", { path: "../sample" })).toStartWith("Tool error");
  await symlink(tmpdir(), join(root, "outside"));
  expect(await run("write", { path: "outside/new-file", content: "" })).toContain("outside the project");
  await symlink(join(tmpdir(), "absent-" + crypto.randomUUID()), join(root, "dangling"));
  expect(await run("write", { path: "dangling", content: "" })).toContain("dangling");
  expect(await executeTool("write", "invalid", root, signal, quiet)).toStartWith("Tool error");
  expect(await run("bash", { command: "echo missing >&2; exit 3" })).toBe("Exit 3\nmissing\n");
  const output = await run("bash", { command: "yes output | head -n 10000" });
  expect(output).toContain("[output truncated]");
  expect(output.length).toBeLessThan(25_000);
});

test("an interrupted shell command terminates promptly", async () => {
  const controller = new AbortController();
  const task = executeTool("bash", '{"command":"sleep 30"}', root, controller.signal, quiet);
  setTimeout(() => controller.abort(), 25);
  await expect(task).rejects.toThrow();
}, 2000);

test("a turn reserves its final API step for the answer", async () => {
  let steps = 0;
  const client = new OpenAI({ apiKey: "test", maxRetries: 0, fetch: async (_, init) => {
    const request = JSON.parse(String(init?.body));
    steps++;
    if (steps === 32) {
      expect(request.tool_choice).toBe("none");
      return response(message("Stopped after trying to read the missing file."));
    }
    expect(request.tool_choice).toBe("auto");
    return response(call("read", String(steps), { path: "absent", start_line: null, limit: null }));
  } });
  const session = new Session(client, "test", root, "");
  expect(await session.run("Read the file", signal, quiet)).toContain("Stopped");
  expect(steps).toBe(32);
});

test("interactive text deltas are delivered through the SDK stream", async () => {
  const final = message("hello");
  const pending = { ...final, status: "in_progress", content: [] };
  const base = { object: "response", id: "resp_1", status: "in_progress", output: [] };
  const events = [
    { type: "response.created", response: base },
    { type: "response.output_item.added", output_index: 0, item: pending },
    { type: "response.content_part.added", output_index: 0, item_id: final.id, content_index: 0,
      part: { type: "output_text", text: "", annotations: [] } },
    { type: "response.output_text.delta", output_index: 0, item_id: final.id, content_index: 0, delta: "hello" },
    { type: "response.output_text.done", output_index: 0, item_id: final.id, content_index: 0, text: "hello" },
    { type: "response.content_part.done", output_index: 0, item_id: final.id, content_index: 0, part: final.content[0] },
    { type: "response.output_item.done", output_index: 0, item: final },
    { type: "response.completed", response: { ...base, status: "completed", output: [final] } },
  ];
  const client = new OpenAI({ apiKey: "test", fetch: async (_, init) => {
    expect(JSON.parse(String(init?.body)).stream).toBe(true);
    const body = events.map((event, i) => `data: ${JSON.stringify({ ...event, sequence_number: i })}\n\n`).join("");
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  } });
  const session = new Session(client, "test", root, "Test instructions");
  const deltas: string[] = [];
  expect(await session.run("Say hello", signal, quiet, delta => deltas.push(delta))).toBe("hello");
  expect(deltas.join("")).toBe("hello");
});

test("interactive reads replay valid API input after a tool call and on the next user turn", async () => {
  await writeFile(join(root, "sample.txt"), "violet");
  await mkdir(join(root, "docs"));
  const file = { ...call("read", "call_file", { path: "sample.txt", start_line: null, limit: null }), id: "fc_file" };
  const dir = { ...call("read", "call_dir", { path: "docs", start_line: null, limit: null }), id: "fc_dir" };
  const answer = message("The file contains violet.");
  const replies = [[file, dir], [answer], [message("violet")]];
  const requests: ResponseCreateParamsNonStreaming[] = [];
  const client = new OpenAI({ apiKey: "test", maxRetries: 0, fetch: async (_, init) => {
    requests.push(JSON.parse(String(init?.body)));
    const base = { object: "response", id: "resp_" + requests.length };
    const events = [
      { type: "response.created", response: { ...base, status: "in_progress", output: [] } },
      { type: "response.completed", response: { ...base, status: "completed", output: replies.shift() } },
    ];
    const body = events.map((event, i) => `data: ${JSON.stringify({ ...event, sequence_number: i })}\n\n`).join("");
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  } });
  const session = new Session(client, "test", root, "");
  const prompt = "Read sample.txt and docs.";
  expect(await session.run(prompt, signal, quiet, quiet)).toBe("The file contains violet.");
  expect(await session.run("What color?", signal, quiet, quiet)).toBe("violet");

  const exchange: ResponseInput = [
    { role: "user", content: prompt }, file, dir,
    { type: "function_call_output", call_id: file.call_id, output: "Lines 1-1 of 1\nviolet" },
    { type: "function_call_output", call_id: dir.call_id, output: expect.stringContaining("Tool error:") },
  ];
  expect(requests[1].input).toEqual(exchange);
  expect(requests[2].input).toEqual([...exchange, answer, { role: "user", content: "What color?" }]);
});
