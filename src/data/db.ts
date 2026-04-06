import { Database } from "bun:sqlite";
import { migrate } from "@data/migrate.ts";

export function openDb(): Database {
  const db = new Database("./cache.db");
  db.run("PRAGMA foreign_keys = ON");
  migrate(db);
  return db;
}
