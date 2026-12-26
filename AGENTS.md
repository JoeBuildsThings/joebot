# AGENTS.md

## Project

joebot: a personal terminal AI assistant, with a web page for the same agent. Node.js CLI and server, tool calling agent. It works with any service that speaks the OpenAI chat format. The address and key come from server/config/endpoint.js and the model list from server/config/models.js. With no JOEBOT_BASE_URL it uses OpenRouter with free models. OpenRouter fails over between models itself; for other services server/ai/router.js does it.

## Environment constraints

* Runs on Windows, macOS, Linux and Android (Termux), down to 4 GB RAM and 2 cores. All must work from the same code and the same npm ci. CI covers the first three.
* Prefer short commands that are easy to paste and rerun. File edits use cat with EOF heredocs.
* Assume no nano or vim workflow and no mouse.

## Code style

- No dashes in code, comments, or output text.
- No emoji anywhere in code, output, or UI.
- Prefer plain, direct error messages over clever ones.

## Architecture rules

- server/ai/router.js is the single entry point for model calls. Never call a provider file directly from elsewhere.
- server/ai/providers/chat.js must return {reply, toolCalls, raw, model, thinking, cutOff} or throw an Error whose message is ready to show the user.
- Tool schemas are defined once in server/tools/index.js in OpenAI function calling format, which every supported service accepts as is.
- Filesystem access is sandboxed. Do not widen file or shell access without an explicit instruction, and log the change in this file when it happens.
- There are two screens and one agent. cli/tui/App.jsx draws the terminal and cli/desk.js feeds the web page. What a step or a card says goes in cli/describe.js, and what a chat keeps in cli/transcript.js, so that both say and save the same.
- Only cli/sessions.js reads or writes saved chats. bin/joebot.js uses it before it enters a chat's folder, so it must not import server/platform.js, which fixes the project folder when it loads.
- Every tool is described to the model in every message. Before adding one, check whether an existing tool can do it, and keep its description short.

## Known constraints in progress

* OpenRouter free tier limits: 20 requests a minute, and 50 a day (1000 a day after 10 dollars of lifetime credit purchases). Every agent step is one request, so keep tool loops short.
* The built in OpenRouter defaults must stay free (ids ending in :free). Paid ids there need JOEBOT_ALLOW_PAID=1, because OpenRouter bills the model that answers.
* Never send a key to a service it was not made for, and never over plain http except to a local server.

## Before committing

- Never commit .env, data/, or node_modules.
- Confirm git status is clean of secrets before every commit, not just the first one.

## Change log

- 2026-12-26: A chat's number is shown when JOEBOT ends (howToResume in cli/sessions.js), not when a chat is opened, at the owner's request. Lists, /status and messages that name another chat still show numbers.
- 2026-12-26: joebot --web runs the real agent on a page, at the owner's request. Before, the page could only chat. Whoever reaches the page can run commands, so it listens on 127.0.0.1, checks Host and Origin, and wants the key from the link the terminal prints. Every route under /api needs that key; add none that does not.
- 2026-12-26: MCP servers, at the owner's request. They run with the user's permissions, outside the sandbox. A server a project names never starts before the user has seen exactly what it runs (fingerprint in server/mcp/config.js), and each call asks. What a server says about itself is not trusted. The protocol comes from @modelcontextprotocol/client, loaded only when there is a server.
- 2026-12-26: A command that outlasts JOEBOT_COMMAND_TIMEOUT_MS moves to the background instead of being ended, and check_command follows it. All of them end with JOEBOT.
- 2026-12-26: New tools read_page, explore, ask_user, update_tasks and check_command. read_page opens an address without asking only when the user typed it or a search returned it, letter for letter, because an address can carry data out. Keep the checks on private addresses at connect time.
- 2026-12-26: A yes counts only after a pause of half a second (QUIET_MS in cli/approvals.js), in the terminal and on the page. A word being typed when a card opened used to approve it. A no counts at once.
- 2026-12-26: Chats have numbers. joebot --session 10012 opens one in its own folder, --continue the last one here. Numbers are claimed by creating the file, so two JOEBOTs never share one, and none is used twice.
- 2026-12-25: remember asks first, every time, and the card shows the exact words. A memory goes out with every later message, so nothing may save one without the user seeing it. It does not ask when nothing would be saved (wouldSave).
- 2026-12-25: Every git command goes through git() in server/tools/git.js, which never starts a program from the folder's own settings. Use it for any new git command, with DIFF_OPTIONS and hasOwnFilters when files are compared. test/git.test.js holds the tricks it must resist.
- 2026-12-25: A long task stays inside JOEBOT_INPUT_TOKENS. fitMessages in server/ai/context.js leaves out its oldest steps for one request, each whole: the call, its reasoning and its results. Saved history keeps them, so trimHistory must never drop a step.
- 2026-12-25: JOEBOT_TIMEOUT_MS counts silence, not the whole reply, and a silent model gives way to the next one. Every request is a stream, so the router can tell slow from dead. chat.js must call onPiece for every piece that arrives.
- 2026-12-23: Reasoning is kept. chat.js returns it as thinking, the agent stores it on the message, and chat.js sends it back only to the service it came from. Never drop it from a message that has tool calls.
- 2026-12-23: The router waits and retries when every model is busy (JOEBOT_RETRIES). The step limit is 20 (JOEBOT_MAX_STEPS), and three identical calls in a row stop the task.
- 2026-12-23: search_code takes patterns and file filters, find_files is new, and both skip what git ignores. Matching runs in server/tools/searchworker.js. Keep it off the main thread.
- 2026-12-23: Every rule about secret files is in server/tools/secrets.js. It now covers private keys, .npmrc and credential files, and lets .env.example through. Use mayHoldSecrets, never a second list.
- 2026-12-23: A web search uses the user's exact words only when their message asks for a search. This replaces the older rule that always used them.
- 2026-12-23: The prompt holds several lines. Its logic is in cli/tui/editor.js, which draws nothing, so it can be tested alone.
- 2026-12-23: Memory is two lists, about the user and per project, in ~/.joebot, not in this folder. All of it goes through server/ai/memory.js. Never put one project's facts in another project's prompt.
- 2026-12-23: No person's name in code or prompts. Say the user. What to call them comes from memory, and npm run setup asks for it.
- 2026-12-23: README rewritten in plain prose with a recorded session, assets/demo.gif. Keep it that way: say what it does and where it stops, no centred banner, no lists of bold slogans.
- 2026-12-22: File changes are planned first (planWrite, planEdit), shown as a diff, then written by applyChange, which also saves an undo copy in data/undo. Every new tool that changes files must follow this path.
- 2026-12-22: Tools marked readOnly are the only ones offered in plan mode, /review and joebot -p. Mark a tool readOnly only if it changes nothing at all.
- 2026-12-22: scripts/install.mjs installs or updates packages before start, dev, test, setup and the joebot command. It may import only Node itself.
- 2026-12-22: AGENTS.md of the project is read as custom instructions, beside JOEBOT.md.
- 2026-12-22: Web page redesigned. Its logo is one file, public/logo.svg, also used by the README and the browser tab; replace that file to change it everywhere. Its fonts are bundled in public/fonts.
- 2026-12-22: Reference material moved from the README to docs/. Keep the README short and put new settings, commands and fixes in docs/.
- 2026-12-22: macOS tests moved to their own workflow, run on pull requests only, because GitHub often has no Mac runner free and reported that as a failure on main.
- 2026-12-22: New terminal look with a block letter wordmark. The pixels live in cli/tui/glyphs.js.
- 2026-12-22: Every file write asks, shell results and timeouts report the truth, more credentials are hidden from commands, and read_file reports only the lines the model receives.
- 2026-12-22: Any OpenAI compatible service, key and model can be used, at the owner's request. npm run setup writes the settings.
- 2026-12-19: xAI Grok, Groq, Gemini and Puter providers removed at the owner's request. OpenRouter is the only provider. npm run providers became npm run models.
- 2026-12-19: Composio app actions removed at the owner's request. Tavily web search is the only outside service besides OpenRouter.
