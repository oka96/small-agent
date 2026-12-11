# Repository instructions

## Task planning

Before making changes, read the relevant code and guides in the [feature index](docs/features/coding-agent.md). State the intended outcome, which features the task affects, and how you will verify success. A sentence is enough for a small change.

For a multi-step task, share a short, ordered checklist covering documentation, implementation, and verification. Mark steps complete as you go and revise the remaining steps if the scope changes.

## Feature documentation

1. Before coding, create or update the guide for each affected feature in `docs/features/<feature-name>.md`. Describe the intended behavior, what will change, and how to verify it.
2. Keep one guide per capability. Reuse the existing guide when a change extends the same capability. For example, a new line-range option for `read` belongs in the [file tools guide](docs/features/file-tools.md).
3. Create a separate guide when a capability has its own purpose and verification steps. Use a short, descriptive filename and link it from the feature index. If a change spans several features, update each affected guide and link between them where shared context helps.
4. Keep documentation and code in the same changeset. Update the guides as behavior, usage, or verification steps change. Before finishing, run the planned checks and compare each affected guide with the final implementation.
