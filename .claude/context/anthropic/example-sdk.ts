import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY, // Bun auto-loads .env
});

const inputContent = `# Resource Allocation

  An Engineering Manager juggles various responsibilities, one the most critical being effective resource allocation. This includes assigning the right team members to the right tasks, as well as wisely distributing budget and physical resources. While it's challenging to strike a balance between the needs of the project, the team's capabilities, and budgetary constraints, effective managers employ tools and data analysis to make informed decisions.

  For Resource Allocation, skills such as prediction, foresight, and understanding of team dynamics and capabilities are necessary. It’s crucial to understand potential bottlenecks and plan for unforeseen situations.

  Engineering Managers often work closely with stakeholders and teams to regularly review and adjust resource allocation, thus ensuring the team remains on track, projects are delivered on time, and resources are used productively. Regular communication and transparent decision-making processes also boost team morale.
`;

const response = await client.messages.create({
  model: "claude-sonnet-4-6",
  max_tokens: 1024,
  tools: [
    {
      name: "format_response",
      description: "Format the response in a structured way",
      input_schema: {
        type: "object",
        properties: {
          searchTerm: { type: "string" },
        },
        required: ["searchTerm"],
      },
    },
  ],
  tool_choice: { type: "any" }, // Forces Claude to use the tool
  messages: [{ role: "user", content: inputContent }],
});

// Extract the structured data from the tool call
const toolUse = response.content.find((b) => b.type === "tool_use");
const structured = toolUse?.input;
/*
  { searchTerm: "Paris" }
*/
