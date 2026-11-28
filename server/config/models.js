// inputTokens is the most prompt tokens JOEBOT sends to that model in one
// request, system prompt and tool schemas included. Groq free tier counts
// input tokens against an 8000 tokens per minute limit, so it gets headroom.
export default {
  all: [
    {provider: 'puter', model: 'default', inputTokens: 30000},
    {provider: 'groq', model: 'openai/gpt-oss-120b', inputTokens: 6000},
    {
      provider: 'openrouter',
      model: process.env.OPENROUTER_MODEL || 'nvidia/nemotron-3-ultra-550b-a55b:free',
      inputTokens: 60000
    },
    {provider: 'gemini', model: 'gemini-3.6-flash', inputTokens: 60000}
  ]
};
