# Terminal coding agent

Run `small-agent` in the project you want to work on.

## How a task runs

- [Terminal CLI](terminal-cli.md) covers interactive chat, one-shot prompts, and output streams.
- [OpenAI tool loop](openai-tool-loop.md) covers model selection, project instructions, and the steps from prompt to answer.
- [Conversation history](conversation-history.md) covers follow-ups, replaying tool results, and resetting a session.
- [File tools](file-tools.md) covers reading, writing, and editing project files.
- [Bash tool](bash-tool.md) covers running commands, exit status, timeouts, and output limits.

## Verification

Run `bun install`, `bun test`, and `bun run build` from the repository root. The offline suite exercises tool calls across multiple API responses, file edits, command execution, and failure handling. Each feature guide includes its own verification steps.
