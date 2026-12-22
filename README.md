# JOEBOT

[![Tests](https://github.com/JoeBuildsThings/joebot/actions/workflows/test.yml/badge.svg)](https://github.com/JoeBuildsThings/joebot/actions/workflows/test.yml)
![Node](https://img.shields.io/badge/node-%E2%89%A520.12-339933)
![Platforms](https://img.shields.io/badge/runs%20on-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-4D9DFF)
[![License: ISC](https://img.shields.io/badge/license-ISC-blue)](LICENSE)

A personal AI assistant for the terminal. JOEBOT talks like a person, reads and searches your code, runs shell commands when you approve them, and searches the web. Plug in any OpenAI compatible service, key and model, or start free on OpenRouter. The same code runs on Windows, macOS, Linux and Android.

<p align="center">
  <img src="assets/screenshot.png" alt="JOEBOT in a laptop terminal: it finds a bug, fixes it and runs the tests" width="72%">
  &nbsp;
  <img src="assets/screenshot-phone.png" alt="The same session on a 46 column phone screen" width="25%">
</p>
<p align="center"><sub>A sample session at laptop width (100 columns) and phone width (46 columns).</sub></p>

## Contents

* [Features](#features)
* [Requirements](#requirements)
* [Installation](#installation)
* [Configuration](#configuration)
* [Usage](#usage)
* [How it works](#how-it-works)
* [Security](#security)
* [Free tier limits](#free-tier-limits)
* [Troubleshooting](#troubleshooting)
* [Development](#development)
* [License](#license)

## Features

* **Conversation first.** It answers everyday questions in plain sentences, and switches to tools only when you are working on code, files or commands.
* **Tool calling agent.** The model chooses tools, JOEBOT runs them and feeds the results back, for up to 8 steps per message.
* **Approval before change.** Reading and searching run on their own. Writing a file or running a command waits for a keypress on an approval card.
* **Bring your own model.** Use OpenRouter, OpenAI, Gemini, Groq, Anthropic, a local Ollama server, or any other service that speaks the OpenAI chat format.
* **Free by default.** On OpenRouter, JOEBOT uses free models and refuses paid ones unless you allow them.
* **Automatic failover.** List up to three models, and JOEBOT moves to the next one when a model is busy or down.
* **One codebase, any screen.** The layout adapts from a 40 column phone to a wide laptop terminal, falls back to ASCII on limited terminals, and respects `NO_COLOR`.
* **Memory and saved chats.** It remembers what you ask it to, and every chat can be reopened with `/resume`.

## Requirements

* **Node.js 20.12 or newer** (22 recommended)
* **Git**
* **An API key** for the service you choose. A free OpenRouter key works, and a local Ollama server needs none.

It runs in any terminal on Windows, macOS, Linux and Android. 4 GB of RAM is enough. Tavily (web search) is optional.

## Installation

**1. Install Node.js and Git**

| System | How |
|---|---|
| Windows | `winget install OpenJS.NodeJS.LTS Git.Git`, or the installers from [nodejs.org](https://nodejs.org) and [git-scm.com](https://git-scm.com) |
| macOS | `brew install node git`, or the installer from [nodejs.org](https://nodejs.org) |
| Linux | [nvm](https://github.com/nvm-sh/nvm), then `nvm install 22`. Packages such as `apt install nodejs` are often too old |
| Android | In [Termux](https://termux.dev) from F-Droid or GitHub: `pkg install nodejs-lts git` |

**2. Clone, install, set up**

The same commands on every system:

```bash
git clone https://github.com/JoeBuildsThings/joebot.git
cd joebot
npm ci
npm run setup
npm link
```

`npm ci` installs everything JOEBOT needs. `npm run setup` asks which service to use, takes your key without showing it, lists the models, and tests the one you pick. `npm link` makes the `joebot` command available everywhere.

**3. Start it**

Go to a project folder and type `joebot`. If something is off, `/doctor` says what.

## Configuration

`npm run setup` writes your settings to `.env` in the JOEBOT folder. Run it again to switch service, key or model. You can also copy [`.env.example`](.env.example) to `.env` and edit it by hand. Never commit `.env`.

### Any service, key and model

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

Pick a model that supports tool calling, or JOEBOT can chat but cannot read files or run commands. Your provider bills you for paid models.

### All settings

| Variable | Purpose |
|---|---|
| `JOEBOT_BASE_URL` | The service address. Leave it out for OpenRouter. |
| `JOEBOT_API_KEY` | The key for that service. `OPENROUTER_API_KEY` still works for OpenRouter. |
| `JOEBOT_MODEL` | The first model to use. Optional on OpenRouter, which has free defaults. |
| `JOEBOT_FALLBACKS` | Up to two more models, comma separated, tried when the first is busy. |
| `JOEBOT_ALLOW_PAID` | OpenRouter only. Set to `1` to allow models that cost credit. |
| `TAVILY_API_KEY` | Turns on web search. |
| `JOEBOT_TIMEOUT_MS` | How long to wait for a reply. Default 90000. |
| `JOEBOT_COMMAND_TIMEOUT_MS` | How long a shell command may run. Default 30000. |
| `JOEBOT_INPUT_TOKENS` | Largest prompt sent per request. Default 60000. Lower it for a small local model. |
| `JOEBOT_ASCII` | Set to `1` to force plain ASCII drawing. |

The free OpenRouter defaults are `nvidia/nemotron-3-ultra-550b-a55b:free`, then `z-ai/glm-5.3:free`, then `google/gemma-4-31b-it:free`. Free models come and go; run `npm run models` to see which of yours answer.

**Standing instructions.** Put instructions you want JOEBOT to always follow in `~/.joebot/JOEBOT.md` (every folder) or `JOEBOT.md` in a project folder.

## Usage

Start JOEBOT from the project you want it to work on:

```bash
cd ~/projects/my-app
joebot
```

File and shell tools are limited to that folder. Starting in your home folder turns them off, so your private files stay out of reach.

### Commands

| Command | What it does |
|---|---|
| `/help` | Show commands and keys |
| `/model` | List the models; `/model 2` puts one first, `/model auto` restores the order |
| `/usage` | Show free requests left today, on OpenRouter |
| `/status` | Show the model and context size |
| `/chats`, `/resume 1` | List recent chats and reopen one |
| `/new`, `/clear` | Start a new chat; `/clear` also clears the screen |
| `/tools`, `/permissions` | List tools, and what is approved this session |
| `/revoke` | Clear this session's approvals |
| `/memory`, `/skills` | List saved memories and installed skills |
| `/doctor` | Check Node, keys, folder and terminal |
| `/exit` | Quit |

### Keys

Every key is on a normal keyboard and on a phone terminal's extra keys row.

| Key | Action |
|---|---|
| `Enter` | Send |
| `Esc` | Stop the reply, or clear the line |
| `Ctrl+C` | Cancel; press twice to quit |
| `Up`, `Down` | Browse history or the command menu |
| `Tab` | Complete a command |
| `y`, `a`, `n`, `d` | On an approval card: yes once, yes for the session (commands only), no, show details |

### Web app

A simple chat page is also included:

```bash
npm start
```

Then open http://127.0.0.1:8765.

<p align="center"><img src="assets/web.png" alt="The JOEBOT web page with a chat about a loop bug" width="72%"></p>

It is chat only: it sends no tools to the model, so nothing it does can bypass the terminal's approval card.

## How it works

```text
 you ──> agent loop ──> router ──> your service ──> model 1, else 2, else 3
            │   ^
            v   │
          tools ── reads run on their own
                ── writes and commands wait for your approval
```

1. Your message goes to the agent loop (`cli/agent.js`) with the tool definitions.
2. The router (`server/ai/router.js`) builds the prompt, fits the history to the token budget, and sends one request with the model list.
3. The first available model answers, streaming the reply back.
4. If the model asks for a tool, JOEBOT runs it (after approval when needed) and sends the result back. This repeats until there is a final answer, or 8 steps.

| Path | Contents |
|---|---|
| `bin/` | The `joebot` launcher |
| `cli/` | Agent loop, approvals, saved chats, and the Ink terminal interface |
| `server/ai/` | Router, model client, personality, memory, skills |
| `server/tools/` | File, search, shell and web search tools |
| `server/config/` | The service address, key and model list |
| `server/index.js`, `public/` | The local web app |

## Security

JOEBOT can run commands on your machine, so the defaults are strict.

* **Approval card.** Typing "yes" in the chat does not approve anything; only a keypress on the card does. The card always shows the full command or file. "Yes for this session" covers only that exact command, and is never offered for chained commands. Every file write asks.
* **File sandbox.** Access is limited to the folder JOEBOT starts in, plus shared storage on Android. Paths are resolved through symlinks before they are checked, broken symlinks are refused, and `.env` files, `.git`, `.ssh`, `node_modules` and `.git-credentials` are always blocked.
* **Shell guard.** Commands run without any environment variable that looks like a key, token, password or connection string. Destructive commands and paths outside the project are refused. A command stops after 30 seconds, with everything it started, unless you raise `JOEBOT_COMMAND_TIMEOUT_MS`.
* **Keys.** Plain `http://` is refused except for a server on your own machine or network, and an OpenRouter key is never sent to another service.
* **Local web app.** It listens on 127.0.0.1 only and rejects requests whose Host header is not this machine, which blocks DNS rebinding.
* **Known limit.** Text from web results or files can try to instruct the model (prompt injection). The approval card is the safeguard: read every command before you approve it.

## Free tier limits

Other services set their own limits. OpenRouter limits free models to **20 requests a minute** and **50 requests a day**, or 1000 a day once you have bought at least 10 dollars of credit ([source](https://openrouter.ai/docs/api/reference/limits)). The daily count resets at 00:00 UTC.

Every step of a task is one request, so a question that needs three tool calls uses four. Type `/usage` to see what is left today.

## Troubleshooting

| Message or symptom | Fix |
|---|---|
| `JOEBOT needs Node 20.12 or newer` | See [Installation](#installation). |
| `No API key is set` or `No model is set` | Run `npm run setup` in the JOEBOT folder. |
| `rejected the API key` | The key is wrong, revoked, or for a different service. Run `npm run setup` again. |
| `could not find that model or address` | Check `JOEBOT_MODEL` and `JOEBOT_BASE_URL`. Most addresses end in `/v1`. |
| `OpenRouter rate limit reached` | You hit the free limit. Wait for the reset time shown, or check `/usage`. |
| `The model is busy at its provider` | That model's shared free pool is full for everyone. Wait a minute, or move another model first with `/model`. |
| `is not a free model` | On OpenRouter, use an id that ends in `:free`, or set `JOEBOT_ALLOW_PAID=1`. |
| A model keeps failing | Free models are retired often. Run `npm run models` to see which ones answer, then pick another with `npm run setup`. |
| `Could not connect to` | No internet connection, a VPN or proxy in the way, or a local server that is not running. |
| `File tools are off` | You started JOEBOT in your home folder. `cd` into a project first. |
| Boxes or symbols look broken | Use a UTF 8 terminal font, or set `JOEBOT_ASCII=1`. |
| `JOEBOT could not start` | Run `npm ci` in the JOEBOT folder. |

## Development

```bash
npm test          # the test suite
npm run dev       # web app with reload on save
npm run models    # check that each configured free model still answers
```

The tests run on every push on Linux, macOS and Windows with Node 20, 22 and 24. They cover the router, streaming, the sandbox, approvals, the shell guard and the layout, and they need no API key or network.

Rules for contributions are in [AGENTS.md](AGENTS.md). The short version: no dashes or emoji in code, comments or output; every model call goes through `server/ai/router.js`; never commit `.env` or anything in `data/`.

## License

[ISC](LICENSE) © 2026 Adebiyi Joseph Ayomide
