import { spawn } from "node:child_process";
import { lstat, mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type { FunctionTool } from "openai/resources/responses/responses";

const string = { type: "string" };
const lineNumber = { type: ["integer", "null"], minimum: 1 };
const outputLimit = 24_000;

function tool(name: string, description: string, properties: Record<string, object>): FunctionTool {
  return {
    type: "function", name, description, strict: true,
    parameters: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
  };
}

export const tools = [
  tool("read", "Read a UTF-8 project file. start_line is 1-based and limit is the line count. Pass null for defaults (1 and 200).", { path: string, start_line: lineNumber, limit: lineNumber }),
  tool("write", "Create or overwrite a UTF-8 project file. Creates parent directories.", { path: string, content: string }),
  tool("edit", "Replace exactly one occurrence of old_text in a project file. Include enough context to make it unique.", { path: string, old_text: string, new_text: string }),
  tool("bash", "Run a non-interactive Bash command in the project directory. Returns exit status and combined output. Time limit is 60 seconds.", { command: string }),
];

function textArg(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string") throw new Error(`Expected a string for ${key}.`);
  return value;
}

function positiveInt(value: unknown, fallback: number): number {
  if (value == null) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error("Line numbers and limits must be positive integers.");
  }
  return value;
}

function within(root: string, path: string): boolean {
  const name = relative(root, path);
  return name !== ".." && !name.startsWith(`..${sep}`) && !isAbsolute(name);
}

async function projectFile(root: string, name: string): Promise<string> {
  if (!name || isAbsolute(name)) throw new Error("Use a relative project file path.");
  const base = await realpath(root);
  const path = resolve(base, name);
  if (!within(base, path) || path === base) throw new Error("Path must be inside the project.");
  // Resolve the nearest existing ancestor for files that write will create.
  let ancestor = path;
  while (true) {
    try {
      const target = await realpath(ancestor);
      if (!within(base, target)) throw new Error("Symlink points outside the project.");
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      // A dangling symlink is not a missing directory or a new file.
      if (await isDanglingLink(ancestor)) {
        throw new Error("Cannot follow a dangling symlink.");
      }
      ancestor = dirname(ancestor);
    }
  }
}

async function isDanglingLink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function readText(path: string): Promise<string> {
  const info = await stat(path);
  if (!info.isFile() || info.size > 8 * 1024 * 1024) {
    throw new Error("Expected a regular text file of at most 8 MiB.");
  }
  const bytes = await readFile(path);
  if (bytes.includes(0)) throw new Error("Expected a text file.");
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}

function bash(command: string, cwd: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolveResult, reject) => {
    const env = { ...process.env };
    delete env.OPENAI_API_KEY;
    const child = spawn("bash", ["-c", command], {
      cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let truncated = false;
    let timedOut = false;
    function collect(chunk: string) {
      const remaining = outputLimit - output.length;
      if (chunk.length > remaining) truncated = true;
      output += chunk.slice(0, remaining);
    }
    child.stdout.setEncoding("utf8").on("data", collect);
    child.stderr.setEncoding("utf8").on("data", collect);
    function stop() {
      if (!child.pid) return;
      try { process.kill(-child.pid, "SIGKILL"); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") child.kill("SIGKILL");
      }
    }
    const timeout = setTimeout(() => { timedOut = true; stop(); }, 60_000);
    signal.addEventListener("abort", stop, { once: true });
    child.on("error", reject);
    child.on("close", (code, killedBy) => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", stop);
      if (signal.aborted) return reject(signal.reason);
      const status = timedOut ? "Timed out after 60 seconds" : `Exit ${code ?? killedBy}`;
      resolveResult(`${status}\n${output}${truncated ? "\n[output truncated]" : ""}`);
    });
  });
}

export async function executeTool(
  name: string, json: string, root: string, signal: AbortSignal, log: (activity: string) => void,
): Promise<string> {
  try {
    signal.throwIfAborted();
    const args = JSON.parse(json);
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Expected an argument object.");
    if (name === "bash") {
      const command = textArg(args, "command");
      log(`bash ${command}`);
      return await bash(command, root, signal);
    }
    if (!["read", "write", "edit"].includes(name)) throw new Error(`Unknown tool: ${name}`);
    const filename = textArg(args, "path");
    log(`${name} ${filename}`);
    const path = await projectFile(root, filename);
    if (name === "write") {
      const content = textArg(args, "content");
      try {
        if (!(await stat(path)).isFile()) throw new Error("Expected a regular file.");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
      return `Wrote ${filename}`;
    }
    const content = await readText(path);
    if (name === "edit") {
      const oldText = textArg(args, "old_text");
      const newText = textArg(args, "new_text");
      const index = content.indexOf(oldText);
      if (!oldText || index === -1 || index !== content.lastIndexOf(oldText)) {
        throw new Error("old_text must be nonempty and match exactly once. Read the file and retry.");
      }
      await writeFile(path, content.slice(0, index) + newText + content.slice(index + oldText.length));
      return `Edited ${filename}`;
    }
    const start = positiveInt(args.start_line, 1);
    const limit = positiveInt(args.limit, 200);
    const lines = content.split(/\r?\n/);
    if (lines.at(-1) === "") lines.pop();
    const chunk = lines.slice(start - 1, start - 1 + limit);
    if (!chunk.length) return `End of file (${lines.length} lines).`;
    const body = chunk.join("\n");
    const end = start + chunk.length - 1;
    return `Lines ${start}-${end} of ${lines.length}\n${body.slice(0, outputLimit)}${body.length > outputLimit ? "\n[output truncated]" : ""}`;
  } catch (error) {
    signal.throwIfAborted();
    return `Tool error: ${error instanceof Error ? error.message : String(error)}`;
  }
}
