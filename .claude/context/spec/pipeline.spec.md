# Spec: Pipeline Entry Point (`index.ts`)

## Overview

`index.ts` is the top-level CLI entry point that wires together the full pipeline:
**fetch → parse → enrich → write**. It accepts a roadmap.sh URL from the command line,
derives a roadmap title from the URL, and drives each pipeline step in sequence using
modules defined in the sub-specs below.

This spec defines only the integration layer. For the implementation details of each
step, defer to the referenced sub-specs.

---

## Referenced Sub-Specs

| File | Responsibility |
|------|----------------|
| `subtopic-scraper.spec.md` | Parsing `SubtopicNode[]` from raw HTML and constructing subtopic fetch URLs |
| `llm-query-generator.spec.md` | Generating a focused `searchQuery` per subtopic from its `description` via Anthropic LLM |
| `perplexity-enricher.spec.md` | Enriching `SubtopicNodeWithQuery[]` via Perplexity search and writing Obsidian markdown files |
| `pipeline-cache.spec.md` | SQLite caching layer — schema, `PipelineCache` class, `src/data/` responsibility split |

---

## CLI Interface

```sh
bun ./index.ts [--no-cache] <roadmapUrl>
```

### Arguments

| Position | Name | Required | Description |
|----------|------|----------|-------------|
| 1 | `roadmapUrl` | Yes | Full URL of a roadmap.sh roadmap page (e.g. `https://roadmap.sh/engineering-manager`) |

### Flags

| Flag | Description |
|------|-------------|
| `--no-cache` | Skips all cache **reads** — every subtopic is treated as a miss and re-processed. Results are still **written** to the DB so future runs without `--no-cache` use the fresh data. Useful when roadmap content has changed or Perplexity results are stale. |

### Example

```sh
# Normal run — uses cached results when available
bun ./index.ts https://roadmap.sh/engineering-manager

# Force re-processing of all subtopics
bun ./index.ts --no-cache https://roadmap.sh/engineering-manager
```

### Validation

- If `roadmapUrl` is missing, print a usage message to `stderr` and exit with code `1`.
- If the URL is structurally invalid (i.e., `new URL(roadmapUrl)` throws), print an
  error and exit with code `1`.
- The URL is detected as the first argument that does not start with `--`:
  ```ts
  const args = process.argv.slice(2);
  const noCache = args.includes("--no-cache");
  const roadmapUrl = args.find((a) => !a.startsWith("--"));
  ```

---

## Deriving `roadmapTitle`

The roadmap title is derived from the **last non-empty path segment** of the URL.

```ts
const roadmapTitle = new URL(roadmapUrl).pathname.split("/").filter(Boolean).at(-1)!;
// "https://roadmap.sh/engineering-manager" → "engineering-manager"
```

This value is passed directly to the enricher's `buildSearchQuery` and used to
construct the output directory path. No further transformation is needed because the
path segment is already kebab-cased on roadmap.sh.

---

## Pipeline Steps

### Step 1 — Fetch roadmap HTML

Fetch the HTML of the roadmap page using the native `fetch` API. The full response body
is read as a string and passed to the parser.

```ts
const response = await fetch(roadmapUrl);
if (!response.ok) {
  throw new Error(`Failed to fetch roadmap: ${response.status} ${response.statusText}`);
}
const html = await response.text();
```

### Step 2 — Parse subtopics, fetch JSON data, and seed cache

Call `fetchAllSubtopics(html, roadmapUrl)` from `src/lib/subtopic-scraper.ts`. This
parses the SVG, constructs the per-subtopic `.json` URLs, fetches them all concurrently,
and returns `SubtopicNodeWithData[]` — each node merged with its JSON payload
(including the `description` field).

After the fetch, upsert all data into the cache:

```ts
cache.upsertTopic(roadmapTitle, roadmapUrl);
cache.upsertSubtopics(roadmapTitle, subtopics);
for (const node of subtopics) {
  cache.upsertRoadmapResources(node.nodeId, node.resources ?? [], node.paidResources ?? []);
}
```

See `subtopic-scraper.spec.md` for the `SubtopicNodeWithData` type, URL construction
rules, and selector logic. See `pipeline-cache.spec.md` for upsert semantics.

### Step 3 — Generate search queries via LLM (parallel, cache-aware)

For each subtopic, check the cache before calling Anthropic. All checks and calls run
in parallel via `Promise.all`:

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

Anthropic calls are independent, so parallelism is safe. A crash between two calls
wastes at most one call (~$0.0003 for Haiku).

See `llm-query-generator.spec.md` for the `SubtopicNodeWithQuery` type, model parameters,
tool definition, and prompt format.

### Step 4 — Enrich with Perplexity (sequential, cache-aware)

For each subtopic, check the cache before calling Perplexity. Calls run **sequentially**
so each result is durably written before the next call starts:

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

A crash at subtopic 80/100 loses only the in-flight call; all previous results are
already persisted.

See `perplexity-enricher.spec.md` for the `EnrichedSubtopicNode` type, client
instantiation, and rate-limit guidance.

### Step 5 — Write markdown notes

Call `writeSubtopicNotes(eta, enrichedNodes, outputDir)` from
`src/lib/perplexity-enricher.ts` to render and write one Obsidian-compatible `.md`
file per subtopic.

---

## Output Directory

```
outputs/{roadmapTitle}/
  innovation-fostering.md
  stakeholder-management.md
  ...
```

The `outputDir` passed to `writeSubtopicNotes` is always:

```ts
const outputDir = `./outputs/${roadmapTitle}`;
```

The enricher creates the directory if it does not exist.

---

## Instantiation

Construct shared instances once in `index.ts` and pass them as parameters — do not
instantiate inside library functions.

```ts
import { Eta } from "eta";
import Anthropic from "@anthropic-ai/sdk";
import Perplexity from "@perplexity-ai/perplexity_ai";
import path from "node:path";
import { openDb } from "./src/data/db.ts";
import { PipelineCache } from "./src/lib/pipeline-cache.ts";

const eta = new Eta({
  views: path.join(import.meta.dir, "src/templates"),
  cache: true,
});

const anthropic = new Anthropic(); // reads ANTHROPIC_API_KEY from .env automatically
const perplexity = new Perplexity(); // reads PERPLEXITY_API_KEY from .env automatically

const db = openDb();              // opens ./cache.db, runs migrations
const cache = new PipelineCache(db);
```

The `db` and `cache` instances must be closed in a `finally` block to ensure the
SQLite file is flushed on both normal exit and on thrown errors:

```ts
try {
  // ... pipeline steps ...
} finally {
  cache.close();
}
```

---

## Full Wiring (pseudocode)

```ts
const args = process.argv.slice(2);
const noCache = args.includes("--no-cache");
const roadmapUrl = args.find((a) => !a.startsWith("--"));

// Validate
if (!roadmapUrl) { /* print usage, exit 1 */ }

// Derive title
const roadmapTitle = new URL(roadmapUrl).pathname.split("/").filter(Boolean).at(-1)!;

const db = openDb();
const cache = new PipelineCache(db);

try {
  // Step 1: Fetch
  const html = await fetch(roadmapUrl).then(r => r.text());

  // Step 2: Parse + fetch JSON data, then seed cache
  const subtopics = await fetchAllSubtopics(html, roadmapUrl);
  cache.upsertTopic(roadmapTitle, roadmapUrl);
  cache.upsertSubtopics(roadmapTitle, subtopics);
  for (const node of subtopics) {
    cache.upsertRoadmapResources(node.nodeId, node.resources ?? [], node.paidResources ?? []);
  }

  // Step 3: Generate search queries (parallel, cache-aware)
  const subtopicsWithQueries = await Promise.all(
    subtopics.map(async (node) => {
      const cached = noCache ? null : cache.getSearchQuery(node.nodeId);
      if (cached !== null) return { ...node, searchQuery: cached };
      const searchQuery = await generateSearchQuery(anthropic, node);
      cache.setSearchQuery(node.nodeId, searchQuery);
      return { ...node, searchQuery };
    })
  );

  // Step 4: Enrich with Perplexity (sequential, cache-aware)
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

  // Step 5: Write
  const outputDir = `./outputs/${roadmapTitle}`;
  await writeSubtopicNotes(eta, enriched, outputDir);

  console.log(`✓ Wrote ${enriched.length} notes to ${outputDir}`);
} finally {
  cache.close();
}
```

---

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `ANTHROPIC_API_KEY`  | Yes | API key for the Anthropic client. Loaded automatically from `.env` by Bun. |
| `PERPLEXITY_API_KEY` | Yes | API key for the Perplexity client. Loaded automatically from `.env` by Bun. |

---

## File Placement

```
index.ts               ← this file
src/
  lib/
    subtopic-scraper.ts
    llm-query-generator.ts
    perplexity-enricher.ts
    pipeline-cache.ts
  data/
    db.ts              ← opens cache.db, runs migrations, exports openDb()
    migrate.ts         ← migration runner
    migrations/
      001_initial.ts   ← DDL for all four tables
  templates/
    concept.eta
outputs/               ← created at runtime
cache.db               ← created at runtime (gitignored)
```

See `pipeline-cache.spec.md` for the full schema, `PipelineCache` class interface, and
responsibility split across the `src/data/` files.
