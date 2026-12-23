# How Joebot works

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
4. If the model asks for a tool, Joebot runs it (after approval when needed) and sends the result back. This repeats until there is a final answer, or 8 steps.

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
* **File sandbox.** Access is limited to the folder Joebot starts in, plus shared storage on Android. Paths are resolved through symlinks before they are checked, broken symlinks are refused, and `.env` files, `.git`, `.ssh`, `node_modules` and `.git-credentials` are always blocked.
* **Exact changes.** The approval card shows the exact lines a file change adds and removes. If the file changes on disk before you answer, nothing is written.
* **Plan mode and one shot mode.** The model is offered only tools that read, and a call to any other tool is refused.
* **Instruction files.** `AGENTS.md` and `JOEBOT.md` in a project are not read through a symlink that leaves the project or points at a secret.
* **Shell guard.** Commands run without any environment variable that looks like a key, token, password or connection string. Destructive commands and paths outside the project are refused. A command stops after 30 seconds, with everything it started, unless you raise `JOEBOT_COMMAND_TIMEOUT_MS`.
* **Keys.** Plain `http://` is refused except for a server on your own machine or network, and an OpenRouter key is never sent to another service.
* **Local web app.** It listens on 127.0.0.1 only and rejects requests whose Host header is not this machine, which blocks DNS rebinding.
* **Memory.** It is kept in files only your user account can read, and one project's facts are never sent while you work in another. Text that looks like a key is refused. Saving a fact does not ask first, but it always shows in the terminal, and no saved fact can skip the approval card.
* **Known limit.** Text from web results or files can try to instruct the model (prompt injection). The approval card is the safeguard: read every command before you approve it.
