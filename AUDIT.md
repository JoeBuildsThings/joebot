# JOEBOT Audit

Audit date: 28 November 2026. Branch: claude/joebot-audit-hardening-7o43pd at 9300fcb.

## Method

* Read every tracked source file.
* Ran the TUI in a real pseudo terminal at 40, 60 and 120 columns, rendered through a VT100 emulator (pyte) to see what a user actually sees.
* Replaced server/ai/router.js with a fake router through a Node loader hook, so tool calls, approvals, Ctrl+C and resume could be driven without API keys. Nothing in the repo was changed to do this.
* Proved each sandbox claim with a script against the real tool modules, run in a throwaway project folder.
* Measured import time, RSS and process count.
* Checked provider limits and model ids against the vendors' docs.

No live model calls were made because there is no .env in this environment and .env is off limits. Every finding that depends on model behavior is marked "needs live check".

## Measured baseline

| Metric | Value |
|---|---|
| Fixed prompt per request (personality, env, skills, agent rules, tool schemas) | 12,956 chars, about 3,600 tokens |
| Of which tool schemas | 5,947 chars |
| Groq free limit for openai/gpt-oss-120b | 8,000 TPM (console.groq.com/docs/rate-limits) |
| Largest single tool result kept in history (read_file) | 12,000 chars, about 3,300 tokens |
| Process tree when launched via bin/joebot.js | 3 node processes: launcher about 40 MB, tsx CLI 45 MB, app 145 MB |
| Composio SDK import cost, paid on every launch | 131 ms, 31 MB RSS |
| First paint, 4 core desktop, tsx direct | 0.57 to 1.06 s (phone and 2 core laptop will be slower, not measured) |

## Findings in fix order

Severity: critical, high, medium, low. Status is open unless noted.

### Critical

| ID | Location | Flaw | One line fix | Status |
|---|---|---|---|---|
| A1 | cli/agent.js:7, :8, :93, :266 | Bug a. History is trimmed by message count (20), never by tokens. Fixed overhead is about 3,600 tokens, so one read_file result (12,000 chars) plus history exceeds Groq's 8,000 TPM and every later turn fails with "Request too large". | Estimate tokens per message, trim oldest turns to a per provider budget in models.js, and cap tool results at a token budget with head and tail kept plus a "cut N chars" note. | fixed |
| S1 | server/tools/shell.js:76 | run_command children inherit the full process.env, so `env`, `printenv` or `node -e "console.log(process.env)"` puts every API key into model context, sends it to the next provider and saves it in data/sessions. Proven with a fake key. | Pass an env copy with every variable matching KEY, TOKEN, SECRET or PASSWORD removed. | fixed |
| S2 | server/tools/search.js:54 | search_code never calls the sandbox resolver. path "../anything" or an absolute path searches any readable file on disk, with no approval. Proven reading a file outside the project. | Route the path through the same resolveSafePath used by filesystem.js and skip symlinked files. | fixed |
| S3 | cli/tui/App.jsx:28 | "Yes, this session" for run_command keys on the first two words, so approving `git status` also auto approves `git status && rm -rf src`. Proven. This bypasses the only real shell gate. | For run_command, key session approval on the exact full command, and never offer it for commands containing ; & pipe backtick or $(. | fixed |

### High

| ID | Location | Flaw | One line fix | Status |
|---|---|---|---|---|
| S4 | cli/tui/components.jsx:428, :57, :402 | Approval card hides the full command by default for run_command (only a 50 char label shows) and the compact card under 22 rows, which is the normal Termux case with the keyboard open, never shows it at all. A prompt injected command can be approved unseen. | Always show the full command wrapped to width in both card sizes. | fixed |
| S5 | server/tools/filesystem.js:39 to :55, :103 | Write through a dangling symlink escapes the sandbox. realpathLoose resolves only the parent, then fs.writeFile follows the link. Proven: file created outside the project. | lstat the final target; refuse when it is a symlink, or open with O_NOFOLLOW. | fixed |
| S6 | server/tools/filesystem.js:9, :74 | Only the exact name .env is blocked. .env.local, .env.production and similar are readable. Proven. | Block any segment matching ^\.env(\..*)?$ in addition to the current list. | fixed |
| S7 | server/tools/filesystem.js:5, server/tools/search.js:4, server/tools/shell.js:80 | Sandbox root is process.cwd(). Launch joebot from ~ and the whole home folder (gh tokens, npmrc, shell history) becomes readable without approval. | Refuse HOME and / as project root and fall back to a read only notice, or require an explicit flag. | fixed |
| P1 | server/ai/providers/groq.js:30, openrouter.js:17, gemini.js:58, server/tools/websearch.js:16 | No fetch has a timeout or AbortSignal. A hung provider never fails over, and Esc or Ctrl+C cannot cancel the request in flight. | Pass an AbortSignal combining a per call timeout and the agent's cancel controller to every fetch. | fixed |
| P2 | server/ai/providers/gemini.js:30 to :36 | Assistant tool call turns become parts [{text: null}] and tool results become plain user text. Gemini rejects the first form, so Gemini fallback fails on any chat that has used a tool. Proven by capturing the body. | Map tool_calls to functionCall parts and tool messages to functionResponse parts. | fixed, verified offline only (no Gemini key form) |
| P3 | server/config/models.js:7 | OpenRouter default is openai/gpt-oss-120b, which is the paid endpoint. The free one is openai/gpt-oss-120b:free. Breaks the free tiers only rule unless OPENROUTER_MODEL overrides it. | Default to openai/gpt-oss-120b:free. Needs your ok, it touches provider config. | fixed |
| C1 | server/ai/router.js:26, :55, cli/tui/components.jsx:17 | Bug c. The system prompt is built once before the fallback loop and never names the provider or model, and there is no /model command. | Build the identity line per candidate inside the loop, add /model to list and pin a provider/model at runtime. | fixed |
| C2 | server/ai/router.js:26 | Bug d. No custom instructions file support. | Load ~/.joebot/JOEBOT.md then ./JOEBOT.md, cap size, add as a labeled block in buildSystemPrompt. | fixed |
| U1 | cli/tui/App.jsx:268, :605 | Ctrl+C exits instantly even mid request because Ink's default exitOnCtrlC handles it first. The UI unmounts but the process lingers until the request ends. Proven: 5 s here, unbounded with P1. | render with exitOnCtrlC false; first press cancels, second exits; abort in flight fetches. | fixed |
| L1 | bin/joebot.js:16 | `--env-file` makes Node exit when .env is missing, so a fresh clone on the laptop prints ".env: not found" and never starts. Proven. | Use `--env-file-if-exists` (Node 22.9 or later). | fixed |

### Medium

| ID | Location | Flaw | One line fix | Status |
|---|---|---|---|---|
| B1 | cli/tui/App.jsx:236 to :356 | Bug b. Not reproduced: in a pty with Ink 7.1.1, y, Y, yy and y plus Enter never reached the input. The risk is real on a slow device because two useInput hooks swap on React state, so routing depends on effect timing. "Always this session" already exists (key a). | Replace the two hooks with one handler routed by a ref so a keypress is consumed exactly once. | fixed (hardened; original leak never reproduced) |
| E1 | cli/tui/App.jsx:389, cli/sessions.js:5 | Bug e. /resume exists and works (proven) but reads data/sessions, not data/conversations.json, which is the old web and REPL store. Older chats there are invisible. Provider and model footer are lost after resume. | List both stores, newest first; import conversations.json chats as plain user and assistant turns. Needs your call. | fixed |
| F1 | cli/agent.js:11, server/ai/personality.js:19 | Bug f. Personality already has a "reading the room" section, but agent rules frame every turn as "working inside Joe's JOEBOT project", tools are always attached, there is no "sir" signature, and line 19 names the wrong keys (Y, N, D; real keys are y, a, n). | Make agent rules dev mode only, add the sir signature and dry tone, fix the key names. Needs live check. | fixed, verified live |
| G1 | server/tools/exactquery.js:10 to :13 | Bug g. Raw text is altered: "search for", "please", "can you" prefixes are stripped, input over 200 chars and a hidden "smart:" prefix fall back to the model's query. | Send the trimmed raw user text unchanged; return the cached result if the model searches again in the same turn. | fixed |
| X1 | server/tools/shell.js:13 to :33 | Blocklist is bypassed by quoting (`r''m -rf /`, `cat .en''v.local`, `cd .. &&`) yet blocks harmless commands (`git add dd.txt`, `echo shutdown`). It gives false confidence. | Keep it as a hint only, drop the substring false positives, and rely on S1, S3 and S4. | fixed, still a speed bump by design |
| X2 | server/tools/shell.js:35 to :40, filesystem.js:7, tools/index.js:11, :27, :42 | Termux paths are hardcoded outside the platform module, and tool descriptions advertise ~/storage on the laptop where it does not exist. | Move all paths to server/platform.js and build descriptions from it. | fixed |
| R1 | cli/agent.js:176 to :182 | Invalid JSON tool arguments silently become {} and the tool runs anyway. | Return an error tool result naming the parse failure so the model can retry. | fixed |
| R2 | cli/agent.js:107, :128 | Abort is checked only between steps; the current model call and tool keep running. | Hold an AbortController per ask and pass its signal down (pairs with P1). | fixed |
| R3 | cli/sessions.js:20 | saveSession swallows every error, so a full disk on the phone silently stops saving chats. | Return the error and show one dim warning line. | fixed |
| M1 | server/tools/filesystem.js:87, server/tools/search.js:32 | read_file and search_code load whole files of any size into memory, binary included. A large file can stall a 4 GB laptop. | stat first; refuse over 2 MB and skip files with NUL bytes. | fixed |
| M2 | server/tools/index.js:5, server/tools/composio.js:1 | Composio SDK is imported at startup for a tool that only fires on explicit request: 131 ms and 31 MB every launch. | Import it lazily inside the use_composio execute. | fixed |
| M3 | bin/joebot.js:14 | Launcher spawns tsx, which spawns node again: 3 processes, about 230 MB total. | Load env and register tsx in process, then import App.jsx, so one process. | fixed |
| T1 | cli/tui/components.jsx:40, :105, :498 | Widths are read once per render, so resizing 120 to 40 leaves stacked ghost rules and two prompts. Proven. Termux rotation and keyboard toggles hit this. | Track columns in state on stdout resize and clear the live region before redraw. | fixed |
| T2 | cli/tui/components.jsx:9, :11, :85, :499 | No ASCII fallback. TERM=dumb still gets box drawing, spinner braille and sync escape codes. NO_COLOR is already respected (0 color codes, proven). | One glyph table in the platform module, ASCII when TERM is dumb or locale is not UTF 8. | fixed for glyphs and color; terminals with no cursor control at all remain unsupported by Ink |
| T3 | cli/tui/App.jsx:348 | A chunk containing text plus Enter (paste, piped input, some Termux keyboards) is never submitted; the newline becomes a space. Proven. | Split chunks on CR and submit after inserting the text before it. | fixed |
| W1 | server/index.js:21 | Web server imports ./ai/memory.js, deleted in 423500e, so `npm start` crashes on boot. Proven. | Remove the import and the extractExplicitMemory call. | fixed |
| W2 | server/index.js:37 | No Host header check on the localhost API, so a DNS rebinding page can read chats and memory. | Reject requests whose Host is not 127.0.0.1:8765 or localhost:8765. | fixed |
| K1 | server/tools/composio.js:61 to :66, :79 | Composio actions always execute with empty arguments, so most actions cannot work. | Return the action schema to the model and execute with model supplied arguments. | fixed, verified with a fake client only (no Composio key) |
| K2 | server/config/models.js:3 | Puter is first in the fallback order but AGENTS.md lists only groq, openrouter and gemini. | Your decision: keep, move last, or remove. Not changed. | fixed, Puter kept as last fallback per your call |

### Low

| ID | Location | Flaw | One line fix | Status |
|---|---|---|---|---|
| L2 | server/ai/providers/gemini.js:59 | API key sent in the URL query string, where proxies and error traces can log it. | Send it in the x-goog-api-key header. | fixed |
| L3 | server/tools/websearch.js:20 | Tavily key sent in the JSON body. | Send it as Authorization Bearer. | fixed |
| L4 | server/ai/providers/openrouter.js:31 | Non JSON error pages (502 HTML) throw an opaque parse error. | Read text first, then try JSON, report status plus first 200 chars. | fixed |
| L5 | server/ai/providers/groq.js:113 | Streamed tool calls can end with an empty id, which breaks the next request. | Generate an id when none arrives. | fixed |
| L6 | cli/agent.js:273 | Hitting MAX_STEPS throws and discards any partial reply. | Return the last reply with a "stopped after 8 steps" note. | fixed |
| L7 | cli/agent.js:70 | Timing log is written to whatever folder the user launched from. | Write under the data folder. | fixed |
| L8 | server/ai/router.js:78, server/ai/profileMemory.js:36 | console output inside the Ink TUI can corrupt the frame. | Route through a logger that is silent in TUI mode. | no change needed: Ink patches console by default |
| L9 | cli/tui/App.jsx:557 | persist runs inside a state updater, a side effect React may repeat. | Persist in an effect after items change. | fixed |
| L10 | cli/tui/components.jsx:100 | Welcome hint wraps at 40 columns. | Short hint under 60 columns (part of Phase 3). | fixed |
| L11 | cli/index.js, cli/repl.js, cli/renderer.js, cli/tui/markdown.js | Dead code: CommonJS in an ESM package requiring a missing ./input; markdown.js is imported nowhere, so marked and marked-terminal are unused. | Delete with your approval. | fixed |
| L12 | cli/sessions.js:18 | Saved sessions hold raw tool output, so anything read (including S1 leaks) sits on disk in plain text. | Fixed by S1 and S6; optionally redact key shaped strings before save. | fixed at the source by S1 and S6 |

## Answers to the requested checks

* Shell command injection: model authored strings run through `sh -c` by design. The defenses are the approval card and the blocklist. The blocklist is bypassable (X1), the card can hide the command (S4), and session approval over matches (S3). Fix S3, S4, S1 first.
* Path traversal and symlinks: filesystem.js handles .. and symlinked directories correctly (proven blocked). Escapes are search_code (S2), dangling symlink writes (S5), dotenv variants (S6) and cwd as root (S7).
* Secrets in logs and prompts: no code prints keys. Leaks happen through child env (S1), readable dotenv variants (S6), the Gemini URL (L2) and plain text session files (L12).
* Silent error swallowing: R1, R3, sessions.js:43 and :52, skills.js:64. Router failover reports every failure, which is good.
* Provider failover: the loop is correct, but P1 (no timeouts) and P2 (Gemini rejects tool history) mean the two most likely real failures never fail over cleanly.
* Token and context budget: A1. About 45 percent of Groq's budget is fixed overhead before the first word.
* Startup time and memory: M2, M3. About 230 MB and 3 processes before any chat.

## Dogfood findings

| ID | Found in | Flaw | Fix | Status |
|---|---|---|---|---|
| DF1 | Live personality test during F1 | Models still write em dashes, en dashes and non breaking hyphens despite the prompt rule. | Clean final replies outside code: dashes to commas, number ranges to "to", unicode hyphens to plain. | fixed |
| DF2 | Live bug a test during A1 | Trimming dropped the first turn silently, so the model answered "what did I ask first" wrongly. | Leave a context note listing trimmed user messages. | fixed |
| DF4 | UI work, a broken module | When the agent failed to load, a stack trace printed and every message got "Agent is still starting" forever. | Keep the load error and answer with it plainly. | fixed |
| DF5 | UI work at 40 columns | Ink wrapped reply text in flexGrow boxes at the wrong width, stranding single words on their own line. | Explicit widths for reply, bullet and note text; code wraps manually with its gutter kept. | fixed |
| DF6 | Phase 3 recheck | NO_COLOR was not respected: 113 color codes. The Phase 1 check said 0 only because this container runs TERM=linux. chalk ignores NO_COLOR and reads the environment when Ink loads. | The launcher sets FORCE_COLOR=0 for a non empty NO_COLOR before the TUI loads. Verified 0 codes with it, 44 without. | fixed |
| DF7 | Dogfood task a | read_file returns 150 lines and puts the "more lines" note at the end; the model summarized a 233 line file from its first 150 lines and silently left out remember and forget. | State the range and that more lines remain at the top of the result, not just the bottom. | fixed, rerun live: the model paged twice and listed all 11 tools |
| DF8 | Dogfood task b | Asked to write and run a file, the model replied "Shall I create broken.js?" instead of acting, doubling the approval the card already gives. | Dev rules now say to call the tool in the same reply, since the card is the confirmation. Rerun twice: write, run, exit 1, fix, exit 0. | fixed |
| DF9 | Dogfood task b | A failing command showed a bare "exit 1": the summary read stdout, and the error was on stderr. | Show the error line from stderr when a command fails. | fixed || fixed |
| DF10 | Dogfood task a rerun | The dash cleaner ate the separator after inline code ("getToolDefinitions()OpenAI"), because its line start rule anchored at each code split fragment; markdown table separator rows drew lines of dashes; and the cleaner's own source held raw dash characters. | Anchor only at real line starts, skip table separator rows when rendering, write dash characters as escapes. | fixed |
| DF11 | Dogfood task d at 40 columns | Ink keeps the space at each wrap point, so most wrapped reply lines on a phone started one column off. | Prose is wrapped by JOEBOT word by word, keeping inline code and bold spans whole. Recaptured live: 0 misaligned lines. | fixed |
| DF12 | Your phone, listing ~/storage/downloads | The model said "here are the items" without listing them: you only see a one line tool summary, and the prompt never said so. | The main prompt now says tool output is invisible to you and the reply must carry what you asked for. Rerun live: the files are listed in the reply. | fixed |
| DF13 | Your phone, same chat | A filename longer than the line pushed its list number onto a line of its own. | Words longer than the line fill the current line and continue on the next. | fixed |
| DF3 | Live P3 check | openai/gpt-oss-120b:free was withdrawn; earlier test turns that failed over to OpenRouter ran on the paid model and cost about 0.4 cents. | Free default plus a guard refusing ids without :free. | fixed |

### Dogfood runs

Driven through the real launcher (bin/joebot.js) in a pseudo terminal with live Groq, OpenRouter and Tavily keys; the driver presses y on approval cards and waits for JOEBOT to go idle. Gemini was not run live (its key header cannot be injected here); its fixes are verified offline.

| Task | Width | Result | Notes |
|---|---|---|---|
| a. Explain server/tools/index.js | 120 | pass after DF7 | First run summarized only the first 150 lines. After DF7 it paged twice and listed all 11 tools correctly. |
| b. Write a Node script in /tmp/joebot_dogfood, run it, fix its error | 100 | pass after DF8 | First run asked "shall I" instead of acting. After DF8, twice: write, run, exit 1, fix, exit 0, prints Total: 5. 4 approvals each. |
| c. List a 3000 file folder, then 10 more turns | 100 | pass | 11 of 11 turns answered, history stayed near 2k tokens, no Request too large, turn 10 recalled the first question. Groq rate limits failed over to OpenRouter as designed. |
| d. Plain conversation, no code | 40 | pass | 4 turns, no tools, no code, dry tone, "Good luck, sir." |
| e. Reopen that chat with /resume | 40 | pass | New process, /chats then /resume 1 restored the chat; "what exam advice did you give me" answered from the restored history. |
