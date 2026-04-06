- Fetch roadmap.sh page (e.g. https://roadmap.sh/engineering-manager)
- Extract all of the subtopics
- Create URL and fetch json files containing the subtopic details
- Use LLM call to create search query for that subtopic from the description field in the json file. 
  - save it to the same subtopic object as `searchQuery`
- Use `searchQuery` to request more search results from the perplexity Agent API
  - Save the `response.output_item.done` and `response.output_text.done` events to the subtopic
- For each subtopic, using the `src/templates/concept.eta` Eta template, create a new concept markdown file in the `outputs/` directory.

## Caching

- Use Bun.sqlite
- introduce a new src/lib/pipeline-cache.ts module and modify only index.ts wiring.
- skip LLM for subtopics that already have a cached search_query
- skip Perplexity for subtopics that already have enriched results
- create a new spec file for caching that describes these requirements
  - should define a SQLite schema
  - should define tables for Topics, Subtopics, and PerplexitySearchResults.
  - `SearchQuery`s generated from the Anthropic API should be saved to the Subtopics table as part of a subtopic record.
  - Before any of the network calls are made, we should check the database for records before making the response.
  - Any failed requests should still successfully write to the database, we can accept synchronous calls here as stability is more important than speed.
- Create a `--no-cache` flag for ignoring the cache so we can fetch new information on future pipeline runs.


## Database Requirements

- Topic has many Subtopics
- Subtopic has many PerplexitySearchResults
- Topic id is the URL path segment from the roadmap page 
  - e.g. if the URL is `https://roadmap.sh/engineering-manager` then the topic id is `engineering-manager`
- Subtopic id is the `data-node-id` attribute extracted from the `<g>` tags.
- For PerplexitySearchResults the IDs are autoincremented, so that will not work in our database, we should use their `url` property instead as the PK for the record. It should also have an FK relationship on the subtopic ID.
