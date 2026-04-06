# Spec: Pipeline Cache (`pipeline-cache.ts`)

## Overview

`pipeline-cache.ts` is a synchronous, SQLite-backed cache module that prevents redundant paid API calls across pipeline runs. It is instantiated once in `index.ts` and passed to no library modules — only `index.ts` touches it. All reads happen **before** a network call; all writes happen **immediately after** a successful call.

DB file: `./cache.db` (project root, created automatically on first run).

---

## Why This Module Exists

The pipeline makes two paid API calls per subtopic:

1. **Anthropic Haiku** — generates a `searchQuery` from the subtopic's `description`
2. **Perplexity Agent API** — enriches the subtopic with web search results

With 100+ subtopics per roadmap, re-runs caused by bugs or partial failures are expensive. This module caches both results so that re-runs only pay for subtopics that were not previously processed.

---

## Database Schema

```sql
PRAGMA foreign_keys = ON;

-- A roadmap topic, identified by the URL path segment.
-- e.g. https://roadmap.sh/engineering-manager → id = "engineering-manager"
CREATE TABLE IF NOT EXISTS topics (
  id          TEXT PRIMARY KEY,
  url         TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  last_run_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- A subtopic node scraped from the roadmap SVG.
-- id is the data-node-id attribute (e.g. "4v5yLKYVcMh0s7SQuf__C").
-- search_query is NULL until Step 3 (Anthropic) completes.
-- synthesized_text is NULL until Step 4 (Perplexity) completes.
CREATE TABLE IF NOT EXISTS subtopics (
  id               TEXT PRIMARY KEY,
  topic_id         TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  title            TEXT NOT NULL,
  description      TEXT NOT NULL,
  search_query     TEXT,
  synthesized_text TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Static resources bundled with each subtopic in the roadmap.sh JSON response.
-- Covers both the free `resources` array and the `paidResources` array.
-- id maps to the _id field from the roadmap.sh JSON payload.
-- type examples: "article", "course", "feed", "video"
-- is_paid: 0 = free (from resources[]), 1 = paid (from paidResources[])
CREATE TABLE IF NOT EXISTS roadmap_resources (
  id          TEXT PRIMARY KEY,
  subtopic_id TEXT NOT NULL REFERENCES subtopics(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  url         TEXT NOT NULL,
  type        TEXT NOT NULL,
  is_paid     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Web search results returned by the Perplexity Agent API.
-- PK is composite (url, subtopic_id) to allow the same URL to appear
-- under multiple subtopics without silent overwrites.
-- The Perplexity-internal id field is NOT stored; it is reconstituted
-- as the 1-based array index when results are read back from the cache.
-- The queries[] field from PerplexitySearchOutput is NOT stored;
-- it is reconstituted as [] since the concept.eta template does not use it.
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
);
```

### Schema source reference

Schema shape derived from the following example payloads in `context/`:

| Table | Source file |
|---|---|
| `subtopics` + `roadmap_resources` | `context/roadmap/resource-allocation@4v5yLKYVcMh0s7SQuf__C.json` |
| `subtopics` + `roadmap_resources` | `context/roadmap/tests-should-be-fast-and-independent@mzt7fvx6ab3tmG1R1NcLO.json` |
| `perplexity_search_results` | `context/perplexity/response.output_item.done.json` |
| `subtopics.synthesized_text` | `context/perplexity/response.output_text.done.json` |

---

## `PipelineCache` Class

File: `src/lib/pipeline-cache.ts`

`PipelineCache` does **not** manage the database connection or migrations directly. It receives an already-open `Database` instance from `src/data/db.ts` and operates purely as a query layer.

### Constructor

```ts
constructor(db: Database)
```

- Accepts a `Database` instance opened and migrated by `src/data/db.ts`
- All methods are **synchronous** — `bun:sqlite` is synchronous by design

### Methods

#### `upsertTopic(id: string, url: string): void`

Inserts the topic or updates `last_run_at` if it already exists. Does not overwrite `created_at`.

#### `upsertSubtopics(topicId: string, subtopics: SubtopicNodeWithData[]): void`

Bulk-upserts all subtopics for the given topic in a single transaction.

- On conflict, updates `title`, `description`, `topic_id`, and `updated_at`
- **Must NOT overwrite `search_query` or `synthesized_text`** — those columns are written exclusively by `setSearchQuery` and `setEnrichedResult`

#### `upsertRoadmapResources(subtopicId: string, resources: RoadmapResource[], paidResources: RoadmapPaidResource[]): void`

Bulk-upserts all resources for a subtopic in a single transaction.

- Combines the `resources` array (is_paid = 0) and `paidResources` array (is_paid = 1) from the subtopic JSON
- Uses `INSERT OR REPLACE` — idempotent on re-runs
- `RoadmapResource` shape: `{ _id, title, url, type }`
- `RoadmapPaidResource` shape: `{ _id, title, url, type, topicIds, status }` — only `_id`, `title`, `url`, `type` are stored; `topicIds` and `status` are ignored

#### `getSearchQuery(subtopicId: string): string | null`

Returns the cached `search_query` for a subtopic, or `null` if not yet generated.

#### `setSearchQuery(subtopicId: string, query: string): void`

Writes the `search_query` for a subtopic. Updates `updated_at`.

#### `getEnrichedResult(subtopicId: string): CachedEnrichedResult | null`

Returns the cached Perplexity result for a subtopic, or `null` if not yet enriched.

Returns `null` if `synthesized_text IS NULL` or if no `perplexity_search_results` rows exist for the subtopic.

When reconstituting results:
- `id` field: synthesized as `index + 1` (1-based, matching Perplexity's original ordering)
- `queries` field: reconstituted as `[]` — not stored, template does not use it

```ts
interface CachedEnrichedResult {
  synthesizedText: string;
  searchOutput: {
    queries: string[];       // always [] when read from cache
    results: PerplexitySearchResult[];
    type: "search_results";
  };
}
```

#### `setEnrichedResult(subtopicId: string, synthesizedText: string, results: PerplexitySearchResult[]): void`

Writes the full Perplexity enrichment result in a single transaction:

1. `UPDATE subtopics SET synthesized_text = ?, updated_at = ? WHERE id = ?`
2. `DELETE FROM perplexity_search_results WHERE subtopic_id = ?` (idempotent re-run safety)
3. Bulk `INSERT INTO perplexity_search_results` for each result

#### `close(): void`

Delegates to the underlying `Database` instance. Called in a `finally` block in `index.ts` via `db.close()`; `PipelineCache` itself forwards the call to keep the caller's interface clean.

---

## `index.ts` Wiring

### Flag

```sh
bun ./index.ts [--no-cache] <roadmapUrl>
```

`--no-cache`: skips all cache **reads** (all subtopics treated as misses). Still **writes** results to the DB so future runs without `--no-cache` use the fresh data.

### Step 2 — after `fetchAllSubtopics`

```ts
cache.upsertTopic(roadmapTitle, roadmapUrl);
cache.upsertSubtopics(roadmapTitle, subtopics);
// upsert roadmap.sh resources from each subtopic's JSON payload
for (const node of subtopics) {
  cache.upsertRoadmapResources(node.nodeId, node.resources ?? [], node.paidResources ?? []);
}
```

### Step 3 — Anthropic (parallel, per-node cache check)

```ts
const subtopicsWithQueries = await Promise.all(
  subtopics.map(async (node) => {
    const cached = noCache ? null : cache.getSearchQuery(node.nodeId);
    if (cached !== null) return { ...node, searchQuery: cached };
    const searchQuery = await generateSearchQuery(anthropic, node);
    cache.setSearchQuery(node.nodeId, searchQuery);
    return { ...node, searchQuery };
  })
);
```

### Step 4 — Perplexity (sequential, write before next call)

```ts
const enriched: EnrichedSubtopicNode[] = [];
for (const node of subtopicsWithQueries) {
  const cached = noCache ? null : cache.getEnrichedResult(node.nodeId);
  if (cached !== null) {
    enriched.push({ ...node, ...cached });
    continue;
  }
  const result = await searchSubtopic(perplexity, node);
  cache.setEnrichedResult(node.nodeId, result.synthesizedText, result.searchOutput.results);
  enriched.push(result);
}
```

Step 4 is sequential (not `Promise.all`) so each Perplexity result is durably written before the next call starts. A crash at subtopic 80/100 loses only the in-flight call.

---

## Constraints

- **Only `index.ts` is modified** to add cache behavior. `subtopic-scraper.ts`, `llm-query-generator.ts`, and `perplexity-enricher.ts` remain stateless and have no knowledge of the cache.
- All cache methods are synchronous. Do not use `async`/`await` inside `PipelineCache`.
- Import `Database` from `bun:sqlite`. No third-party SQLite library.

---

## File Placement

```
src/
  lib/
    pipeline-cache.ts          ← query layer; receives Database from src/data/db.ts
  data/
    db.ts                      ← opens the Database instance, calls migrate()
    migrate.ts                 ← migration runner; applies pending migrations in order
    migrations/
      001_initial.ts           ← DDL for all four tables (full schema above)
cache.db                       ← created at runtime (gitignored)
```

### Responsibility split

| File | Responsibility |
|---|---|
| `src/data/db.ts` | Open `./cache.db`, run `PRAGMA foreign_keys = ON`, call `migrate(db)`, export the `Database` instance |
| `src/data/migrate.ts` | Accept a `Database` instance, apply each migration file in `migrations/` in order if not already applied; uses a `_migrations` tracking table |
| `src/data/migrations/001_initial.ts` | Exports a SQL string (or `up(db: Database): void` function) containing the full `CREATE TABLE IF NOT EXISTS` DDL for all four tables |
| `src/lib/pipeline-cache.ts` | Imports `Database` from `bun:sqlite`; accepts `db` in constructor; all domain queries live here |

### `index.ts` instantiation

```ts
import { openDb } from "./src/data/db.ts";
import { PipelineCache } from "./src/lib/pipeline-cache.ts";

const db = openDb();          // opens cache.db, runs migrations
const cache = new PipelineCache(db);

try {
  // ... pipeline steps ...
} finally {
  cache.close();              // closes db
}
```

---

## Environment Variables

None. The cache is file-based with no external service dependency.
