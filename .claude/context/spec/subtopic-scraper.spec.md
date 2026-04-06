# Spec: Subtopic Scraper

## Overview

This module parses an HTML string server-side, extracts structured subtopic nodes from a specific SVG element, constructs fetch URLs for each node, and retrieves their corresponding JSON data concurrently. It is written in **TypeScript** and runs on **Bun**.

---

## Types

```ts
interface SubtopicNode {
  nodeId: string;
  title: string;
}

/** Shape returned by a roadmap.sh per-subtopic JSON endpoint. */
interface SubtopicData {
  description: string;   // prose explanation of the subtopic
  [key: string]: unknown; // endpoint may include additional fields; ignore them
}

/** A parsed subtopic node merged with its fetched JSON data. */
type SubtopicNodeWithData = SubtopicNode & SubtopicData;
```

---

## Target Element

The subtopic nodes live inside an SVG element at the following location in the document:

```
/html/body/main/div[3]/div[2]/div[1]/svg
```

Each subtopic is a `<g>` tag that satisfies **all three** of the following attribute conditions:

- `data-node-id` — present with any non-empty value (serves as the unique identifier)
- `data-type="subtopic"` — must equal exactly `"subtopic"`
- `data-title` — present with any non-empty string value (the human-readable label)

Example matching element:

```html
<g data-node-id="WLpTOX_NI9r4JoSoqON1L" data-type="subtopic" data-title="Innovation fostering">
```

---

## URL Construction

Each `SubtopicNode` maps to a `.json` file path using the following format:

```
/{kebab-case-title}@{nodeId}.json
```

This path is appended to a **base URL** that is provided at runtime. Example:

| Field     | Value                          |
|-----------|--------------------------------|
| `title`   | `"Innovation fostering"`       |
| `nodeId`  | `"njqjYPMQK3nGYtqHzUylo"`     |
| **Result**| `/innovation-fostering@njqjYPMQK3nGYtqHzUylo.json` |

Full resolved URL example:

```
https://roadmap.sh/engineering-manager/innovation-fostering@njqjYPMQK3nGYtqHzUylo.json
```

**Kebab-case conversion rules:**
- Lowercase the entire string
- Trim leading/trailing whitespace
- Replace all whitespace runs (including multiple consecutive spaces) with a single `-`

---

## Functions

Each function has a single responsibility. They are designed to be composable.

### `parseSubtopics(html: string): Promise<SubtopicNode[]>`

Uses Bun's built-in `HTMLRewriter` to scan the HTML string and collect all matching `<g>` elements. Returns an array of `SubtopicNode` objects.

- Uses the CSS selector: `g[data-node-id][data-type="subtopic"][data-title]`
- The selector handles all filtering — no post-processing needed
- Non-null assertions (`!`) on `getAttribute` calls are safe because selector match guarantees attribute presence

### `toKebabCase(str: string): string`

Pure utility. Converts a human-readable title string into a URL-safe kebab-case slug.

- No external dependencies
- Input: `"Innovation fostering"` → Output: `"innovation-fostering"`

### `buildSubtopicUrl(baseUrl: string, node: SubtopicNode): URL`

Constructs a `URL` object for a given `SubtopicNode` by combining the kebab-case slug and `nodeId` into the path format, then resolving it against `baseUrl`.

- Returns a `URL` object (not a raw string) for type safety and correctness
- Uses the native `URL` constructor for base + path resolution — handles trailing slashes gracefully

### `fetchSubtopicData<T>(url: URL): Promise<T>`

Fetches a single subtopic JSON file. Throws a descriptive error if the response is not `ok`.

- Generic over `T` — callers provide or infer the expected response shape
- Does not swallow HTTP errors silently

### `fetchAllSubtopics(html: string, baseUrl: string): Promise<SubtopicNodeWithData[]>`

Top-level orchestrator. Parses the HTML, constructs all subtopic JSON URLs, fans out all fetches concurrently, and merges each JSON response with its originating `SubtopicNode`.

- Uses `Promise.all` — all requests run in parallel
- Each resolved item is the `SubtopicNode` (nodeId, title) merged with the fetched `SubtopicData` (description, …)
- Returns results in the same order as the subtopics discovered in the HTML
- `baseUrl` is the roadmap page URL (e.g. `https://roadmap.sh/engineering-manager`); path resolution is handled by `buildSubtopicUrl`

---

## Implementation Notes

- **No third-party HTML parsing library is required.** Bun ships `HTMLRewriter` natively.
- `HTMLRewriter` does not enforce XPath-level scoping. If `<g data-type="subtopic">` elements appear elsewhere in the document outside the target SVG, they will also be matched. If document structure cannot be guaranteed, add a depth or ancestry guard.
- All functions should be individually unit-testable with no shared mutable state.
- `parseSubtopics` must be `async` due to the `await` on the `HTMLRewriter` transform.
- `index.ts` should be the entrypoint to the application
- execution should be done via command-line with commands like `$ ./index.ts https://roadmap.sh/engineering-manager` 

---

## File Placement

This module should be implemented as a single file, e.g.:

```
src/lib/subtopic-scraper.ts
```

All five functions should be exported as named exports.
