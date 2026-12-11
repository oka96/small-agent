import type { Turn, TurnStore, TurnSummary } from "./history";

type TreeRow = { turn: TurnSummary; depth: number; parentNumber: number };

function sessionRows(turns: TurnSummary[], currentId: string): TreeRow[] {
  const byId = new Map(turns.map(turn => [turn.id, turn]));
  const ancestors = new Set<string>();
  let root = byId.get(currentId);
  while (root?.parentId) {
    if (ancestors.has(root.id)) throw new Error("Cycle in the current session's parent links.");
    ancestors.add(root.id);
    root = byId.get(root.parentId);
  }
  if (!root) throw new Error("A turn in the current session's parent chain is missing or unreadable.");

  const children = new Map<string, TurnSummary[]>();
  for (const turn of turns.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) {
    if (!turn.parentId) continue;
    const siblings = children.get(turn.parentId);
    if (siblings) siblings.push(turn);
    else children.set(turn.parentId, [turn]);
  }
  const rows: TreeRow[] = [];
  const stack = [{ turn: root, depth: 0, parentNumber: 0 }];
  while (stack.length) {
    const row = stack.pop()!;
    rows.push(row);
    const branch = children.get(row.turn.id) ?? [];
    for (let i = branch.length - 1; i >= 0; i--) {
      stack.push({ turn: branch[i], depth: row.depth + 1, parentNumber: rows.length });
    }
  }
  return rows;
}

async function showRecord(turn: Turn) {
  // Escape terminal controls that JSON permits literally while preserving their JSON values.
  const json = JSON.stringify(turn, null, 2).replace(/[\u007f-\u009f\p{Bidi_Control}]/gu,
    char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0")) + "\n";
  const bat = Bun.which("bat") ?? Bun.which("batcat");
  if (bat && process.stderr.isTTY && process.env.TERM !== "dumb") {
    const color = process.env.NO_COLOR === undefined ? "always" : "never";
    const child = Bun.spawn([bat, "--no-config", "--language=json", "--style=numbers,grid",
      "--decorations=always", `--color=${color}`, "--paging=never", "-"], {
      stdin: new Blob([json]), stdout: 2, stderr: "ignore",
    });
    if (await child.exited === 0) return;
  }
  process.stderr.write(json);
}

export class SessionTree {
  private rows: TreeRow[] = [];
  constructor(private store: TurnStore) {}

  get open() { return this.rows.length > 0; }

  async browse(currentId: string | null) {
    if (!currentId) {
      console.error("No saved turns in this session yet.");
      return;
    }
    this.rows = sessionRows(await this.store.summaries(), currentId);
    for (const [index, { turn, depth, parentNumber }] of this.rows.entries()) {
      const branch = parentNumber ? "  ".repeat(Math.min(depth, 8)) + `↳ #${parentNumber} ` : "";
      const current = turn.id === currentId ? " (current)" : "";
      console.error(`${index + 1}. ${branch}${turn.id.slice(0, 8)} [${turn.status}]${current} ${turn.preview}`);
    }
    console.error("Choose a turn number to view its JSON. Press Enter or q to return to chat.");
  }

  async select(input: string) {
    if (!input || input === "q") {
      this.rows = [];
      return;
    }
    const row = /^[1-9]\d*$/.test(input) ? this.rows[Number(input) - 1] : undefined;
    if (!row) {
      console.error(`Choose a turn from 1 to ${this.rows.length}, or press Enter to return.`);
      return;
    }
    await showRecord(await this.store.read(row.turn.id));
  }
}
