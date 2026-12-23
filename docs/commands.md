# Commands and keys

Type `/` inside Joebot to open the command menu.

## Commands

| Command | What it does |
|---|---|
| `/help` | Show commands and keys |
| `/plan` | Turn plan mode on or off; `/plan add a dark mode` plans that right away. It reads and searches, and changes nothing |
| `/go` | Turn plan mode off and carry out the plan |
| `/undo` | Put back every file changed for your last message; repeat to go further back. If you edited one since, it stops and tells you; `/undo force` goes ahead |
| `/review` | Look for bugs in your uncommitted git changes; `/review security` sets a focus |
| `/model` | List the models; `/model 2` puts one first, `/model auto` restores the order |
| `/usage` | Show free requests left today, on OpenRouter |
| `/status` | Show the model and context size |
| `/chats`, `/resume 1` | List recent chats and reopen one |
| `/new`, `/clear` | Start a new chat; `/clear` also clears the screen |
| `/tools`, `/permissions` | List tools, and what is approved this session |
| `/revoke` | Clear this session's approvals |
| `/memory` | Show what is remembered, about you and about this project; `/memory forget 2` removes one |
| `/skills` | List installed skills |
| `/doctor` | Check Node, keys, folder and terminal |
| `/exit` | Quit |

## Keys

Every key is on a normal keyboard and on a phone terminal's extra keys row.

| Key | Action |
|---|---|
| `Enter` | Send |
| `\` then `Enter` | Start a new line. `Alt+Enter` does too, where the terminal passes it on |
| `Esc` | Stop the reply, or clear the line |
| `Ctrl+C` | Cancel; press twice to quit |
| `Up`, `Down` | Move between lines, then browse history or the command menu |
| `Tab` | Complete a command |
| `y`, `a`, `n`, `d` | On an approval card: yes once, yes for the session (commands only), no, show details |

Pasted text keeps its lines and is never sent until you press `Enter`.

## From the command line

| Command | What it does |
|---|---|
| `joebot` | Start in the current project folder |
| `joebot -p "question"` | Answer once and exit. Piped text is added to the question. It can read files but change nothing |
| `joebot --setup` | Choose the model service, key and model |
| `joebot --version`, `joebot --help` | Show the version or this list |

## What undo covers

`/undo` covers files Joebot wrote or edited. It does not cover what a command did, so use git for that. The old versions are kept in the `data` folder inside the Joebot folder: up to 100 changes or 50 MB, whichever comes first.

## The web page

`npm start` in the Joebot folder opens a chat page at http://127.0.0.1:8765. It runs only on your machine and only chats: it cannot read files or run commands.

![The Joebot web page, showing a chat about a loop bug](../assets/web.png)
