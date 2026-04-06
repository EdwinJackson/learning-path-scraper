> ## Documentation Index
> Fetch the complete documentation index at: https://bun.com/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Extract links from a webpage using HTMLRewriter

## Extract links from a webpage

Bun's [HTMLRewriter](/runtime/html-rewriter) API can be used to efficiently extract links from HTML content. It works by chaining together CSS selectors to match the elements, text, and attributes you want to process. Here is an example of how to extract links from a webpage. You can pass `.transform` a `Response`, `Blob`, or `string`.

```ts
interface SubtopicNode {
  nodeId: string;
  title: string;
}

// --- Parsing ---

function parseSubtopics(html: string): SubtopicNode[] {
  const subtopics: SubtopicNode[] = [];

  const rewriter = new HTMLRewriter().on(
    'g[data-node-id][data-type="subtopic"][data-title]',
    {
      element(el) {
        subtopics.push({
          nodeId: el.getAttribute('data-node-id')!,
          title: el.getAttribute('data-title')!,
        });
      },
    }
  );

  await rewriter.transform(new Response(html)).text();

  return subtopics;
}

// --- URL Construction ---

function toKebabCase(str: string): string {
  return str.trim().toLowerCase().replace(/\s+/g, '-');
}

function buildSubtopicUrl(baseUrl: string, node: SubtopicNode): URL {
  const slug = `${toKebabCase(node.title)}@${node.nodeId}.json`;
  return new URL(slug, baseUrl);
}

// --- Fetching ---

async function fetchSubtopicData<T>(url: URL): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
  return res.json() as Promise<T>;
}

// --- Orchestration ---

async function fetchAllSubtopics<T>(html: string, baseUrl: string): Promise<T[]> {
  const subtopics = parseSubtopics(html);
  const urls = subtopics.map((node) => buildSubtopicUrl(baseUrl, node));

  return Promise.all(urls.map((url) => fetchSubtopicData<T>(url)));
}
```

See [Docs > API > HTMLRewriter](/runtime/html-rewriter) for complete documentation on HTML transformation with Bun.
