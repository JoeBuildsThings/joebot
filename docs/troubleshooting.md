# Troubleshooting

Start with `/doctor` inside Joebot. It checks Node, your keys, the folder and the terminal.

| Message or symptom | Fix |
|---|---|
| `JOEBOT needs Node 20.12 or newer` | See [Install](../README.md#install). |
| `No API key is set` or `No model is set` | Run `joebot --setup`. |
| `rejected the API key` | The key is wrong, revoked, or for a different service. Run `joebot --setup` again. |
| `could not find that model or address` | Check `JOEBOT_MODEL` and `JOEBOT_BASE_URL`. Most addresses end in `/v1`. |
| `OpenRouter rate limit reached` | You hit the free limit. Wait for the reset time shown, or check `/usage`. |
| `The model is busy at its provider` | That model's shared free pool is full for everyone. Wait a minute, or move another model first with `/model`. |
| `is not a free model` | On OpenRouter, use an id that ends in `:free`, or set `JOEBOT_ALLOW_PAID=1`. |
| `did not answer within`, `stopped in the middle of its answer` | Every model you set went silent. Try again, or pick another with `/model`. A big local model on a slow machine can need longer: raise `JOEBOT_TIMEOUT_MS`. |
| `Trying again in` | The service was busy. Joebot waits and retries by itself; `Esc` stops it. |
| `this reply is cut short` | The model hit its own length limit. Say `continue`. |
| `same call 3 times in a row` | The model was stuck in a loop. Give it more detail, or pick another with `/model`. |
| `own git settings start a program` | The folder came with git settings that run something on its files, so `/review` did not start. If you trust it, run `git diff` yourself and pipe it: `git diff \| joebot -p "look for bugs in this"`. |
| `can hold secrets` | The file name looks like a key or credential file, so Joebot will not open it. Rename it if it holds none. |
| A model keeps failing | Free models are retired often. Run `npm run models` to see which ones answer, then pick another with `joebot --setup`. |
| `Could not connect to` | No internet connection, a VPN or proxy in the way, or a local server that is not running. |
| `File tools are off` | You started Joebot in your home folder. `cd` into a project first. |
| Boxes or symbols look broken | Use a UTF 8 terminal font, or set `JOEBOT_ASCII=1`. |
| `JOEBOT could not start` | Run `npm ci` in the Joebot folder. |
| `The install did not finish` | Joebot could not download what it needs. Check your connection, then start it again. |
| `Could not add the joebot command` | npm may not write to its global folder. Install Node with [nvm](https://github.com/nvm-sh/nvm), or start Joebot with the `node` command that setup prints. |
| `Open the link from your terminal` | The key in the link is new with every start of `joebot --web`. Open the newest link. |
| `Chat 10012 works in` another folder | A chat stays with the project it is about. Run the line the message shows. |
| `MCP server` and `did not start` | The message ends with what the server said. Run its command by hand to see the rest. The first start can need longer than a minute on a slow connection: raise `JOEBOT_MCP_START_MS`. |
| `wants you to sign in` | Make a token at that service and put it under `headers`. See [MCP servers](mcp.md). |
| `That page has no text in it` | The page is put together by JavaScript, which Joebot does not run. A browser MCP server can read it. |
| `old_text was not found` | The model misquoted the file. It usually reads the file again and retries on its own. |
