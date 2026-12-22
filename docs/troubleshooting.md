# Troubleshooting

Start with `/doctor` inside Joebot. It checks Node, your keys, the folder and the terminal.

| Message or symptom | Fix |
|---|---|
| `JOEBOT needs Node 20.12 or newer` | See [Quick start](../README.md#quick-start). |
| `No API key is set` or `No model is set` | Run `joebot --setup`. |
| `rejected the API key` | The key is wrong, revoked, or for a different service. Run `joebot --setup` again. |
| `could not find that model or address` | Check `JOEBOT_MODEL` and `JOEBOT_BASE_URL`. Most addresses end in `/v1`. |
| `OpenRouter rate limit reached` | You hit the free limit. Wait for the reset time shown, or check `/usage`. |
| `The model is busy at its provider` | That model's shared free pool is full for everyone. Wait a minute, or move another model first with `/model`. |
| `is not a free model` | On OpenRouter, use an id that ends in `:free`, or set `JOEBOT_ALLOW_PAID=1`. |
| A model keeps failing | Free models are retired often. Run `npm run models` to see which ones answer, then pick another with `joebot --setup`. |
| `Could not connect to` | No internet connection, a VPN or proxy in the way, or a local server that is not running. |
| `File tools are off` | You started Joebot in your home folder. `cd` into a project first. |
| Boxes or symbols look broken | Use a UTF 8 terminal font, or set `JOEBOT_ASCII=1`. |
| `JOEBOT could not start` | Run `npm ci` in the Joebot folder. |
| `The install did not finish` | Joebot could not download what it needs. Check your connection, then start it again. |
| `Could not add the joebot command` | npm may not write to its global folder. Install Node with [nvm](https://github.com/nvm-sh/nvm), or start Joebot with the `node` command that setup prints. |
| `old_text was not found` | The model misquoted the file. It usually reads the file again and retries on its own. |
