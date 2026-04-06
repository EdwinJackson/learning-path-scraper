# Spec: LLM Query Generator

## Overview

This module takes the `SubtopicNodeWithData[]` array produced by the subtopic scraper (which includes a `description` field from the per-subtopic JSON endpoint), issues one Anthropic LLM call per subtopic to synthesise a focused web search query from that description, and returns `SubtopicNodeWithQuery[]` — each node extended with a `searchQuery` field.

This step sits between the JSON fetch (Step 2) and the Perplexity enrichment (Step 4) in the pipeline.

---

## Types

```ts
// Imported from subtopic-scraper
interface SubtopicNode {
  nodeId: string;
  title: string;
}

interface SubtopicData {
  description: string;
  [key: string]: unknown;
}

type SubtopicNodeWithData = SubtopicNode & SubtopicData;

// New type defined in this module
interface SubtopicNodeWithQuery extends SubtopicNodeWithData {
  searchQuery: string;  // LLM-synthesised web search query for this subtopic
}
```

---

## Anthropic Client

Instantiate the client once in `index.ts` and pass it as a parameter. Do not instantiate inside library functions.

```ts
import Anthropic from "@anthropic-ai/sdk";

const anthropic = new Anthropic(); // reads ANTHROPIC_API_KEY from env automatically
```

Bun loads `.env` automatically — no `dotenv` required.

---

## Functions

### `generateSearchQuery(client: Anthropic, node: SubtopicNodeWithData): Promise<string>`

Issues a single Anthropic LLM call to derive a focused web search query from a subtopic's description.

- Uses `client.messages.create()` with `tool_choice: { type: "any" }` to force structured output
- Passes the subtopic `title` and `description` as the user message
- Defines one tool, `format_response`, with a single required property `searchQuery: string`
- Extracts the `searchQuery` value from the first `tool_use` block in `response.content`
- Throws a descriptive error if no `tool_use` block is found in the response

**Model and parameters:**

| Parameter    | Value                    |
|--------------|--------------------------|
| `model`      | `"claude-haiku-4-5-20251001"` |
| `max_tokens` | `256`                    |
| `tool_choice`| `{ type: "any" }`        |

Use Haiku for this step — the task is simple query extraction and latency/cost matters when processing many subtopics in parallel.

**Tool definition:**

```ts
{
  name: "format_response",
  description: "Output a focused web search query for the given subtopic",
  input_schema: {
    type: "object",
    properties: {
      searchQuery: {
        type: "string",
        description: "A concise web search query (5–10 words) that will surface high-quality resources for this subtopic in the context of its parent roadmap",
      },
    },
    required: ["searchQuery"],
  },
}
```

**System prompt:**

```
You are a search query specialist. Given a subtopic title and its description, produce a concise, high-signal web search query (5–10 words) that will surface the most relevant learning resources. Focus on the core concept and any key frameworks, skills, or tools mentioned. Do not include generic filler words.
```

**User message format:**

```
Title: {node.title}

Description:
{node.description}
```

### `generateAllSearchQueries(client: Anthropic, nodes: SubtopicNodeWithData[]): Promise<SubtopicNodeWithQuery[]>`

Top-level orchestrator. Fans out one LLM call per subtopic and merges the result back onto each node.

- Uses `Promise.all` — all requests run in parallel
- Returns `SubtopicNodeWithQuery[]` in the same order as the input `nodes`
- Does not mutate the input array; spreads each node into a new object: `{ ...node, searchQuery }`

---

## Implementation Notes

- **Do not use this module's functions to build a fallback.** If `generateSearchQuery` throws, let the error propagate. Retries and error handling are the caller's concern.
- **Single Anthropic client instance.** Pass it as a parameter to avoid redundant initialisation on each call.
- **All functions should be individually unit-testable** with no shared mutable state.
- The `SubtopicNodeWithQuery` type is the canonical input to `searchAllSubtopics` in `perplexity-enricher.ts` — the `searchQuery` field replaces the need for `buildSearchQuery` to reconstruct the query from scratch.

---

## Environment Variables

| Variable           | Required | Description                                          |
|--------------------|----------|------------------------------------------------------|
| `ANTHROPIC_API_KEY`| Yes      | API key for the Anthropic client. Loaded automatically from `.env` by Bun. |

---

## File Placement

```
src/
  lib/
    subtopic-scraper.ts       # existing
    llm-query-generator.ts    # new — named exports
    perplexity-enricher.ts    # existing
```

Both `generateSearchQuery` and `generateAllSearchQueries` should be exported as named exports.
