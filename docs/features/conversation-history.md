# Conversation history

Each user prompt creates one local JSON file in interactive, argument, and piped modes. The CLI prints the turn ID to stderr. A new invocation starts a fresh conversation by default. From the same project directory, pass a saved ID to continue its conversation:

```sh
small-agent --resume <turn-id>
small-agent --resume <turn-id> "What did we change?"
```

The first turn has `parentId: null`. Each follow-up points to its immediate predecessor. Resuming an older ID starts a branch. Both branches keep their original records. Use `/reset` to start a new root or `/exit` to end the session. Saved turns and local edits remain on disk.

Use `/tree` in chat to see these branches and inspect a saved record. See the [session tree guide](session-tree.md).

## JSON records

Records live under `$XDG_STATE_HOME/small-agent/conversations/<project-hash>/<id>.json`. The default state directory is `~/.local/state`. The project hash is the hex SHA-256 of the absolute launch directory after resolving symlinks. Turn files use owner-only permissions and contain the prompt, model messages, tool arguments, and tool results used in that turn.

Each record has a format `version`, a UUID `id`, its `parentId`, `createdAt`, `model`, `status`, and an ordered `items` array. The first item is the user prompt. The agent checkpoints completed tool exchanges and atomically replaces the file as the turn progresses. A turn starts as `running` and finishes as `completed`, `failed`, or `interrupted`. A process killed before it finalizes can leave a running record. Resume accepts finalized turns.

The OpenAI client requests `store: false`. To resume, the CLI follows the parent IDs and replays the saved items from oldest to newest. Stored tool outputs retain their call IDs. If a tool batch is interrupted, the record keeps completed results and identifies the calls that stopped or were skipped. Restoring history reuses those results without executing past tools again.

## Verification

1. Start `small-agent` interactively with a key configured. Ask it to remember a word, then ask for that word on the next turn. Run `/reset` and check that it no longer recalls the word.
2. Ask it to read a text file and report its contents. Ask a follow-up about what it read. Check that the first answer matches the file and that the follow-up uses the earlier result.
3. Exit and run `small-agent --resume <turn-id>` with the ID printed for the file read. Ask for the contents again. Inspect the new JSON file and check that its `parentId` equals the chosen ID and its `items` contain only the new turn.
