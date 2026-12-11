# small-agent

A terminal coding agent for OpenAI, built with Bun. Start it in a project to read and edit files, run Bash commands, and ask follow-up questions. It picks up the project's `AGENTS.md` from the directory where you launch it.

## Install

On macOS or Linux with Bun and Bash installed, run these commands from this repository.

```sh
bun install --frozen-lockfile
bun run install:cli
small-agent --help
```

The installer builds a standalone executable and copies it to `~/.local/bin/small-agent`. If your shell cannot find it, add `export PATH="$HOME/.local/bin:$PATH"` to your shell configuration.

## Use

Set `OPENAI_API_KEY` in the environment where you launch the agent. Then switch to the project you want it to work on.

```sh
small-agent
small-agent "Read the project and explain how to run its tests."
echo 'Summarize the uncommitted changes in this project.' | small-agent
```

Interactive replies stream to the terminal. Type `/` to see available commands, keep typing to narrow the list, and press Tab to complete a single match. Use `/reset` to clear the conversation or `/exit` to quit. A prompt supplied as an argument or on stdin runs once and prints the answer to stdout. Tool activity appears on stderr.

The default model is `gpt-5.4-mini`. Use `--model MODEL` for one invocation or set `OPENAI_MODEL` for your shell. Choose an OpenAI Responses model with function calling.

File changes take effect immediately. Bash commands run with your account's permissions. Prompts, project instructions, and the file or command output used by the agent are sent to OpenAI.

## Development

```sh
bun run start --help
bun run check
bun test
bun run build
```

The compiled executable is written to `dist/small-agent`. For tool behavior, limits, and verification steps, see the [feature index](docs/features/coding-agent.md).
