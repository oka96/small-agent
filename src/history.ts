import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ResponseInput } from "openai/resources/responses/responses";

export interface Turn {
  version: 1;
  id: string;
  parentId: string | null;
  createdAt: string;
  model: string;
  status: "running" | "completed" | "failed" | "interrupted";
  items: ResponseInput;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type TurnSummary = Pick<Turn, "id" | "parentId" | "createdAt" | "status"> & { preview: string };
class InvalidRecord extends Error {}

export class TurnStore {
  private constructor(private directory: string) {}

  static async forProject(root: string, state = process.env.XDG_STATE_HOME) {
    const base = state && isAbsolute(state) ? state : join(homedir(), ".local", "state");
    const project = createHash("sha256").update(await realpath(root)).digest("hex");
    return new TurnStore(join(base, "small-agent", "conversations", project));
  }

  async save(turn: Turn) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const path = join(this.directory, turn.id + ".json");
    const temp = path + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temp, JSON.stringify(turn, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      await rename(temp, path);
    } finally {
      await rm(temp, { force: true });
    }
  }

  async restore(id: string): Promise<ResponseInput> {
    const seen = new Set<string>();
    const turns: ResponseInput[] = [];
    let current: string | null = id;
    while (current !== null) {
      if (seen.has(current)) throw new Error(`Cycle in conversation history at ${current}.`);
      seen.add(current);
      const turn = await this.read(current);
      if (turn.status === "running") throw new Error(`Turn ${current} has not been finalized.`);
      turns.push(turn.items);
      current = turn.parentId;
    }
    return turns.reverse().flat();
  }

  async summaries(): Promise<TurnSummary[]> {
    const summaries: TurnSummary[] = [];
    for (const entry of await readdir(this.directory, { withFileTypes: true })) {
      const id = entry.name.slice(0, -5);
      if (!entry.isFile() || !entry.name.endsWith(".json") || !uuid.test(id)) continue;
      try {
        const turn = await this.read(id);
        const prompt = turn.items[0];
        const text = "content" in prompt && typeof prompt.content === "string" ? prompt.content : "";
        const line = stripVTControlCharacters(text).replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, " ").trim();
        summaries.push({
          id, parentId: turn.parentId, createdAt: turn.createdAt, status: turn.status,
          preview: line.length > 64 ? line.slice(0, 63) + "…" : line,
        });
      } catch (error) {
        // An unrelated incomplete or damaged record must not prevent browsing a valid tree.
        if (!(error instanceof InvalidRecord)) throw error;
      }
    }
    return summaries;
  }

  async read(id: string): Promise<Turn> {
    if (!uuid.test(id)) throw new Error("Expected a UUID for the saved turn ID.");
    let source: string;
    try {
      source = await readFile(join(this.directory, id + ".json"), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new InvalidRecord(`No saved turn ${id} in this project.`);
      throw error;
    }
    // A parse error can quote part of the transcript. Report the record ID instead.
    let turn: Turn;
    try { turn = JSON.parse(source); } catch { throw new InvalidRecord(`Invalid JSON for turn ${id}.`); }
    const prompt = turn?.items?.[0];
    if (turn?.version !== 1 || turn.id !== id ||
        !(turn.parentId === null || (typeof turn.parentId === "string" && uuid.test(turn.parentId))) ||
        !["running", "completed", "failed", "interrupted"].includes(turn.status) ||
        typeof turn.createdAt !== "string" || typeof turn.model !== "string" ||
        !Array.isArray(turn.items) || !prompt || typeof prompt !== "object" ||
        !("role" in prompt) || prompt.role !== "user" || typeof prompt.content !== "string" ||
        !turn.items.every((item: unknown) => item !== null && typeof item === "object" && !Array.isArray(item))) {
      throw new InvalidRecord(`Invalid conversation record for turn ${id}.`);
    }
    return turn;
  }
}
