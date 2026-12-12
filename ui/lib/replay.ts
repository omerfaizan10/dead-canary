import { readFileSync } from "node:fs";
import path from "node:path";
import type { Replay } from "./data";

/** Read one run's replay file at build time. Only the page for that run receives it. */
export function loadReplay(id: string): Replay {
  const file = path.join(process.cwd(), "data", "runs", `${id}.json`);
  return JSON.parse(readFileSync(file, "utf8")) as Replay;
}
