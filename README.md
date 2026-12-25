<img src="public/logo.svg" alt="" width="72">

# Joebot

[![tests](https://github.com/JoeBuildsThings/joebot/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/JoeBuildsThings/joebot/actions/workflows/test.yml)

Joebot is a coding agent for the terminal. You describe the problem, it reads the code, shows you the edit it wants to make, and waits for you to press `y`.

It runs on free models by default, or on any key you already have.

I built it because I wanted something that works like Claude Code and Codex, but on whatever API I have. I guess I just needed a terminal guy.

![A Joebot session: it finds a coupon bug, shows the edit as a diff, waits for y, then runs the tests](assets/demo.gif)

<sub>The real terminal app, recorded with scripted model replies.</sub>

## Install

You need Node 20.12 or newer.

```bash
git clone https://github.com/JoeBuildsThings/joebot.git
cd joebot
npm run setup
```

Setup downloads the packages, asks which model service you want and what to call you, checks your key with one test message, and puts `joebot` on your PATH. It works on Linux, macOS, Windows and Termux.

If you have no key, make one at [openrouter.ai/keys](https://openrouter.ai/keys). It costs nothing and gives you 50 requests a day. A small fix uses about four: one to search, one to edit, one to run the tests, one to tell you what happened.

To update, `git pull` in the same folder. New packages install themselves the next time you start it.

## Use

Start it inside the project you want to work on, then type what you want:

```
$ cd ~/projects/shop
$ joebot

> why does the total go negative when the cart is empty?
> /plan move the prices into the database
> /go
> /undo
```

`/plan` makes it read and propose without touching anything. `/go` does what it proposed. `/undo` puts back the files from your last message, even if you closed the terminal in between. `/review` reads your uncommitted changes and looks for bugs. The rest are in [commands](docs/commands.md).

It also answers a single question and exits, for use in scripts:

```bash
git diff | joebot -p "write a commit message for this"
```

And `npm start` opens a plain chat page at http://127.0.0.1:8765, for when you want to talk and not code.

## What it asks before doing

Reading and searching happen without asking. Writing a file, running a command or saving a memory stops and shows you exactly what will happen first. You can approve one command for the whole session, but file edits and memories ask every time.

It stays inside the folder you started it in. It will not open `.env`, `.ssh`, private keys or credential files, it hides your keys from the commands it runs, and if you start it in your home folder it turns the file tools off.

None of that makes a model trustworthy. A web page or a file can still talk it into suggesting something stupid, so read the command before you press `y`. [How the guard works](docs/architecture.md#security-model).

## What it remembers

Tell it something once and it can keep it:

```
> remember that prices here are stored in kobo
> remember that I like short answers
```

The first is about this project, so only this project sees it. The second is about you, so it follows you everywhere. Every subfolder and worktree of a git repository shares one memory.

Both are plain text files in `~/.joebot` on your own machine. Nothing is synced, but what applies is sent to your model service with each message, like the rest of the chat. `/memory` shows it, and `/memory forget 2` drops one. [More on memory](docs/configuration.md#memory).

## Other models

Run `joebot --setup` again, or put this in `.env`:

```bash
JOEBOT_BASE_URL=http://localhost:11434/v1
JOEBOT_MODEL=qwen3:8b
```

That one is Ollama on your own machine. OpenAI, Gemini, Groq, Anthropic and anything else with an OpenAI style address work the same way, with a `JOEBOT_API_KEY` line added. Addresses and the other settings are in [configuration](docs/configuration.md).

The model has to support tool calling. Without it Joebot can talk but cannot read your files.

## Known limits

* It stops after 20 steps and asks whether to carry on. Each step is one request, so a big job can use much of a free day. Set `JOEBOT_MAX_STEPS` to change that.
* Commands are cut off after 30 seconds. Raise `JOEBOT_COMMAND_TIMEOUT_MS` if your tests are slow.
* `/undo` covers files it edited, not what a command did. Use git for that.
* Free models are often busy, and it moves to the next one when that happens. They also make mistakes, so check the diff.
* No MCP servers and no images yet.

## Changing it

`npm test` runs everything without a key or a network. Read [AGENTS.md](AGENTS.md) first, it is short. [How it works](docs/architecture.md) explains the code, and [troubleshooting](docs/troubleshooting.md) covers the errors people hit.

ISC licence. Made by [Adebiyi Joseph Ayomide](https://github.com/JoeBuildsThings).
