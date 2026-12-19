# JOEBOT

[![Tests](https://github.com/JoeBuildsThings/joebot/actions/workflows/test.yml/badge.svg)](https://github.com/JoeBuildsThings/joebot/actions/workflows/test.yml)
![Node](https://img.shields.io/badge/node-%E2%89%A520.12-339933)
![Platforms](https://img.shields.io/badge/runs%20on-Android%20(Termux)%20%7C%20Linux%20%7C%20macOS%20%7C%20Windows-4D9DFF)
[![License: ISC](https://img.shields.io/badge/license-ISC-blue)](LICENSE)

A personal AI assistant for the terminal. JOEBOT talks like a person, reads and searches your code, runs shell commands when you approve them, and searches the web. It runs on free OpenRouter models, and the same code runs on an Android phone in Termux and on a laptop.

<p align="center">
  <img src="assets/screenshot.png" alt="JOEBOT in a laptop terminal: it lists the test folder with a tool and answers" width="72%">
  &nbsp;
  <img src="assets/screenshot-phone.png" alt="JOEBOT on a 46 column phone screen: it searches the code and answers" width="25%">
</p>
<p align="center"><sub>Real sessions, captured at laptop width (84 columns) and phone width (46 columns).</sub></p>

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
* **Approval before change.** Reading and searching run on their own. Writing a file, running a command or acting in a connected app waits for a keypress on an approval card.
* **Free by design.** Only OpenRouter models whose ids end in `:free` are allowed. JOEBOT refuses paid ids before it sends anything.
* **Automatic failover.** Up to three free models are sent with every request, and OpenRouter switches to the next one when a model is busy or down.
* **One codebase, any screen.** The layout adapts from a 40 column phone to a wide laptop terminal, falls back to ASCII on limited terminals, and respects `NO_COLOR`.
* **Memory and saved chats.** It remembers what you ask it to, and every chat can be reopened with `/resume`.

## Requirements

| | Minimum |
|---|---|
| Node.js | 20.12 or newer (22 recommended) |
| OpenRouter | A free account and API key |
| Phone | Android with [Termux](https://termux.dev) from F-Droid or GitHub |
| Laptop | Linux, macOS or Windows; 4 GB of RAM is enough |

Tavily (web search) and Composio (app actions) are optional.

## Installation

**1. Install Node.js**

On a laptop, use nvm. Distribution packages such as `apt install nodejs` are often too old.

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
# open a new terminal, then
nvm install 22
```

On Termux:

```bash
pkg install nodejs-lts git
```

**2. Install JOEBOT**

The same steps work on both:

```bash
git clone https://github.com/JoeBuildsThings/joebot.git ~/joebot
cd ~/joebot
npm ci
npm link
```

`npm link` makes the `joebot` command available everywhere.

**3. Add your key**

```bash
cp .env.example .env
chmod 600 .env
```

Open `.env` and set `OPENROUTER_API_KEY`. To move your keys to another device, copy `.env` directly (for example with `scp`); never commit it.

**4. Check the setup**

```bash
joebot
```

Then type `/doctor`. It reports the Node version, which keys are set (never their values), whether file tools are on, and what your terminal supports.

## Configuration

All settings live in `.env` in the JOEBOT folder. See [`.env.example`](.env.example).

| Variable | Required | Purpose |
|---|---|---|
| `OPENROUTER_API_KEY` | Yes | Your OpenRouter key. |
| `OPENROUTER_MODEL` | No | Replaces the first model. Must end in `:free`. |
| `OPENROUTER_FALLBACKS` | No | Comma separated fallback models, up to two. Set it empty for none. |
| `TAVILY_API_KEY` | No | Turns on web search. |
| `COMPOSIO_API_KEY`, `COMPOSIO_USER_ID` | No | Turn on actions in connected apps such as Gmail or GitHub. |
| `JOEBOT_TIMEOUT_MS` | No | How long to wait for a reply. Default 90000. |
| `JOEBOT_INPUT_TOKENS` | No | Largest prompt sent per request. Default 60000. |
| `JOEBOT_ASCII` | No | Set to `1` to force plain ASCII drawing. |

The default models are `nvidia/nemotron-3-ultra-550b-a55b:free`, then `z-ai/glm-5.3:free`, then `google/gemma-4-31b-it:free`. Free models come and go on OpenRouter; check the current list at [openrouter.ai/models](https://openrouter.ai/models?max_price=0) and update `.env` if one disappears.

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
| `/usage` | Show free requests left today |
| `/status` | Show the model and context size |
| `/chats`, `/resume 1` | List recent chats and reopen one |
| `/new`, `/clear` | Start a new chat; `/clear` also clears the screen |
| `/tools`, `/permissions` | List tools, and what is approved this session |
| `/revoke` | Clear this session's approvals |
| `/memory`, `/skills` | List saved memories and installed skills |
| `/doctor` | Check Node, keys, folder and terminal |
| `/exit` | Quit |

### Keys

Every key is on a normal keyboard and on the Termux extra keys row.

| Key | Action |
|---|---|
| `Enter` | Send |
| `Esc` | Stop the reply, or clear the line |
| `Ctrl+C` | Cancel; press twice to quit |
| `Up`, `Down` | Browse history or the command menu |
| `Tab` | Complete a command |
| `y`, `a`, `n`, `d` | On an approval card: yes once, yes for the session, no, show details |

### Web app

A simple chat page is also included:

```bash
npm start
```

Then open http://127.0.0.1:8765. It is chat only: it sends no tools to the model, so nothing it does can bypass the terminal's approval card.

## How it works

```text
 you ──> agent loop ──> router ──> OpenRouter ──> model 1, else 2, else 3
            │   ^
            v   │
          tools ── reads run on their own
                ── writes, commands and app actions wait for your approval
```

1. Your message goes to the agent loop (`cli/agent.js`) with the tool definitions.
2. The router (`server/ai/router.js`) builds the prompt, fits the history to the token budget, and sends one request with the model list.
3. OpenRouter answers from the first available free model, streaming the reply back.
4. If the model asks for a tool, JOEBOT runs it (after approval when needed) and sends the result back. This repeats until there is a final answer, or 8 steps.

| Path | Contents |
|---|---|
| `bin/` | The `joebot` launcher |
| `cli/` | Agent loop, approvals, saved chats, and the Ink terminal interface |
| `server/ai/` | Router, OpenRouter client, personality, memory, skills |
| `server/tools/` | File, search, shell, web search and Composio tools |
| `server/config/models.js` | The model list |
| `server/index.js`, `public/` | The local web app |

## Security

JOEBOT can run commands on your machine, so the defaults are strict.

* **Approval card.** Typing "yes" in the chat does not approve anything; only a keypress on the card does. The card always shows the full command or file. "Yes for this session" covers only that exact command or file and is never offered for chained commands.
* **File sandbox.** Access is limited to the folder JOEBOT starts in, plus phone storage on Termux. Paths are resolved through symlinks before they are checked, broken symlinks are refused, and `.env` files, `.git`, `.ssh`, `node_modules` and `.git-credentials` are always blocked.
* **Shell guard.** Commands run without any environment variable that looks like a key, token or password. Destructive commands and paths outside the project are refused, commands stop after 30 seconds, and output is capped.
* **Local web app.** It listens on 127.0.0.1 only and rejects requests whose Host header is not this machine, which blocks DNS rebinding.
* **Known limit.** Text from web results or files can try to instruct the model (prompt injection). The approval card is the safeguard: read every command before you approve it.

## Free tier limits

OpenRouter limits free models to **20 requests a minute** and **50 requests a day**, or 1000 a day once you have bought at least 10 dollars of credit ([source](https://openrouter.ai/docs/api/reference/limits)). The daily count resets at 00:00 UTC.

Every step of a task is one request, so a question that needs three tool calls uses four. Type `/usage` to see what is left today.

## Troubleshooting

| Message or symptom | Fix |
|---|---|
| `JOEBOT needs Node 20.12 or newer` | Install Node 22 with nvm (laptop) or `pkg install nodejs-lts` (Termux). |
| `OPENROUTER_API_KEY is not set` | Copy `.env.example` to `.env` and add your key. |
| `OpenRouter rejected the API key` | The key is wrong or revoked. Create a new one at openrouter.ai/keys. |
| `OpenRouter rate limit reached` | You hit the free limit. Wait for the reset time shown, or check `/usage`. |
| `The free model is busy at its provider` | That model's shared free pool is full for everyone. Wait a minute, or move another model first with `/model`. |
| `is not a free model` | A model id in `.env` does not end in `:free`. |
| A model keeps failing | Free models are retired often. Run `npm run models` to see which ones answer, then update `OPENROUTER_MODEL` or `OPENROUTER_FALLBACKS`. |
| `Could not connect to OpenRouter` | No internet connection, or a VPN or proxy is blocking it. |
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
