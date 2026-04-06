import Perplexity from "@perplexity-ai/perplexity_ai";

const client = new Perplexity();

const response = await client.responses.create({
  preset: "pro-search",
  input: [
    {
      type: "message",
      role: "user",
      content:
        "engineering manager resource allocation strategies team capacity planning budget management",
    },
  ],
});

// ./response.output_item.done.json
console.log(response.output_item); // gets the search results

// ./response.output_text.done.json
console.log(response.output_text); // gets the response text
