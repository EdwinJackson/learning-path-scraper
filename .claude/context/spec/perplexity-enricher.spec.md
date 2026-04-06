# Spec: Perplexity Enricher

## Overview

This module takes the `SubtopicNodeWithQuery[]` array produced by the LLM query generator, issues a Perplexity Agent API call for each subtopic, and captures two streaming output events: `response.output_item.done` (structured search results) and `response.output_text.done` (the agent's synthesized text response). It then renders each enriched node as an Obsidian-compatible, wiki-link-friendly Markdown file using an **Eta** template and writes them to disk. It is written in **TypeScript** and runs on **Bun**.

This is a **programmatic pipeline step**. LLM inference for query construction is handled upstream in `llm-query-generator.ts` — by the time nodes reach this module, each one already carries a pre-built `searchQuery` field. This module's job is to fire Agent API calls, collect the two output events, and render output.

---

## Dependencies

### Install Eta

[Eta](https://eta.js.org) is a lightweight embedded JS templating engine with full TypeScript support. Add it before implementing:

```sh
bun add eta
```

### Perplexity SDK

Already declared in `package.json` as `@perplexity-ai/perplexity_ai`. No additional install needed.

---

## Types

### Existing types (from upstream modules)

```ts
// From subtopic-scraper
interface SubtopicNode {
  nodeId: string;
  title: string;
}

// From llm-query-generator — the input type for this module
interface SubtopicNodeWithQuery extends SubtopicNodeWithData {
  searchQuery: string;
}
```

### New types

```ts
interface PerplexitySearchResult {
  id: number;
  title: string;
  url: string;
  snippet: string;
  date: string | null;
  last_updated: string | null;
  source: string;
}

interface PerplexitySearchOutput {
  queries: string[];
  results: PerplexitySearchResult[];
  type: "search_results";
}

interface EnrichedSubtopicNode extends SubtopicNodeWithQuery {
  searchOutput: PerplexitySearchOutput;  // from response.output_item.done
  synthesizedText: string;              // from response.output_text.done
}
```

`PerplexitySearchOutput` is a direct structural match for the `item` field in a `response.output_item.done` streaming event. `PerplexitySearchResult` matches each element of `item.results`. Both `date` and `last_updated` are nullable because the API marks them optional.

---

## Perplexity Client

Instantiate the client once at the module level using the `Perplexity` class from `@perplexity-ai/perplexity_ai`. The API key is read from `PERPLEXITY_API_KEY` in the environment. Bun loads `.env` automatically — no `dotenv` required.

```ts
import Perplexity from "@perplexity-ai/perplexity_ai";

const client = new Perplexity(); // reads PERPLEXITY_API_KEY from env
```

---

## Functions

Each function has a single responsibility. They are designed to be composable.

### `searchSubtopic(client: Perplexity, node: SubtopicNodeWithQuery): Promise<EnrichedSubtopicNode>`

Issues a single streaming Agent API call and returns the node with both output events attached.

- Uses `node.searchQuery` directly as the user message content — no query construction needed here
- Issues a streaming request to the Perplexity Agent API
- Iterates over streamed events, filtering by the `type` field:
  - When `type === "response.output_item.done"`: extract `event.item` as `PerplexitySearchOutput` — this contains `queries`, `results[]`, and `type: "search_results"`
  - When `type === "response.output_text.done"`: extract `event.text` as `synthesizedText`
- Throws if either event was not received by the end of the stream (both are required)
- Throws on API error (does not swallow)

**Event shapes (from `context/perplexity/` example files):**

`response.output_item.done`:
```json
{
  "item": {
    "queries": ["engineering manager resource allocation strategies"],
    "results": [
      {
        "id": 1,
        "date": "2026-03-06",
        "last_updated": "2026-03-23T10:03:34",
        "snippet": "...",
        "source": "web",
        "title": "Resource Allocation: An Engineering Manager's Guide",
        "url": "https://..."
      }
    ],
    "type": "search_results"
  },
  "type": "response.output_item.done"
}
```

`response.output_text.done`:
```json
{
  "text": "For an engineering manager, effective resource allocation...",
  "type": "response.output_text.done"
}
```

### `searchAllSubtopics(client: Perplexity, nodes: SubtopicNodeWithQuery[]): Promise<EnrichedSubtopicNode[]>`

Top-level orchestrator. Fans out all Perplexity Agent API calls and collects results.

- Uses `Promise.all` for concurrency — all requests are issued in parallel
- Returns an array of `EnrichedSubtopicNode` in the same order as the input `nodes`
- Does not mutate the input array

> **Rate limit note:** The Perplexity Agent API has a default rate limit on standard plans. For roadmaps with more than ~40 subtopics, callers should batch requests or use `Promise.allSettled` with retry logic. This is the caller's responsibility; `searchAllSubtopics` itself is fire-and-forget parallel.
>
> **Note:** `roadmapTitle` is not a parameter of `searchAllSubtopics`. Query construction lives in `llm-query-generator.ts`.

### `renderSubtopicMarkdown(eta: Eta, node: EnrichedSubtopicNode): string`

Pure function. Renders a single `EnrichedSubtopicNode` to a Markdown string using the Eta template engine.

- Receives a pre-configured `Eta` instance (constructed once in the caller, see below)
- Calls `eta.render("concept", node)` — Eta resolves this to `src/templates/concept.eta`
- The template receives the node as `it` (Eta's conventional data variable name)
- Returns the rendered string; throws if the template is missing or malformed
- No file I/O — pure data-in / string-out

### `toNoteFilename(node: SubtopicNode): string`

Derives the output filename for a given node.

- Format: `{kebab-case-title}.md`
- Uses the same kebab-case conversion rules as `subtopic-scraper.ts`:
  - Lowercase the entire string
  - Trim leading/trailing whitespace
  - Replace all whitespace runs with a single `-`
- Example: `"Innovation fostering"` → `"innovation-fostering.md"`

### `writeSubtopicNotes(eta: Eta, nodes: EnrichedSubtopicNode[], outputDir: string): Promise<void>`

Writes each enriched node to its own `.md` file inside `outputDir`.

- Creates `outputDir` if it does not exist (use `Bun.$` shell or `fs.mkdirSync` with `{ recursive: true }`)
- For each node: derives filename with `toNoteFilename`, renders with `renderSubtopicMarkdown`, writes with `Bun.write`
- Writes are issued concurrently via `Promise.all`

---

## Template Engine: Eta

### Setup

```ts
import { Eta } from "eta";
import path from "node:path";

const eta = new Eta({
  views: path.join(import.meta.dir, "../templates"), // resolves to src/templates/
  cache: true, // cache compiled templates in production
});
```

`import.meta.dir` is the directory of the current source file. Adjust the relative path if the module moves.

### Template File

The template lives at:

```
src/templates/concept.eta
```

Eta resolves `eta.render("concept", data)` by appending `.eta` to the name and looking it up in the configured `views` directory.

### Data Contract

Eta exposes the data object as `it` inside every template. When calling `eta.render("concept", node)`, the template receives the full `EnrichedSubtopicNode`:

| Template expression                    | Source field                      | Type                       |
| -------------------------------------- | --------------------------------- | -------------------------- |
| `it.nodeId`                            | `node.nodeId`                     | `string`                   |
| `it.title`                             | `node.title`                      | `string`                   |
| `it.searchQuery`                       | `node.searchQuery`                | `string`                   |
| `it.synthesizedText`                   | `node.synthesizedText`            | `string`                   |
| `it.searchOutput.queries`              | `node.searchOutput.queries`       | `string[]`                 |
| `it.searchOutput.results`             | `node.searchOutput.results`       | `PerplexitySearchResult[]` |
| `it.searchOutput.results[n].id`        | result id                         | `number`                   |
| `it.searchOutput.results[n].title`     | result title                      | `string`                   |
| `it.searchOutput.results[n].url`       | result URL                        | `string`                   |
| `it.searchOutput.results[n].snippet`   | result snippet                    | `string`                   |
| `it.searchOutput.results[n].date`      | publication date                  | `string \| null`           |
| `it.searchOutput.results[n].last_updated` | last updated                   | `string \| null`           |

### What the template produces

`concept.eta` renders a single Obsidian note with the following structure:

- **YAML frontmatter** — `id`, `title`, `tags` (`concept`, `knowledge-base`), `created` (today's ISO date), `source-count`
- **Overview** — `it.synthesizedText` rendered as the body of the note (the agent's full synthesized response, which includes inline source citations like `[web:1]`)
- **Search Results** — one `###` section per entry in `it.searchOutput.results`, each with its `title`, `snippet`, and a collapsible `[!cite]` callout linking to the `url`
- **Conceptual Map** — a static relation table (pre-filled with row labels; user fills in `[[wikilinks]]`) and a `dataview` code block that auto-lists notes linking back to this one
- **Applications & Examples**, **Assumptions & Limitations**, **Open Questions** — placeholder sections for manual expansion
- **References** — numbered list of all sources with `date` and `last_updated` where available

### Syntax reference

Eta uses `<%= %>` for escaped output, `<%- %>` for raw output, and `<% %>` for logic. Whitespace trimming is controlled with `-` (e.g., `-%>` trims the trailing newline). See [eta.js.org/docs](https://eta.js.org/docs/intro/template-syntax) for full syntax.

---

## Output Directory Structure

```
{outputDir}/
  innovation-fostering.md
  stakeholder-management.md
  performance-reviews.md
  ...
```

The `outputDir` is `./outputs/{roadmapTitle}/` and is accepted as a parameter from `index.ts`.

---

## Implementation Notes

- **Single `Eta` instance.** Construct it once in `index.ts` and pass it into `renderSubtopicMarkdown` and `writeSubtopicNotes` — do not instantiate inside per-node functions.
- **Do not import `dotenv`.** Bun loads `.env` automatically. `PERPLEXITY_API_KEY` is available as `process.env.PERPLEXITY_API_KEY`.
- **Single Perplexity client instance.** Instantiate `Perplexity` once and pass it as a parameter to avoid redundant auth overhead.
- **Composability with upstream.** `searchAllSubtopics` accepts `SubtopicNodeWithQuery[]` — the output of `generateAllSearchQueries` from `llm-query-generator.ts` pipes straight in with no adapter.
- **All functions should be individually unit-testable** with no shared mutable state. Pass `Eta` and `Perplexity` instances as parameters rather than relying on module-level singletons inside functions.
- `index.ts` wires the full pipeline: scrape → enrich → write. Example invocation:

```sh
$ bun ./index.ts https://roadmap.sh/engineering-manager
```

---

## File Placement

```
src/
  lib/
    subtopic-scraper.ts   # existing
    llm-query-generator.ts  # existing
    perplexity-enricher.ts  # new — all named exports
  templates/
    concept.eta           # Eta template — do not modify programmatically
```

All functions in `perplexity-enricher.ts` should be exported as named exports.
