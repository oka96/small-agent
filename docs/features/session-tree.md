# Session tree

Enter `/tree` in interactive chat to browse the saved turns that share the current conversation's root. This includes sibling branches created with `--resume`. A fresh chat or a chat immediately after `/reset` has no turns to display.

The tree numbers each turn and shows its parent, a short ID, status, and prompt preview. The current turn is marked. Enter a turn number to inspect its complete JSON record, including messages, tool calls, and results. Choose another number to inspect another turn, or press Enter or type `q` to return to chat. Viewing a record keeps the current turn selected for the next chat prompt.

In a terminal with `bat` or `batcat` on the path, the viewer uses bat's JSON syntax highlighting and line numbers. `NO_COLOR` disables color. If bat is unavailable or the terminal is plain, the viewer prints indented JSON. The tree and viewer run locally.

## Verification

1. Create a root turn and two follow-ups that branch from it. Resume one branch, enter `/tree`, and check that both branches appear under the same parent. A separate conversation in the same project should be absent.
2. Select a sibling by number. Check its full `id`, `parentId`, and `items` against the saved record. Press Enter to return to chat. The next prompt should still descend from the original current turn.
3. Run `/reset` and then `/tree`. Check that the CLI reports an empty session and accepts another chat command.
