import { createInterface, type Key } from "node:readline";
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

Set OPENAI_API_KEY to make requests. Type / in chat to see available commands.`;

function chatCommands(session: Session) {
  const commands = new Map<string, { description: string; run(): void | "exit" }>([
    ["/help", {
      description: "List available commands.",
      run() {
        for (const [name, command] of commands) console.error(`${name}  ${command.description}`);
      },
    }],
    ["/reset", {
      description: "Clear conversation history.",
      run() { session.reset(); console.error("Conversation cleared."); },
    }],
    ["/exit", { description: "Quit the session.", run: () => "exit" }],
  ]);
  return commands;
}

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
    const commands = chatCommands(session);
    const names = [...commands.keys()];
    const matches = (line: string) => line.startsWith("/") ? names.filter(name => name.startsWith(line)) : [];
    const liveSuggestions = process.stderr.isTTY && process.env.TERM !== "dumb";
    const terminal = createInterface({
      input: process.stdin, output: process.stderr, prompt: "> ",
      completer: (line: string) => [matches(line), line],
    });
    let answering = false;
    function refreshSuggestions(_: string, key: Key) {
      if (answering || key.name === "return" || key.name === "enter" || abort.signal.aborted) return;
      const choices = matches(terminal.line);
      const prompt = choices.length ? `${choices.join("  ")}\n> ` : "> ";
      if (prompt !== terminal.getPrompt()) {
        terminal.setPrompt(prompt);
        terminal.prompt(true);
      }
    }
    if (liveSuggestions) process.stdin.on("keypress", refreshSuggestions);
    terminal.on("SIGINT", interrupt);
    abort.signal.addEventListener("abort", () => terminal.close(), { once: true });
    console.error(`small-agent · ${model} · ${root}\n${names.join("  ")}`);
    if (liveSuggestions) console.error("Type / to filter commands, Tab to complete.");
    terminal.prompt();
    try {
      for await (const line of terminal) {
        const task = line.trim();
        if (abort.signal.aborted) break;
        terminal.setPrompt("> ");
        const command = commands.get(task === "/" ? "/help" : task);
        if (command) {
          if (command.run() === "exit") break;
        } else if (task) {
          answering = true;
          try {
            await session.run(task, abort.signal, log, delta => process.stdout.write(stripVTControlCharacters(delta)));
            process.stdout.write("\n");
          } catch (error) {
            if (abort.signal.aborted) break;
            console.error("\n" + errorMessage(error));
          } finally { answering = false; }
        }
        terminal.prompt();
      }
    } finally {
      process.stdin.off("keypress", refreshSuggestions);
      terminal.close();
    }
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
