import type { Eta } from "eta";
import type Perplexity from "@perplexity-ai/perplexity_ai";
import { createRateLimiter } from "@lib/rate-limiter.ts";
import { PERPLEXITY_RATE_LIMIT } from "@constants.ts";
import { logger } from "@lib/logger.ts";
import { PipelineCache } from "@lib/pipeline-cache.ts";

const perplexityLimiter = createRateLimiter(PERPLEXITY_RATE_LIMIT);
import type { OutputItem } from "@perplexity-ai/perplexity_ai/resources";
import { mkdirSync } from "node:fs";
import type { SubtopicNode } from "@lib/subtopic-scraper.ts";
import type { SubtopicNodeWithQuery } from "@lib/llm-query-generator.ts";

export interface PerplexitySearchResult {
  id: number;
  title: string;
  url: string;
  snippet: string;
  date: string | null;
  last_updated: string | null;
  source: string;
}

export interface PerplexitySearchOutput {
  queries: string[];
  results: PerplexitySearchResult[];
  type: "search_results";
}

export interface EnrichedSubtopicNode extends SubtopicNodeWithQuery {
  searchOutput: PerplexitySearchOutput;
  synthesizedText: string;
}

const cache = new PipelineCache();

export async function searchSubtopic(
  client: Perplexity,
  node: SubtopicNodeWithQuery,
): Promise<EnrichedSubtopicNode> {
  logger.debug("Searching Perplexity", {
    nodeId: node.nodeId,
    query: node.searchQuery,
  });
  const response = await perplexityLimiter(() =>
    client.responses.create({
      preset: "pro-search",
      input: [
        {
          type: "message",
          role: "user",
          content: node.searchQuery,
        },
      ],
    }),
  );

  const synthesizedText = response.output_text ?? "";

  const rawSearchItem = response.output.find(
    (item): item is OutputItem.SearchResultsOutputItem =>
      item.type === "search_results",
  );

  if (!rawSearchItem) {
    throw new Error(
      `No search results received from Perplexity for subtopic: ${node.nodeId}`,
    );
  }
  if (!synthesizedText) {
    throw new Error(
      `No synthesized text received from Perplexity for subtopic: ${node.nodeId}`,
    );
  }

  const searchOutput: PerplexitySearchOutput = {
    queries: rawSearchItem.queries ?? [],
    results: rawSearchItem.results.map((r) => ({
      id: r.id,
      title: r.title,
      url: r.url,
      snippet: r.snippet,
      date: r.date ?? null,
      last_updated: r.last_updated ?? null,
      source: r.source ?? "web",
    })),
    type: "search_results",
  };

  return { ...node, searchOutput, synthesizedText };
}

export async function searchAllSubtopics(
  client: Perplexity,
  nodes: SubtopicNodeWithQuery[],
): Promise<EnrichedSubtopicNode[]> {
  return Promise.all(nodes.map((node) => searchSubtopic(client, node)));
}

export function renderSubtopicMarkdown(
  eta: Eta,
  node: EnrichedSubtopicNode,
): string {
  logger.debug("Rendering subtopic markdown", node);

  return eta.render("concept", node);
}

export function toNoteFilename(node: SubtopicNode): string {
  return node.title.toLowerCase().trim().replace(/\s+/g, "-") + ".md";
}

export async function writeSubtopicNotes(
  eta: Eta,
  nodes: EnrichedSubtopicNode[],
  outputDir: string,
): Promise<void> {
  mkdirSync(outputDir, { recursive: true });
  await Promise.all(
    nodes.map((node) => {
      const filename = toNoteFilename(node);
      logger.debug("---NODE---", { keys: Object.keys(node) });
      logger.info("Writing note", { file: `${outputDir}/${filename}` });
      return Bun.write(
        `${outputDir}/${filename}`,
        renderSubtopicMarkdown(eta, node),
      );
    }),
  );
}
