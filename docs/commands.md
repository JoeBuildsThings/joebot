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
| `/chats` | List recent chats with their numbers |
| `/resume` | Choose a recent chat to reopen, or name one: `/resume 10012` |
| `/running` | List the commands in the background; `/running stop 1` ends one |
| `/mcp` | List [MCP servers](mcp.md); `/mcp start browser` and `/mcp stop browser` turn one on and off |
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
| `y`, `a`, `n`, `d` | On an approval card: yes once, yes for the session where that is offered, no, show details |
| `1` to `4` | On a question: choose that answer. Or type your own |

Pasted text keeps its lines and is never sent until you press `Enter`. When a card opens while you are typing, the keys still go to your message. Pause for half a second, then answer the card.

## From the command line

| Command | What it does |
|---|---|
| `joebot` | Start in the current project folder |
| `joebot --continue`, `-c` | Carry on with the last chat of this folder |
| `joebot --session 10012`, `-s 10012` | Open a chat by its number, in the folder it worked in |
| `joebot --sessions` | List every saved chat |
| `joebot --web`, `-w` | Use the web page instead of the terminal. Works with `--continue` and `--session` too |
| `joebot -p "question"` | Answer once and exit. Piped text is added to the question. It can read files but change nothing |
| `joebot --setup` | Choose the model service, key and model |
| `joebot --version`, `joebot --help` | Show the version or this list |

`joebot -c -p "and the tests?"` asks one more question in a saved chat and adds the answer to it.

## Chats and their numbers

A chat gets its number with the first message and keeps it for good. You see the number when you quit, in the line that opens the chat again, and not when you open one. `/status` shows it while you work, and `/chats` and `joebot --sessions` list them all. A deleted number is never given out again. A chat is saved after every step, so a killed terminal loses little: open it again and say `continue`.

Each chat belongs to the folder it worked in, because the files it talks about are there. `joebot --session` goes to that folder by itself. When a chat is open in two windows and both go on, the second one becomes a chat of its own, so neither is lost.

Chats are kept in `data/sessions` inside the Joebot folder, one file each. `/new` starts another one, and the web page can delete them.

## What it can do by itself

| Tool | What it is for |
|---|---|
| `read_file`, `list_files`, `find_files`, `search_code` | Look at the project |
| `edit_file`, `write_file` | Change it, after you have seen the diff |
| `run_command`, `check_command` | Run something. What takes longer than 30 seconds, or is meant to keep running, goes on in the background |
| `web_search`, `read_page` | Look something up. A page opens without asking only when you typed its address or a search found it |
| `explore` | Send a helper to read many files and report back, so the chat stays small. It can only look |
| `ask_user` | Ask you to choose when a task could go two ways |
| `update_tasks` | Keep a checklist for longer work |
| `remember`, `forget` | What it knows about you and the project |
| `use_skill`, `save_skill` | Steps worth repeating |

`/tools` lists them with which ones ask first. Tools from [MCP servers](mcp.md) come on top.

## What undo covers

`/undo` covers files Joebot wrote or edited. It does not cover what a command did, so use git for that. The old versions are kept in the `data` folder inside the Joebot folder: up to 100 changes or 50 MB, whichever comes first.

## The web page

`joebot --web` prints a link. Open it in a browser on the same machine. It is the same agent, working in the folder you started it in, with the same chats and numbers as the terminal, so you can begin in one and carry on in the other.

* The link holds a key that is new with every start. Without it the page shows nothing, so keep the link to yourself.
* The page has buttons for undo, memory, MCP servers and background commands. `/review` works there too; the other commands are for the terminal.
* You can close the page while Joebot works and open it again later. `Ctrl+C` in the terminal ends it and prints the line that opens the last chat again.
