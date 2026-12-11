# Terminal CLI

Run `small-agent` in your project directory to start an interactive conversation. Replies stream as they arrive. Use `/help` to list commands, `/reset` to start a fresh conversation, and `/exit` to quit.

Pass a prompt as an argument or pipe a prompt on stdin to execute one task and exit. Answers go to stdout and tool activity goes to stderr, so you can redirect the answer to a file.

```sh
small-agent "Read README.md and summarize how to install this project."
echo "Read README.md and summarize how to install this project." | small-agent
```

## Verification

Run `bun run install:cli`, then run `small-agent --help` from a different directory. Run `bun test test/cli.test.ts` to check argument and piped prompts and verify that tool activity and answers use separate output streams.
