import { Eta } from "eta";
import Anthropic from "@anthropic-ai/sdk";
import Perplexity from "@perplexity-ai/perplexity_ai";
import path from "node:path";
import { openDb } from "@data/db.ts";
import { PipelineCache } from "@lib/pipeline-cache.ts";
import {
  fetchAllSubtopics,
  extractResources,
} from "@lib/subtopic-scraper.ts";
import { generateSearchQuery } from "@lib/llm-query-generator.ts";
import {
  searchSubtopic,
  writeSubtopicNotes,
  type EnrichedSubtopicNode,
} from "@lib/perplexity-enricher.ts";
import { exitCode } from "node:process";

const args = process.argv.slice(2);
const noCache = args.includes("--no-cache");
const urlArg = args.findIndex((a) => a.includes("--url"));
const roadmapUrl = args[urlArg + 1];

if (!roadmapUrl) {
  process.stderr.write("Usage: bun ./index.ts [--no-cache] <roadmapUrl>\n");
  process.exit(1);
}

let parsedUrl: URL;
try {
  parsedUrl = new URL(roadmapUrl);
} catch {
  process.stderr.write(`Error: invalid URL: ${roadmapUrl}\n`);
  process.exit(1);
}

const roadmapTitle = parsedUrl.pathname.split("/").filter(Boolean).at(-1)!;

const eta = new Eta({
  views: path.join(import.meta.dir, "src/templates"),
  cache: true,
});

// Automatically looks for ANTHROPIC_API_KEY and PERPLEXITY_API_KEY in environment variables
const anthropic = new Anthropic();
const perplexity = new Perplexity();

const db = openDb();
const cache = new PipelineCache(db);

try {
  // Step 1: Fetch subtopics via API, seed cache
  const subtopics = await fetchAllSubtopics(roadmapUrl, roadmapUrl);
  cache.upsertTopic(roadmapTitle, roadmapUrl);
  cache.upsertSubtopics(roadmapTitle, subtopics);
  for (const node of subtopics) {
    const { resources, paidResources } = extractResources(node);
    cache.upsertRoadmapResources(node.nodeId, resources, paidResources);
  }

  // Step 3: Generate search queries via LLM (parallel, cache-aware)
  const subtopicsWithQueries = await Promise.all(
    subtopics.map(async (node) => {
      const cached = noCache ? null : cache.getSearchQuery(node.nodeId);
      if (cached !== null) return { ...node, searchQuery: cached };
      const searchQuery = await generateSearchQuery(anthropic, node);
      cache.setSearchQuery(node.nodeId, searchQuery);
      return { ...node, searchQuery };
    }),
  );

  process.exit(0); // test the LLM call to make the query before continuing.

  // Step 4: Enrich with Perplexity (sequential, cache-aware)
  const enriched: EnrichedSubtopicNode[] = [];
  for (const node of subtopicsWithQueries) {
    const cached = noCache ? null : cache.getEnrichedResult(node.nodeId);
    if (cached !== null) {
      enriched.push({ ...node, ...cached });
      continue;
    }
    const result = await searchSubtopic(perplexity, node);
    cache.setEnrichedResult(
      node.nodeId,
      result.synthesizedText,
      result.searchOutput.results,
    );
    enriched.push(result);
  }

  // Step 5: Write markdown notes
  const outputDir = `./outputs/${roadmapTitle}`;
  await writeSubtopicNotes(eta, enriched, outputDir);

  console.log(`✓ Wrote ${enriched.length} notes to ${outputDir}`);
} catch (error) {
  console.error(error);
} finally {
  cache.close();
}
