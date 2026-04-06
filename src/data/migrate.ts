import type { Database } from "bun:sqlite";
import { up as up001 } from "@data/migrations/001_initial.ts";

const migrations = [{ name: "001_initial", up: up001 }];

export function migrate(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY
    )
  `);

  const applied = new Set(
    db.query<{ name: string }, []>("SELECT name FROM _migrations").all().map((r) => r.name)
  );

  for (const { name, up } of migrations) {
    if (applied.has(name)) continue;
    up(db);
    db.run("INSERT INTO _migrations (name) VALUES (?)", [name]);
  }
}
