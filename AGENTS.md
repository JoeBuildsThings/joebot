# AGENTS.md

## Project

joebot: a personal terminal AI assistant. Node.js CLI and server, tool calling agent. OpenRouter is the only model provider, free models only (ids ending in :free). The model list lives in server/config/models.js and is sent as OpenRouter's models array, so OpenRouter itself fails over between them.

## Environment constraints

* Runs in Termux on Android and on a Linux laptop (zsh, 4 GB RAM, 2 cores). Both must work from the same code and the same npm ci.
* Prefer short commands that are easy to paste and rerun. File edits use cat with EOF heredocs.
* Assume no nano or vim workflow and no mouse.

## Code style

- No dashes in code, comments, or output text.
- No emoji anywhere in code, output, or UI.
- Prefer plain, direct error messages over clever ones.

## Architecture rules

- server/ai/router.js is the single entry point for model calls. Never call a provider file directly from elsewhere.
- server/ai/providers/openrouter.js must return {reply, toolCalls, raw, model} or throw an Error whose message is ready to show the user.
- Tool schemas are defined once in server/tools/index.js in OpenAI function calling format, which OpenRouter accepts as is.
- Composio tools only fire when the user explicitly requests them, this is enforced through the use_composio tool description, not a separate gate. Do not make Composio automatic without an explicit decision to change this.
- Filesystem access is sandboxed. Do not widen file or shell access without an explicit instruction, and log the change in this file when it happens.

## Known constraints in progress

* Free tier limits: 20 requests a minute, and 50 a day (1000 a day after 10 dollars of lifetime credit purchases). Every agent step is one request, so keep tool loops short.
* Never add a model id without :free, and never mix a paid model into the fallback list: OpenRouter bills the model that answers.

## Before committing

- Never commit .env, data/conversations.json, data/profile.json, or node_modules.
- Confirm git status is clean of secrets before every commit, not just the first one.

## Change log

- 2026-12-19: xAI Grok, Groq, Gemini and Puter providers removed at the owner's request. OpenRouter is the only provider. npm run providers became npm run models.
