# Configuration

`joebot --setup` (or `npm run setup`) writes your settings to `.env` in the Joebot folder. Run it again to switch service, key or model. You can also copy [`.env.example`](../.env.example) to `.env` and edit it by hand. Never commit `.env`.

## Any service, key and model

```bash
JOEBOT_BASE_URL=https://api.openai.com/v1
JOEBOT_API_KEY=your key
JOEBOT_MODEL=the model id
```

| Service | `JOEBOT_BASE_URL` |
|---|---|
| OpenRouter | leave it out |
| OpenAI | `https://api.openai.com/v1` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` |
| Groq | `https://api.groq.com/openai/v1` |
| Anthropic | `https://api.anthropic.com/v1` |
| Ollama | `http://localhost:11434/v1` (no key needed) |
| LM Studio | `http://localhost:1234/v1` (no key needed) |

Pick a model that supports tool calling, or Joebot can chat but cannot read files or run commands. Your provider bills you for paid models.

## All settings

| Variable | Purpose |
|---|---|
| `JOEBOT_BASE_URL` | The service address. Leave it out for OpenRouter. |
| `JOEBOT_API_KEY` | The key for that service. `OPENROUTER_API_KEY` still works for OpenRouter. |
| `JOEBOT_MODEL` | The first model to use. Optional on OpenRouter, which has free defaults. |
| `JOEBOT_FALLBACKS` | Up to two more models, comma separated, tried when the first is busy. |
| `JOEBOT_ALLOW_PAID` | OpenRouter only. Set to `1` to allow models that cost credit. |
| `TAVILY_API_KEY` | Turns on web search. |
| `JOEBOT_TIMEOUT_MS` | How long a model may stay silent before Joebot tries your next one. A reply that is still arriving is never cut off. Default 90000. |
| `JOEBOT_RETRIES` | How often to try again when every model is busy. Default 2, up to 5, and `0` turns it off. |
| `JOEBOT_MAX_STEPS` | Steps before it stops and asks whether to carry on. Default 20, up to 100. |
| `JOEBOT_COMMAND_TIMEOUT_MS` | How long Joebot waits for a shell command before it lets it carry on in the background. Default 30000. |
| `JOEBOT_MCP_START_MS` | How long an [MCP server](mcp.md) has to start. Default 60000, because the first start can include a download. |
| `JOEBOT_INPUT_TOKENS` | Largest prompt sent per request. Default 60000. Lower it for a small local model; raise it for a long context model. File reads and history grow with it. |
| `JOEBOT_ASCII` | Set to `1` to force plain ASCII drawing. |

The free OpenRouter defaults are `nvidia/nemotron-3-ultra-550b-a55b:free`, then `z-ai/glm-5.3:free`, then `google/gemma-4-31b-it:free`. Free models come and go; run `npm run models` to see which of yours answer.

**Web search.** When your message asks for a search ("search for", "google", "look up"), your words are sent exactly as you typed them. Any other time the model writes the query. A query that looks like it holds a key is not sent.

**Standing instructions.** Put instructions you want Joebot to always follow in `~/.joebot/JOEBOT.md` (every folder) or `JOEBOT.md` in a project folder. Joebot also reads the project's `AGENTS.md` for its coding rules. When they disagree, `JOEBOT.md` wins.

## Memory

| What | Where it is kept |
|---|---|
| About you, read in every project | `~/.joebot/memory/MEMORY.md` |
| About one project, read only there | `~/.joebot/projects/<project>/memory/MEMORY.md` |

`/memory` shows both lists and the exact files. They are plain markdown, one fact to a line, so you can edit or delete them yourself; changes count from your next message.

* A project is a git repository, with all its subfolders and worktrees. Without git it is the folder you started Joebot in. In your home folder there is no project, so facts go to the list about you.
* If you move or rename a project folder, Joebot sees a new project. To keep its memory, copy the old `MEMORY.md` into the folder `/memory` now shows.
* About 4000 characters of each list are sent with a message, newest facts first. Older ones stay in the file, and `/memory` says when that happens.
* Joebot shows you the exact words and asks before it saves one.
* Text that looks like an API key or token is not saved.
* Before version 1.2.0 there was one list for everything, in the Joebot folder. It moves to the list about you the first time memory is read.

## OpenRouter free limits

Other services set their own limits. OpenRouter limits free models to **20 requests a minute** and **50 requests a day**, or 1000 a day once you have bought at least 10 dollars of credit ([source](https://openrouter.ai/docs/api/reference/limits)). The daily count resets at 00:00 UTC.

Every step of a task is one request, so a question that needs three tool calls uses four. Type `/usage` to see what is left today.
