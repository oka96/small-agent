# Conversation history

Follow-up prompts in an interactive session share the earlier messages and tool results. History stays in process memory. The client requests `store: false` and sends the relevant conversation items with each request. Before saving a response in history, the agent converts its output into API input items, removing SDK-only fields such as `parsed_arguments` while preserving call IDs and item order.

Use `/reset` to clear the conversation or `/exit` to end the session. Files the agent changed remain on disk.

## Verification

1. Start `small-agent` interactively with a key configured. Ask it to remember a word, then ask for that word on the next turn. Run `/reset` and check that it no longer recalls the word.
2. Ask it to read a text file and report its contents. Ask a follow-up about what it read. Check that the first answer matches the file and that the follow-up uses the earlier result.
