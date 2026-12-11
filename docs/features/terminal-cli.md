# Terminal CLI

Run `small-agent` in your project directory to start an interactive conversation. Replies stream as they arrive. Each prompt prints a turn ID to stderr. Use `small-agent --resume <turn-id>` in the same directory to continue from a saved turn in chat or with a one-shot prompt. See [conversation history](conversation-history.md) for the JSON format and storage location.

## Slash commands

The CLI lists all available commands when chat opens. In a terminal with line editing, type `/` at the start of the prompt to see them again. The suggestions narrow as you type. When one command matches, press Tab to fill it in and Enter to run it. For example, typing `/r` and pressing Tab fills in `/reset`. You can also submit `/` or `/help` for a list with descriptions, including in a plain terminal.

| Command | Action |
| --- | --- |
| `/help` | List available commands. |
| `/reset` | Start a fresh conversation and keep earlier turns on disk. |
| `/tree` | Browse the current conversation and inspect a turn's JSON. |
| `/exit` | Quit the session. |

## One-shot prompts

Pass a prompt as an argument or pipe a prompt on stdin to execute one task and exit. Answers go to stdout and tool activity goes to stderr, so you can redirect the answer to a file.

```sh
small-agent "Read README.md and summarize how to install this project."
echo "Read README.md and summarize how to install this project." | small-agent
```

## Verification

Run `bun run install:cli`, then run `small-agent --help` from a different directory. Run `bun test test/cli.test.ts` to check argument and piped prompts and verify that tool activity and answers use separate output streams.

In an interactive session, type `/` and check that all registered commands appear before pressing Enter. Type `r`, press Tab, and check that the input contains `/reset`. Press Enter and check that the CLI confirms the reset. A slash inside a regular prompt, such as `read src/cli.ts`, should leave the prompt unchanged.
