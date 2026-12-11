# File tools

The file tools accept relative paths within the launch directory.

| Tool | Behavior |
| --- | --- |
| `read` | Read a range of lines from a UTF-8 text file. Line numbers start at 1. The default range is the first 200 lines, and the result includes up to 24,000 characters of file content. |
| `write` | Create or overwrite a text file, creating parent directories as needed. |
| `edit` | Replace one exact, unique occurrence of a nonempty string. If the text is missing or matches more than once, the tool returns an error and preserves the file. |

Reads and edits accept regular UTF-8 text files up to 8 MiB. Writes and edits take effect immediately.

## Verification

With a key configured, start in an empty temporary directory and run these tasks in order.

```sh
small-agent "Write hello.txt containing exactly hello, read it back, and report its contents."
small-agent "Use the edit tool to replace hello with goodbye in hello.txt."
cat hello.txt
```

The first answer should report `hello`. After the edit, the file should contain `goodbye`.
