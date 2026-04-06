We need to request data from the roadmap.sh site. There is a corresponding json file that powered each page. We can fetch it from the roadmap API by reverse-engineering the request based on the originally inputted URL.

if we are fetching this page:
```
https://roadmap.sh/engineering-manager
```

Then we can modify the URL to add in these segments to predictably get the data nodes for subtopics.
```
https://roadmap.sh/api/v1-official-roadmap/engineering-manager
```
See an example of the response at `.claude/context/roadmap/engineering-manager.json`
- Let's create a type structure for this in `src/types/index.ts`

the structure is:
```json
{
  "_id": "68246b4811b0d8940850489e",
  "nodes": [
    {
        "id": "oKbeLp4YB8rI1Q3vi0EnG",
        "type": "subtopic",
        "data": {
            "label": "EM vs Tech Lead vs IC",
        }
    }
  ]
}
```
- Get the `topicId` at `_id`
- for each subtopic node, extract:
  - `id`: for constructing the URL
  - `data.label`: for constructing the URL

This is effectively getting the same data as the `parseSubtopics` function. We can refactor that implementation to make use of these inputs.

The example provided above will create a subtopic fetcher URL like this:
```
https://roadmap.sh/engineering-manager/em-vs-tech-lead-vs-ic@oKbeLp4YB8rI1Q3vi0EnG.json
```
