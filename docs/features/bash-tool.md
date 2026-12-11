# Bash tool

The agent runs non-interactive Bash commands in the launch directory with the user's account permissions. The tool returns the exit status and the combined stdout and stderr so the model can use the result on its next step.

Commands have a 60-second timeout. The tool returns up to 24,000 characters of command output and marks truncated output.

## Verification

Run `bun test test/agent.test.ts`. The shell tests check that a command writing to stderr and exiting with status 3 returns both the message and the status, that long output is truncated, and that an interrupted command stops promptly.
