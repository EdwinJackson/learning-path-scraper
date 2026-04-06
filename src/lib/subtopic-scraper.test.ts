import { describe, it, expect, mock, beforeEach } from "bun:test";
import {
  toKebabCase,
  buildSubtopicUrl,
  buildRoadmapApiUrl,
  fetchRoadmapNodes,
  fetchAllSubtopics,
} from "@lib/subtopic-scraper.ts";
import type { RoadmapApiResponse } from "@types/index.ts";

describe("toKebabCase", () => {
  it("converts spaces to hyphens and lowercases", () => {
    expect(toKebabCase("EM vs Tech Lead vs IC")).toBe("em-vs-tech-lead-vs-ic");
  });

  it("trims leading and trailing whitespace", () => {
    expect(toKebabCase("  Hello World  ")).toBe("hello-world");
  });

  it("handles already-kebab strings", () => {
    expect(toKebabCase("already-kebab")).toBe("already-kebab");
  });
});

describe("buildSubtopicUrl", () => {
  it("constructs the correct subtopic URL", () => {
    const url = buildSubtopicUrl("https://roadmap.sh", {
      nodeId: "oKbeLp4YB8rI1Q3vi0EnG",
      title: "EM vs Tech Lead vs IC",
    });
    expect(url.toString()).toBe(
      "https://roadmap.sh/em-vs-tech-lead-vs-ic@oKbeLp4YB8rI1Q3vi0EnG.json",
    );
  });
});

describe("buildRoadmapApiUrl", () => {
  it("converts a roadmap page URL to the API URL", () => {
    const url = buildRoadmapApiUrl("https://roadmap.sh/engineering-manager");
    expect(url.toString()).toBe(
      "https://roadmap.sh/api/v1-official-roadmap/engineering-manager",
    );
  });
});

describe("fetchRoadmapNodes", () => {
  beforeEach(() => {
    mock.restore();
  });

  it("fetches and filters subtopic nodes from the API", async () => {
    const mockResponse: RoadmapApiResponse = {
      _id: "68246b4811b0d8940850489e",
      nodes: [
        {
          id: "oKbeLp4YB8rI1Q3vi0EnG",
          type: "subtopic",
          data: { label: "EM vs Tech Lead vs IC" },
        },
        {
          id: "sectionNode1",
          type: "section",
          data: { label: "" },
        },
        {
          id: "aSZ2uVCmpAdEPjJt6VKG4",
          type: "subtopic",
          data: { label: "Another Topic" },
        },
      ],
    };

    global.fetch = mock(() =>
      Promise.resolve(new Response(JSON.stringify(mockResponse), { status: 200 })),
    );

    const result = await fetchRoadmapNodes("https://roadmap.sh/engineering-manager");

    expect(result.topicId).toBe("68246b4811b0d8940850489e");
    expect(result.nodes).toHaveLength(2);
    expect(result.nodes[0]).toEqual({
      nodeId: "oKbeLp4YB8rI1Q3vi0EnG",
      title: "EM vs Tech Lead vs IC",
    });
    expect(result.nodes[1]).toEqual({
      nodeId: "aSZ2uVCmpAdEPjJt6VKG4",
      title: "Another Topic",
    });
  });

  it("throws on non-OK response", async () => {
    global.fetch = mock(() =>
      Promise.resolve(new Response("Not Found", { status: 404, statusText: "Not Found" })),
    );

    expect(
      fetchRoadmapNodes("https://roadmap.sh/engineering-manager"),
    ).rejects.toThrow("404");
  });
});

describe("fetchAllSubtopics", () => {
  beforeEach(() => {
    mock.restore();
  });

  it("fetches roadmap nodes then fetches each subtopic's data", async () => {
    const mockRoadmapResponse: RoadmapApiResponse = {
      _id: "68246b4811b0d8940850489e",
      nodes: [
        {
          id: "oKbeLp4YB8rI1Q3vi0EnG",
          type: "subtopic",
          data: { label: "EM vs Tech Lead vs IC" },
        },
      ],
    };

    const mockSubtopicData = {
      description: "Explains the difference between EM, Tech Lead, and IC roles.",
      resources: [],
      paidResources: [],
    };

    let callCount = 0;
    global.fetch = mock(() => {
      callCount++;
      if (callCount === 1) {
        return Promise.resolve(
          new Response(JSON.stringify(mockRoadmapResponse), { status: 200 }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify(mockSubtopicData), { status: 200 }),
      );
    });

    const results = await fetchAllSubtopics(
      "https://roadmap.sh/engineering-manager",
      "https://roadmap.sh/engineering-manager",
    );

    expect(results).toHaveLength(1);
    expect(results[0].nodeId).toBe("oKbeLp4YB8rI1Q3vi0EnG");
    expect(results[0].title).toBe("EM vs Tech Lead vs IC");
    expect(results[0].description).toBe(
      "Explains the difference between EM, Tech Lead, and IC roles.",
    );
  });
});
