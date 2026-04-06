import type { Database } from "bun:sqlite";

export function up(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS topics (
      id          TEXT PRIMARY KEY,
      url         TEXT NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      last_run_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS subtopics (
      id               TEXT PRIMARY KEY,
      topic_id         TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
      title            TEXT NOT NULL,
      description      TEXT NOT NULL,
      search_query     TEXT,
      synthesized_text TEXT,
      created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS roadmap_resources (
      id          TEXT PRIMARY KEY,
      subtopic_id TEXT NOT NULL REFERENCES subtopics(id) ON DELETE CASCADE,
      title       TEXT NOT NULL,
      url         TEXT NOT NULL,
      type        TEXT NOT NULL,
      is_paid     INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS perplexity_search_results (
      url          TEXT NOT NULL,
      subtopic_id  TEXT NOT NULL REFERENCES subtopics(id) ON DELETE CASCADE,
      title        TEXT NOT NULL,
      snippet      TEXT NOT NULL,
      date         TEXT,
      last_updated TEXT,
      source       TEXT NOT NULL,
      created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      PRIMARY KEY (url, subtopic_id)
    )
  `);
}
