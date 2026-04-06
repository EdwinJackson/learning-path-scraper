import type Anthropic from "@anthropic-ai/sdk";
import type { SubtopicNodeWithData } from "@lib/subtopic-scraper.ts";
import { createRateLimiter } from "@lib/rate-limiter.ts";
import { ANTHROPIC_RATE_LIMIT } from "@constants.ts";
import { logger } from "@lib/logger.ts";

const anthropicLimiter = createRateLimiter(ANTHROPIC_RATE_LIMIT);

export interface SubtopicNodeWithQuery extends SubtopicNodeWithData {
  searchQuery: string;
}

export async function generateSearchQuery(
  client: Anthropic,
  node: SubtopicNodeWithData,
): Promise<string> {
  logger.debug("Generating search query via Claude", { nodeId: node.nodeId, title: node.title });
  const response = await anthropicLimiter(() =>
    client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 256,
      system:
        "You are a search query specialist. Given a subtopic title and its description, produce a concise, high-signal web search query (10-20 words) that will surface the most relevant learning resources. Focus on the core concept and any key frameworks, skills, or tools mentioned. Do not include generic filler words.",
      tool_choice: { type: "tool", name: "format_response" },
      tools: [
        {
          name: "format_response",
          description:
            "Output a focused web search query for the given subtopic",
          input_schema: {
            type: "object",
            properties: {
              searchQuery: {
                type: "string",
                description:
                  "A concise web search query (5–10 words) that will surface high-quality resources for this subtopic in the context of its parent roadmap",
              },
            },
            required: ["searchQuery"],
          },
        },
      ],
      messages: [
        {
          role: "user",
          content: `Title: ${node.title}\n\nDescription:\n${node.description}`,
        },
      ],
    }),
  );

  const toolUse = response.content.find((block) => block.type === "tool_use");
  if (!toolUse) {
    throw new Error(
      `No tool_use block found in Anthropic response for subtopic: ${node.nodeId}`,
    );
  }

  return (toolUse.input as { searchQuery: string }).searchQuery;
}

export async function generateAllSearchQueries(
  client: Anthropic,
  nodes: SubtopicNodeWithData[],
): Promise<SubtopicNodeWithQuery[]> {
  return Promise.all(
    nodes.map(async (node) => {
      const searchQuery = await generateSearchQuery(client, node);
      return { ...node, searchQuery };
    }),
  );
}
