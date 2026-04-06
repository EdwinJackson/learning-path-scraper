import type {
  RoadmapResource,
  RoadmapPaidResource,
  RoadmapApiResponse,
} from "@types/index.ts";
import { logger } from "@lib/logger.ts";

export interface SubtopicNode {
  nodeId: string;
  title: string;
}

export interface SubtopicData {
  description: string;
  [key: string]: unknown;
}

export type SubtopicNodeWithData = SubtopicNode & SubtopicData;

export function extractResources(node: SubtopicNodeWithData): {
  resources: RoadmapResource[];
  paidResources: RoadmapResource[];
} {
  const resources = Array.isArray(node["resources"])
    ? (node["resources"] as RoadmapResource[])
    : [];
  const paidResources = Array.isArray(node["paidResources"])
    ? (node["paidResources"] as RoadmapResource[])
    : [];
  return { resources, paidResources };
}

export function toKebabCase(str: string): string {
  return str
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s/g, "-");
}

export function buildSubtopicUrl(baseUrl: string, node: SubtopicNode): URL {
  return new URL(
    `${toKebabCase(node.title)}@${node.nodeId}.json`,
    baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`,
  );
}

export async function fetchSubtopicData<T>(url: URL): Promise<T> {
  logger.debug("Fetching subtopic data", { url: url.toString() });
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch subtopic data from ${url}: ${response.status} ${response.statusText}`,
    );
  }
  return response.json() as Promise<T>;
}

export function buildRoadmapApiUrl(roadmapUrl: string): URL {
  const url = new URL(roadmapUrl);
  const slug = url.pathname.replace(/^\//, "");
  return new URL(`/api/v1-official-roadmap/${slug}`, url.origin);
}

export async function fetchRoadmapNodes(
  roadmapUrl: string,
): Promise<{ topicId: string; nodes: SubtopicNode[] }> {
  const apiUrl = buildRoadmapApiUrl(roadmapUrl);
  const response = await fetch(apiUrl);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch roadmap data from ${apiUrl}: ${response.status} ${response.statusText}`,
    );
  }
  const data = (await response.json()) as RoadmapApiResponse;
  const nodes = data.nodes
    .filter((n) => n.type === "subtopic")
    .map((n) => ({ nodeId: n.id, title: n.data.label }));
  logger.info("Roadmap nodes fetched", { topicId: data._id, count: nodes.length });
  return { topicId: data._id, nodes };
}

export async function fetchAllSubtopics(
  roadmapUrl: string,
  baseUrl: string,
): Promise<SubtopicNodeWithData[]> {
  const { nodes } = await fetchRoadmapNodes(roadmapUrl);
  return Promise.all(
    nodes.map(async (node) => {
      const url = buildSubtopicUrl(baseUrl, node);
      const data = await fetchSubtopicData<SubtopicData>(url);
      return { ...node, ...data };
    }),
  );
}
