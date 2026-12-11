import { createInterface } from "node:readline";
import { parseArgs, stripVTControlCharacters } from "node:util";
import OpenAI from "openai";
import { instructionsFor, Session } from "./agent";

const help = `Usage: small-agent [--model MODEL] [PROMPT]

Run in your project directory. With no prompt, start an interactive session
or read a single prompt from piped stdin.

  small-agent
  small-agent "Read the project and explain how to run its tests."
  echo "Summarize the changes in git diff" | small-agent

  --model MODEL   OpenAI model (default: OPENAI_MODEL or gpt-5.4-mini)
  -h, --help      Show this help

Set OPENAI_API_KEY to make requests. Use /help, /reset, or /exit in chat.`;

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2), allowPositionals: true,
    options: { help: { type: "boolean", short: "h" }, model: { type: "string" } },
  });
  if (values.help) { console.log(help); return; }
  const interactive = !positionals.length && Boolean(process.stdin.isTTY && process.stdout.isTTY);
  let prompt = positionals.join(" ").trim();
  if (!interactive && !positionals.length && !process.stdin.isTTY) prompt = (await Bun.stdin.text()).trim();
  if (!interactive && !prompt) throw new Error("Provide a prompt or run small-agent in a terminal. See --help.");
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new Error("Set OPENAI_API_KEY to run small-agent.");
  const model = (values.model ?? process.env.OPENAI_MODEL ?? "gpt-5.4-mini").trim();
  if (!model) throw new Error("The model name cannot be empty.");
  const root = process.cwd();
  const client = new OpenAI({ apiKey, baseURL: "https://api.openai.com/v1", timeout: 120_000 });
  const session = new Session(client, model, root, await instructionsFor(root));
  const abort = new AbortController();
  const interrupt = () => { process.exitCode = 130; abort.abort(); };
  process.once("SIGINT", interrupt);
  const log = (activity: string) => console.error(`→ ${stripVTControlCharacters(activity)}`);
  try {
    if (!interactive) {
      console.log(await session.run(prompt, abort.signal, log));
      return;
    }
    const terminal = createInterface({ input: process.stdin, output: process.stderr, prompt: "> " });
    terminal.on("SIGINT", interrupt);
    abort.signal.addEventListener("abort", () => terminal.close(), { once: true });
    console.error(`small-agent · ${model} · ${root}\n/help for commands\n`);
    terminal.prompt();
    try {
      for await (const line of terminal) {
        const task = line.trim();
        if (task === "/exit" || abort.signal.aborted) break;
        if (task === "/help") console.error("/reset clears conversation history. /exit quits.");
        else if (task === "/reset") { session.reset(); console.error("Conversation cleared."); }
        else if (task) {
          try {
            await session.run(task, abort.signal, log, delta => process.stdout.write(stripVTControlCharacters(delta)));
            process.stdout.write("\n");
          } catch (error) {
            if (abort.signal.aborted) break;
            console.error("\n" + errorMessage(error));
          }
        }
        terminal.prompt();
      }
    } finally { terminal.close(); }
  } finally { process.removeListener("SIGINT", interrupt); }
}

function errorMessage(error: unknown): string {
  if (error instanceof OpenAI.APIError && error.status === 401) return "OpenAI rejected OPENAI_API_KEY.";
  return error instanceof Error ? error.message : String(error);
}

if (import.meta.main) {
  main().catch(error => {
    if (process.exitCode === 130) return;
    console.error(`small-agent: ${errorMessage(error)}`);
    process.exitCode = 1;
  });
}
