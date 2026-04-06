import type { Database } from "bun:sqlite";
import type { SubtopicNodeWithData } from "@lib/subtopic-scraper.ts";
import type { PerplexitySearchResult } from "@lib/perplexity-enricher.ts";
import type { RoadmapResource, RoadmapPaidResource } from "@types/index.ts";

export interface CachedEnrichedResult {
  synthesizedText: string;
  searchOutput: {
    queries: string[];
    results: PerplexitySearchResult[];
    type: "search_results";
  };
}

export class PipelineCache {
  constructor(private readonly db: Database) {}

  upsertTopic(id: string, url: string): void {
    this.db.run(
      `INSERT INTO topics (id, url)
       VALUES (?, ?)
       ON CONFLICT(id) DO UPDATE SET last_run_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
      [id, url],
    );
  }

  upsertSubtopics(topicId: string, subtopics: SubtopicNodeWithData[]): void {
    const stmt = this.db.prepare(
      `INSERT INTO subtopics (id, topic_id, title, description)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         topic_id    = excluded.topic_id,
         title       = excluded.title,
         description = excluded.description,
         updated_at  = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
    );

    const upsertMany = this.db.transaction((nodes: SubtopicNodeWithData[]) => {
      for (const node of nodes) {
        stmt.run(node.nodeId, topicId, node.title, node.description);
      }
    });

    upsertMany(subtopics);
  }

  upsertRoadmapResources(
    subtopicId: string,
    resources: RoadmapResource[],
    paidResources: RoadmapPaidResource[],
  ): void {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO roadmap_resources (id, subtopic_id, title, url, type, is_paid)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );

    const upsertAll = this.db.transaction(() => {
      for (const r of resources) {
        stmt.run(r._id, subtopicId, r.title, r.url, r.type, 0);
      }
      for (const r of paidResources) {
        stmt.run(r._id, subtopicId, r.title, r.url, r.type, 1);
      }
    });

    upsertAll();
  }

  getSearchQuery(subtopicId: string): string | null {
    const row = this.db
      .query<
        { search_query: string | null },
        [string]
      >("SELECT search_query FROM subtopics WHERE id = ?")
      .get(subtopicId);
    return row?.search_query ?? null;
  }

  setSearchQuery(subtopicId: string, query: string): void {
    this.db.run(
      `UPDATE subtopics
       SET search_query = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?`,
      [query, subtopicId],
    );
  }

  getEnrichedResult(subtopicId: string): CachedEnrichedResult | null {
    const row = this.db
      .query<
        { synthesized_text: string | null },
        [string]
      >("SELECT synthesized_text FROM subtopics WHERE id = ?")
      .get(subtopicId);

    if (!row?.synthesized_text) return null;

    const resultRows = this.db
      .query<
        {
          url: string;
          title: string;
          snippet: string;
          date: string | null;
          last_updated: string | null;
          source: string;
        },
        [string]
      >(
        `SELECT url, title, snippet, date, last_updated, source
         FROM perplexity_search_results
         WHERE subtopic_id = ?
         ORDER BY rowid ASC`,
      )
      .all(subtopicId);

    if (resultRows.length === 0) return null;

    const results: PerplexitySearchResult[] = resultRows.map((r, i) => ({
      id: i + 1,
      url: r.url,
      title: r.title,
      snippet: r.snippet,
      date: r.date,
      last_updated: r.last_updated,
      source: r.source,
    }));

    return {
      synthesizedText: row.synthesized_text,
      searchOutput: {
        queries: [],
        results,
        type: "search_results",
      },
    };
  }

  setEnrichedResult(
    subtopicId: string,
    synthesizedText: string,
    results: PerplexitySearchResult[],
  ): void {
    const updateSubtopic = this.db.prepare(
      `UPDATE subtopics
       SET synthesized_text = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?`,
    );
    const deleteResults = this.db.prepare(
      "DELETE FROM perplexity_search_results WHERE subtopic_id = ?",
    );
    const insertResult = this.db.prepare(
      `INSERT INTO perplexity_search_results (url, subtopic_id, title, snippet, date, last_updated, source)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );

    const persist = this.db.transaction(() => {
      updateSubtopic.run(synthesizedText, subtopicId);
      deleteResults.run(subtopicId);
      for (const r of results) {
        insertResult.run(
          r.url,
          subtopicId,
          r.title,
          r.snippet,
          r.date ?? null,
          r.last_updated ?? null,
          r.source,
        );
      }
    });

    persist();
  }

  close(): void {
    this.db.close();
  }
}
