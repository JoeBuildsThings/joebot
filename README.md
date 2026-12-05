<div align="center">

<img src="assets/banner.svg" alt="JOEBOT, a terminal AI agent with tool calling" width="100%"/>

<p>
  <img src="https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js"/>
  <img src="https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript"/>
  <img src="https://img.shields.io/badge/Ink-4D9DFF?style=for-the-badge&logo=react&logoColor=white" alt="Ink terminal interface"/>
  <img src="https://img.shields.io/badge/Powered_by-Grok-000000?style=for-the-badge&logo=x&logoColor=white" alt="Powered by xAI Grok"/>
  <img src="https://img.shields.io/badge/Status-Active_development-2EE6E6?style=for-the-badge" alt="Status: active development"/>
</p>

</div>

# JOEBOT: terminal AI agent with tool calling

JOEBOT is a personal AI agent for the terminal. It reads and searches your code, runs shell commands, searches the live web and remembers what you tell it, and it asks before it changes anything. It runs in Termux on Android, routes across several AI providers, and also ships a local web app.

<img src="assets/divider.svg" width="100%" alt=""/>

## See it work

<img src="assets/demo.svg" alt="Animated illustration of a JOEBOT session with an approval card before a file is written" width="100%"/>

*An illustrated session, not a recording. Real replies depend on the model that answers.*

<img src="assets/divider.svg" width="100%" alt=""/>

## Why it is different

* **Real tool calling.** The model picks tools, the agent loop runs them and feeds the results back, up to 8 steps per request.
* **Safe by default.** Reads and searches run on their own. Writes, shell commands and Composio actions stop at an approval card that waits for your keypress.
* **Grok first.** xAI Grok is the primary model, with `grok-build-0.1`, xAI's agentic coding model, as the default. It runs the full tool calling loop, streamed, through xAI's API. Grok can also be reached through Puter.
* **Provider fallback.** Providers are tried in the order set in `server/config/models.js` (xAI Grok, then Groq, OpenRouter, Gemini and Puter), so a rate limit on one does not end your session. Providers with no key are skipped, and if the model you picked fails, the chat says why and names the model that answered. Type `/model` to see or change the order.
* **Honest reporting.** The core prompt requires JOEBOT to report only what it observed, and to lead with any failure.
* **Personal memory.** Tell it a preference and it keeps it. Tell it to forget and it is gone.
* **Two interfaces.** The terminal interface, built with Ink, has the full agent: tools, approvals, saved chats. The local web app is plain chat with history and no tools yet.

<img src="assets/divider.svg" width="100%" alt=""/>

## Tools

* `read_file`, `list_files` and `search_code` work inside the project and allowed storage folders. Automatic.
* `web_search` uses Tavily with the exact words you typed. A second search in the same turn reuses the first result. Automatic.
* `remember` and `forget` manage personal memory. Automatic.
* `write_file` creates or changes a file. Needs approval.
* `run_command` runs a shell command. Needs approval.
* `use_composio` finds actions in connected apps such as Gmail or GitHub, and only when you ask for it by name. Running one needs approval.

<img src="assets/divider.svg" width="100%" alt=""/>

## Safety model

* **Approval card.** Typing yes in chat does not count. Only the keypress on the card does, and the card always shows the full command. "Yes for this session" covers only that exact command or file, and is never offered for chained commands.
* **File sandbox.** Access is limited to the folder you start JOEBOT in, plus phone storage on Termux. Starting in your home folder turns file and shell tools off. Symlinks are resolved and broken ones refused, and every `.env` file, `.git`, `.ssh`, `node_modules` and `.git-credentials` are blocked. Huge and binary files are not read.
* **Shell guard.** Commands run without any environment variable named like a key, token or password, so they cannot leak your API keys. Paths outside the project are rejected, commands time out after 30 seconds, and output is capped at 8000 characters.
* **Context budget.** Tool results are cut to their head and tail before they enter history, and history is trimmed to each provider's token budget with a note listing what was dropped, which keeps small free tiers working.

<img src="assets/divider.svg" width="100%" alt=""/>

## How it works

<img src="assets/flow.svg" alt="JOEBOT architecture: you, agent loop, approval gate, tools, router and AI providers" width="100%"/>

1. You send a message from the terminal.
2. The agent loop sends the conversation and the tool definitions to the router.
3. The router tries the providers in order and returns either a reply or tool calls.
4. Safe tools run immediately. Risky tools wait at the approval gate.
5. Results go back to the model, and the loop repeats until it has a final answer or reaches 8 steps.

The order and models live in `server/config/models.js`.

<img src="assets/divider.svg" width="100%" alt=""/>

## Quick start

You need Node.js 20.12 or newer and keys for the providers you want to use. JOEBOT runs on Termux on Android and on desktop Linux; older Node versions get a clear message instead of a crash.

**On a laptop (Linux Mint, Ubuntu and similar).** The `nodejs` package from apt is too old, so install Node with nvm:

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
# open a new terminal, then:
nvm install 22
```

**On Termux.**

```bash
pkg install nodejs-lts git
```

**Then, on either:**

```bash
git clone https://github.com/JoeBuildsThings/joebot.git ~/joebot
cd ~/joebot
npm ci
npm test
npm link
```

Create a `.env` file in the project folder:

```bash
XAI_API_KEY=
GROQ_API_KEY=
OPENROUTER_API_KEY=
GEMINI_API_KEY=
PUTER_AUTH_TOKEN=
TAVILY_API_KEY=
COMPOSIO_API_KEY=
COMPOSIO_USER_ID=
```

* `XAI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY` and `PUTER_AUTH_TOKEN` are the model providers. Fill in the ones you have. Get an xAI key at console.x.ai.
* Run `npm run providers` to check which providers answer with your keys.
* `XAI_MODEL` is optional. It defaults to `grok-build-0.1`; set it to use another Grok model.
* `PUTER_MODEL` is optional. It defaults to `x-ai/grok-build-0.1`.
* `OPENROUTER_MODEL` is optional. It must be a free model id ending in `:free`; JOEBOT refuses paid ones.
* `TAVILY_API_KEY` powers web search.
* `COMPOSIO_API_KEY` and `COMPOSIO_USER_ID` enable connected app actions.
* Never commit `.env`. To move it between devices, copy it directly, for example with `scp`, and run `chmod 600 .env`.

Start the terminal interface from a project folder, not your home folder:

```bash
cd ~/joebot
joebot
```

Optional: put your own standing instructions in `~/.joebot/JOEBOT.md` (all folders) or `JOEBOT.md` in a project folder.

Or start the local web app and open http://127.0.0.1:8765:

```bash
npm start
```

<img src="assets/divider.svg" width="100%" alt=""/>

## Project layout

```text
bin/            launcher for the joebot command
cli/            agent loop and the Ink terminal interface
server/ai/      router, personality, memory and provider adapters
server/tools/   file, shell, search, web search and Composio tools
server/         Express app and chat manager for the web interface
public/         web interface
```

<img src="assets/divider.svg" width="100%" alt=""/>

## Status and known limits

* Active development. `npm test` runs the automated suite.
* Tested on Termux on Android and desktop Linux, at phone and laptop widths.
* Terminal chats save automatically. `/chats` lists them and `/resume 1` reopens one.
* The web app is plain chat. It sends no tools to the model, so nothing it does can bypass the terminal's approval card.
* Fallback moves to the next provider when one fails, and reports every error if all of them fail. It does not judge weak replies.

## Roadmap

* Tools in the web app, behind the same approval gate as the terminal
* Summarize old context instead of trimming it
