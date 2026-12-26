# MCP servers

MCP lets a coding tool use other programs: a browser, a database, your issues on GitHub. Joebot can use the tools of any MCP server beside its own.

## Add one

List servers in either of these files.

| File | Who it is for |
|---|---|
| `~/.joebot/mcp.json` | You, in every folder |
| `.mcp.json` in the project | Everyone who works on that project |

Both have the `mcpServers` form that most servers show in their own instructions, so an entry copied from there usually works as it is. This one has a program on your machine and a service on the web:

```json
{
  "mcpServers": {
    "browser": {
      "command": "npx",
      "args": ["@playwright/mcp@latest", "--headless"]
    },
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {"Authorization": "Bearer ${GITHUB_TOKEN}"}
    }
  }
}
```

`${GITHUB_TOKEN}` is filled in from your environment, or from the `.env` file in the Joebot folder, so the token itself stays out of the file. `${NAME:-text}` uses the text when `NAME` is not set.

Start Joebot again, or type `/mcp start browser`.

## See and stop them

| Command | What it does |
|---|---|
| `/mcp` | List the servers, whether they are on, and what each one costs |
| `/mcp start browser` | Start one, or look at what the project wants to run |
| `/mcp stop browser` | Turn one off |

On the web page they are under Servers and commands.

## What they cost

The model is told about every tool in every message, so a big server makes each message bigger. The browser server above adds about 6,000 tokens, and some add more than 10,000. `/mcp` shows the number, and Joebot warns you when it passes a tenth of its budget. To offer only the tools you need, name them. These three cost about 600:

```json
"browser": {
  "command": "npx",
  "args": ["@playwright/mcp@latest", "--headless"],
  "tools": ["browser_navigate", "browser_snapshot", "browser_click"]
}
```

`"disabled": true` keeps an entry in the file without starting it.

## What asks first

* **Starting a project's server.** A `.mcp.json` arrives with the project, so a stranger may have written it, and it names a program to run. Nothing in it starts until you have seen the whole command and said yes. That yes holds for this exact entry in this folder. If the entry changes, Joebot asks again.
* **Every tool call.** The card shows the server, the tool and what is sent. Yes for the session covers that one tool. A server that calls its own tool harmless is still asked about; that only decides whether plan mode may use it.
* **Your keys.** A server is started without any variable that looks like a key or password. Name what it needs under `env`. A project's file cannot ask for the keys Joebot itself runs on.

A server runs with your permissions, outside the folder limits Joebot keeps for its own tools. Add only the ones you trust.

## What does not work yet

* Servers that want you to sign in through the browser. Make a token at the service and put it under `headers`.
* The old `sse` transport. Most of those servers have an `http` address too.
* Pictures a tool returns, and the prompts and resources a server offers. Joebot uses only its tools.
* `joebot -p` starts no servers, because nobody is there to approve what they do.
