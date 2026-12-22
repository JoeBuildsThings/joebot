<div align="center">

<img src="public/logo.svg" alt="" width="120" height="120">

# Joebot

**An AI agent for your terminal that asks before it changes anything.**

[![Tests](https://github.com/JoeBuildsThings/joebot/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/JoeBuildsThings/joebot/actions/workflows/test.yml)
[![Node 20.12+](https://img.shields.io/badge/node-20.12%2B-4d9dff)](https://nodejs.org)
[![License: ISC](https://img.shields.io/badge/license-ISC-4d9dff)](LICENSE)

<img src="assets/screenshot.png" alt="Joebot in a terminal: it searches the code, finds a coupon bug, fixes the file and runs the tests" width="760">

</div>

Joebot reads your code, edits files, runs commands and searches the web, using whichever AI model you choose. It starts free on OpenRouter, and works with OpenAI, Gemini, Groq, Anthropic, Ollama or any other service that speaks the OpenAI chat format.

## Quick start

You need [Node.js](https://nodejs.org) 20.12 or newer and [Git](https://git-scm.com).

```bash
git clone https://github.com/JoeBuildsThings/joebot.git
cd joebot
npm run setup
```

That one setup step installs everything, asks which service to use, takes your key without showing it, tests the model you pick, and adds the `joebot` command. Then open any project and start:

```bash
cd ~/projects/my-app
joebot
```

The same steps work on Windows, macOS, Linux and Android (in Termux). To update, run `git pull` in the Joebot folder; anything new installs itself the next time you start it.

## Features

* **Works on real code.** It searches, reads, edits and runs, for up to 8 steps per message.
* **Asks first.** Every file write waits for your approval, and so does every command until you allow that exact one for the session. The card shows the exact lines that change.
* **Plans first, if you like.** `/plan` looks and proposes without touching anything, and `/go` carries the plan out.
* **Takes it back.** `/undo` restores every file changed for your last message, even after a restart.
* **Any model.** Bring your own service, key and model, or run a local one with no key at all.
* **Keeps going.** List up to three models, and it moves to the next when one is busy or down.
* **Remembers.** Saved chats can be reopened, and it keeps the facts you ask it to.
* **Fits any terminal.** The layout adapts from 40 columns to full width, and respects `NO_COLOR`.

## Choose a model

`npm run setup` handles this for you. To set it by hand, put three lines in `.env`:

```bash
JOEBOT_BASE_URL=https://api.openai.com/v1
JOEBOT_API_KEY=your key
JOEBOT_MODEL=the model id
```

Leave out `JOEBOT_BASE_URL` to use OpenRouter, where Joebot uses only free models unless you allow paid ones. Addresses for other services, and every setting, are in the [configuration guide](docs/configuration.md).

## Everyday commands

| Command | What it does |
|---|---|
| `/plan add a dark mode` | Propose a plan and change nothing |
| `/go` | Carry the plan out |
| `/undo` | Put back the files changed last |
| `/review` | Look for bugs in your uncommitted changes |
| `/model` | Show your models or put another one first |
| `/chats`, `/resume 1` | List recent chats and reopen one |
| `/permissions` | See what you have approved this session |
| `/memory` | See what Joebot remembers |
| `/doctor` | Check your setup |
| `/help` | Everything else |

The full list, with keyboard shortcuts, is in [commands and keys](docs/commands.md).

For scripts, ask one question and get plain text back:

```bash
git diff | joebot -p "Write a commit message for this"
```

In this mode Joebot can read your project but cannot change it.

Joebot also follows the project's `AGENTS.md`, the instruction file shared by many coding agents.

## Web page

Prefer a browser? Run `npm start` in the Joebot folder and open http://127.0.0.1:8765.

<div align="center">
<img src="assets/web.png" alt="The Joebot web page, showing a chat about a loop bug" width="760">
</div>

The page runs only on your machine and only chats. It cannot read files or run commands.

## Safety

An agent that runs commands needs firm limits, so Joebot starts strict:

* Its file tools reach only the folder you start it in, plus shared storage on Android. They never open secrets such as `.env` and `.ssh`.
* Commands run without your keys and tokens in their environment, and known destructive ones are refused.
* Approval takes a keypress on the card. Nothing the model writes can approve itself.

Text from a web page or file can still try to mislead a model, so read each command before you approve it. The details are in the [security model](docs/architecture.md#security-model).

## Documentation

* [Configuration](docs/configuration.md): services, keys, every setting and free limits
* [Commands and keys](docs/commands.md)
* [How it works](docs/architecture.md): the agent loop, code layout and security model
* [Troubleshooting](docs/troubleshooting.md)

## Development

```bash
npm test
```

The tests need no API key or network. GitHub runs them on Linux and Windows with Node 20, 22 and 24, and on macOS for pull requests. Read [AGENTS.md](AGENTS.md) before you send a change.

## License

[ISC](LICENSE), by [Adebiyi Joseph Ayomide](https://github.com/JoeBuildsThings)
