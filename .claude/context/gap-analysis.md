Let me read all the uploaded files first.Here's the gap analysis:

---

## Gap Analysis: `outline.md` vs. Spec Files

### 1. Outline Step 3 — JSON Fetch Is Dropped (but not replaced)

The outline says to **fetch JSON files** for each subtopic to get their details (including a `description` field). `pipeline.spec.md` explicitly abandons this: *"Use `parseSubtopics` directly — not `fetchAllSubtopics`. The pipeline does not use the per-subtopic JSON endpoints."* However, no spec explains what replaces the `description` data or why this step was removed. The `fetchAllSubtopics` function is fully specced in `subtopic-scraper.spec.md` but is now dead code by the pipeline's own design — this contradiction is unresolved.

### 2. Outline Step 4 — LLM Query Generation Is Gone

The outline explicitly calls for an **LLM call** to synthesise a `searchQuery` from the JSON `description` field, saved back onto the subtopic object. Neither the pipeline spec nor the enricher spec includes any LLM call. `buildSearchQuery` in the enricher is pure string interpolation (`"Innovation fostering Engineering Manager"`), with no access to a description field. The intent of using rich description context to craft a better query is entirely missing.

### 3. Outline Step 5 — Wrong Perplexity API Surface

The outline references the **Perplexity Agent API** and specifically names the streaming events `response.output_item.done` and `response.output_text.done`. The enricher spec instead uses `client.search.create()` — the Search API — which returns structured `{ title, url, snippet, date }` results, not streamed agent output. These are meaningfully different: the Agent API implies a conversational/reasoning model response, while the Search API returns web search results. No spec accounts for this discrepancy or documents the decision to switch.

### 4. `searchQuery` Field Never Makes It onto the Type

The outline says to save `searchQuery` to the subtopic object. `SubtopicNode` is specced with only `nodeId` and `title`. There's no intermediate type (e.g. `SubtopicNodeWithQuery`) and no spec for when or how the query is attached if the enricher approach changes.

### 5. `output` vs. `outputs` Directory Inconsistency

`perplexity-enricher.spec.md` defaults the output dir to `./output/{kebab-case roadmapTitle}/` (singular). `pipeline.spec.md` hardcodes `./outputs/${roadmapTitle}` (plural). These don't agree, which means the two specs would produce files in different places.

### 6. No `concept.eta` Data Contract for the Dropped Fields

The enricher's template data contract (`it.nodeId`, `it.title`, `it.results[n].*`) has no field for the LLM-generated content or description text from the JSON — because those were dropped. If the template was originally designed to show enriched prose from an LLM response, it's now missing its primary content and the spec doesn't address this.

---

**Summary table:**

| Gap | Severity | Where |
|---|---|---|
| JSON fetch step dropped with no rationale | Medium | outline vs pipeline.spec |
| LLM query generation entirely absent | High | outline vs all specs |
| Perplexity Agent API → Search API undocumented switch | High | outline vs enricher.spec |
| `searchQuery` field never typed | Low | outline vs scraper.spec types |
| `output` vs `outputs` directory conflict | Medium | enricher.spec vs pipeline.spec |
| Template missing LLM/description content field | Medium | enricher.spec |
