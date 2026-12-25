# How Joebot works

```text
 you ──> agent loop ──> router ──> your service ──> model 1, else 2, else 3
            │   ^
            v   │
          tools ── reads run on their own
                ── writes and commands wait for your approval
```

1. Your message goes to the agent loop (`cli/agent.js`) with the tool definitions.
2. The router (`server/ai/router.js`) builds the prompt, fits the history to the token budget, and sends one request with the model list. When one long task outgrows the budget, its oldest steps are left out of the request and the model is told what they did.
3. The first available model answers, streaming the reply back. A model that sends nothing for 90 seconds gives way to the next one. When all are busy, the router waits and tries again.
4. If the model asks for a tool, Joebot runs it (after approval when needed) and sends the result back. The model's own reasoning goes back too, so it remembers why it asked. This repeats until there is a final answer, or 20 steps.

| Path | Contents |
|---|---|
| `bin/` | The `joebot` launcher |
| `cli/` | Agent loop, approvals, saved chats, and the Ink terminal interface |
| `server/ai/` | Router, model client, personality, memory, skills |
| `server/tools/` | File, search, shell and web search tools |
| `server/config/` | The service address, key and model list |
| `server/index.js`, `public/` | The local web app |

## Security model

Joebot can run commands on your machine, so the defaults are strict.

* **Approval card.** Typing "yes" in the chat does not approve anything; only a keypress on the card does. The card always shows the full command or file. "Yes for this session" covers only that exact command, and is never offered for chained commands. Every file write asks.
* **File sandbox.** Access is limited to the folder Joebot starts in, plus shared storage on Android. Paths are resolved through symlinks before they are checked, broken symlinks are refused, and files that usually hold secrets are always blocked: `.env` files, private keys, `.npmrc`, service account and credential files, `.ssh` and the like. So are `.git` and `node_modules`. The list is `server/tools/secrets.js`, and search and `/review` use it too. A sample such as `.env.example` is allowed.
* **Exact changes.** The approval card shows the exact lines a file change adds and removes. If the file changes on disk before you answer, nothing is written.
* **Plan mode and one shot mode.** The model is offered only tools that read, and a call to any other tool is refused.
* **Instruction files.** `AGENTS.md` and `JOEBOT.md` in a project are not read through a symlink that leaves the project or points at a secret.
* **Git.** Reviewing or searching a project never starts a program named in that project's own git settings, such as a filter, a file monitor or a remote. `/review` stops and says so when it finds one. All of it goes through `server/tools/git.js`.
* **Shell guard.** Commands run without any environment variable that looks like a key, token, password or connection string. Destructive commands and paths outside the project are refused. A command stops after 30 seconds, with everything it started, unless you raise `JOEBOT_COMMAND_TIMEOUT_MS`.
* **Search.** `search_code` and `find_files` skip what git ignores. Patterns run on a separate thread that is ended after 15 seconds, so a bad one cannot freeze the terminal.
* **Keys.** Plain `http://` is refused except for a server on your own machine or network, and an OpenRouter key is never sent to another service.
* **Local web app.** It listens on 127.0.0.1 only and rejects requests whose Host header is not this machine, which blocks DNS rebinding. Requests sent by other websites are refused as well.
* **Memory.** It is kept in files only your user account can read, and one project's facts are never sent while you work in another. Text that looks like a key is refused. Saving a fact shows you its exact words and asks, every time, so a file or a web page cannot plant one. Forgetting one does not ask, but always shows in the terminal. No saved fact can skip the approval card.
* **Known limit.** Text from web results or files can try to instruct the model (prompt injection). The approval card is the safeguard: read every command before you approve it.
