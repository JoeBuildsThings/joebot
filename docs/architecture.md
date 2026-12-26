# How Joebot works

```text
 terminal ─┐
           ├──> agent loop ──> router ──> your service ──> model 1, else 2, else 3
 web page ─┘      │   ^
                  v   │
                tools ── reads run on their own
                      ── writes, commands and MCP tools wait for your approval
```

1. Your message goes to the agent loop (`cli/agent.js`) with the tool definitions.
2. The router (`server/ai/router.js`) builds the prompt, fits the history to the token budget, and sends one request with the model list. When one long task outgrows the budget, its oldest steps are left out of the request and the model is told what they did.
3. The first available model answers, streaming the reply back. A model that sends nothing for 90 seconds gives way to the next one. When all are busy, the router waits and tries again.
4. If the model asks for a tool, Joebot runs it (after approval when needed) and sends the result back. The model's own reasoning goes back too, so it remembers why it asked. This repeats until there is a final answer, or 20 steps.

| Path | Contents |
|---|---|
| `bin/` | The `joebot` launcher |
| `cli/` | Agent loop, approvals, saved chats, and the Ink terminal interface in `cli/tui/` |
| `cli/describe.js`, `cli/transcript.js` | The words for steps and cards, and what a saved chat holds. Both screens use them |
| `cli/desk.js` | The agent behind the web page, as one object the page draws |
| `server/ai/` | Router, model client, personality, memory, skills |
| `server/tools/` | File, search, shell and web tools |
| `server/mcp/` | Which MCP servers there are and may run, and how they are run |
| `server/config/` | The service address, key and model list |
| `server/index.js`, `public/` | The web page: its server, and what the browser loads |

A chat is saved as one file with a number. The steps you saw and the messages the model needs are both in it, so either screen can open it and the agent can go on where it was.

## Longer work

* **Commands in the background.** A command that is still running after 30 seconds is not cut off. It goes on, the model gets a number for it, and `check_command` shows what it printed since. When it ends you are told, and the model hears of it with your next message. All of them end when Joebot does.
* **The helper.** `explore` starts a second agent with an empty chat of its own and at most 12 steps. It can only look. What it read is dropped, and only its report reaches the chat, so a question about forty files does not fill the budget.
* **The checklist.** `update_tasks` keeps the plan of a long task. When old steps are left out of a request, the checklist stays in it, so the model still knows what is left.

## Security model

Joebot can run commands on your machine, so the defaults are strict.

* **Approval card.** Typing "yes" in the chat does not approve anything; only a press on the card does. The card always shows the full command or file. "Yes for this session" covers only that exact command, that one site or that one MCP tool, and is never offered for chained commands. Every file write asks. A yes in the first half second after a card opens does not count, so a word you were typing or a second tap cannot approve something you did not read.
* **File sandbox.** Access is limited to the folder Joebot starts in, plus shared storage on Android. Paths are resolved through symlinks before they are checked, broken symlinks are refused, and files that usually hold secrets are always blocked: `.env` files, private keys, `.npmrc`, service account and credential files, `.ssh` and the like. So are `.git` and `node_modules`. The list is `server/tools/secrets.js`, and search and `/review` use it too. A sample such as `.env.example` is allowed.
* **Exact changes.** The approval card shows the exact lines a file change adds and removes. If the file changes on disk before you answer, nothing is written.
* **Plan mode and one shot mode.** The model is offered only tools that read, and a call to any other tool is refused.
* **Instruction files.** `AGENTS.md` and `JOEBOT.md` in a project are not read through a symlink that leaves the project or points at a secret.
* **Git.** Reviewing or searching a project never starts a program named in that project's own git settings, such as a filter, a file monitor or a remote. `/review` stops and says so when it finds one. All of it goes through `server/tools/git.js`.
* **Shell guard.** Commands run without any environment variable that looks like a key, token, password or connection string. Destructive commands and paths outside the project are refused. Stopping a command, or quitting, ends everything it started.
* **Web pages.** An address can carry something out of your machine, so a page opens without asking only when you typed that exact address or a search returned it. A public name that leads to your own machine or network is refused at the moment of connecting, so it cannot change in between. The addresses where cloud machines hand out their keys are never opened. A move to another site is not followed; the model has to ask for the new address.
* **MCP servers.** A server that a project names does not start until you have seen its command and agreed, and the yes holds for that exact entry. Each call asks, whatever the server says about itself, and no server can take the name of another one's tool. A server runs with your permissions, outside the file sandbox. [More](mcp.md#what-asks-first).
* **Search.** `search_code` and `find_files` skip what git ignores. Patterns run on a separate thread that is ended after 15 seconds, so a bad one cannot freeze the terminal.
* **Keys.** Plain `http://` is refused except for a server on your own machine or network, and an OpenRouter key is never sent to another service.
* **The web page.** Whoever can send requests to it can run commands, so there are three locks. It listens on 127.0.0.1 only. It refuses requests from other websites and those whose Host header is not this machine, which blocks DNS rebinding. And it wants a key that is new with every start and is found only in the link the terminal prints, so other users and apps on the machine cannot use it either. The key sits behind the `#`, which a browser does not send, and is taken out of the address bar. An approval is tied to the card you saw, so a late press cannot approve the next one. The page loads nothing from outside, and builds everything from text, so a reply or a file can never become live markup.
* **Memory.** It is kept in files only your user account can read, and one project's facts are never sent while you work in another. Text that looks like a key is refused. Saving a fact shows you its exact words and asks, every time, so a file or a web page cannot plant one. Forgetting one does not ask, but always shows in the terminal. No saved fact can skip the approval card.
* **Known limit.** Text from web results or files can try to instruct the model (prompt injection). The approval card is the safeguard: read every command before you approve it.
