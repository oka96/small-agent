# OpenAI tool loop

The CLI reads its credential from `OPENAI_API_KEY`. The default model is `gpt-5.4-mini`. Set `OPENAI_MODEL` to choose another OpenAI model with function calling, or use `--model` to override it for one invocation.

The CLI reads `AGENTS.md` from the launch directory when present and sends those instructions and the user's task to the OpenAI Responses API. When the model requests tools, the agent runs them in order and sends each result back with its call ID. Recoverable tool errors also go back to the model so it can adjust its next step.

A prompt can use up to 32 API steps. The agent reserves the last step for a final answer summarizing completed work and anything unfinished.

## Verification

Run `bun test test/agent.test.ts`. The suite checks that requests include project instructions, that the model receives results for the corresponding tool calls, and that the final step disables further tool calls.
