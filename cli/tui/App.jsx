import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Box, Static, useApp, useInput, render} from 'ink';
import {listSkills} from '../../server/ai/skills.js';
import {listSessions, loadSession, saveSession, newSessionId, ago} from '../sessions.js';
import {sessionKey, decisionsFor} from '../approvals.js';
import {g} from './glyphs.js';
import {platformName} from '../../server/platform.js';

import {
  COMMANDS,
  KEYS,
  LayoutContext,
  layoutFor,
  formatTokens,
  Welcome,
  Message,
  Live,
  ApprovalCard,
  CommandMenu,
  PromptBox,
  Footer,
  detailOfEvent
} from './components.jsx';

const WELCOME = {id: 'welcome', welcome: true};
function sameCall(a, b) {
  return a.tool === b.tool && JSON.stringify(a.arguments || {}) === JSON.stringify(b.arguments || {});
}

function App() {
  const {exit} = useApp();

  const [items, setItems] = useState([WELCOME]);
  const [epoch, setEpoch] = useState(0);
  const [size, setSize] = useState({columns: process.stdout.columns, rows: process.stdout.rows});
  const layout = useMemo(() => layoutFor(size.columns, size.rows), [size]);
  const [live, setLive] = useState(null);
  const [agent, setAgent] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [meta, setMeta] = useState({provider: null, model: null});
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const [editor, setEditor] = useState({text: '', cursor: 0});
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const quitArmed = useRef(0);
  const [stream, setStream] = useState('');
  const [approval, setApproval] = useState(null);
  const [choice, setChoice] = useState(0);
  const [showDetail, setShowDetail] = useState(false);

  const resolver = useRef(null);
  // The open approval, set synchronously so keypresses route correctly even
  // before React re-renders. choiceRef mirrors choice for the same reason.
  const approvalRef = useRef(null);
  const choiceRef = useRef(0);
  const bufRef = useRef('');
  const events = useRef([]);
  const session = useRef(new Set());
  const history = useRef([]);
  const sessionRef = useRef({id: newSessionId(), created: Date.now()});
  const histIndex = useRef(-1);
  const busyRef = useRef(false);
  const interrupted = useRef(false);
  const agentRef = useRef(null);
  const dirty = useRef(false);

  const matches = useMemo(
    () =>
      editor.text.startsWith('/') && !editor.text.includes(' ')
        ? COMMANDS.filter(([name]) => name.startsWith(editor.text.toLowerCase()))
        : [],
    [editor.text]
  );

  const commandLabel = useRef('');

  // Show a command result as a transcript entry, labeled with what was typed.
  function say(input, reply) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const label = input.startsWith('/') && commandLabel.current.startsWith(input) ? commandLabel.current : input;
    setItems(previous => [...previous, {id, input: label, reply}]);
  }

  useEffect(() => {
    let mounted = true;

    import('../agent.js')
      .then(module => {
        if (!mounted) {
          return;
        }

        const Agent = module.default || module;

        const instance = new Agent({
          onTool(event) {
            const list = [...events.current];

            if (event.phase === 'requested' && bufRef.current.trim()) {
              list.push({phase: 'note', text: bufRef.current.trim()});
              bufRef.current = '';
              setStream('');
            }

            if (event.phase === 'completed' || event.phase === 'denied') {
              let index = -1;
              for (let i = list.length - 1; i >= 0; i--) {
                if (list[i].phase === 'requested' && sameCall(list[i], event)) {
                  index = i;
                  break;
                }
              }
              if (index < 0) {
                for (let i = list.length - 1; i >= 0; i--) {
                  if (list[i].phase === 'requested' && list[i].tool === event.tool) {
                    index = i;
                    break;
                  }
                }
              }
              if (index >= 0) {
                list[index] = event;
              } else {
                list.push(event);
              }
            } else {
              list.push(event);
            }

            events.current = list;
            setLive(previous => (previous ? {...previous, events: list} : previous));
          },

          onText(chunk) {
            bufRef.current += chunk;
          },

          onReset() {
            bufRef.current = '';
          },

          async approveTool(request) {
            const key = sessionKey(request);
            if (key && session.current.has(key)) {
              return true;
            }
            return new Promise(resolve => {
              resolver.current = {resolve, key};
              approvalRef.current = {...request, key};
              choiceRef.current = 0;
              setChoice(0);
              setShowDetail(false);
              setApproval({...request, key});
            });
          }
        });

        agentRef.current = instance;
        setAgent(instance);
      })
      .catch(error => {
        setLoadError(error.message);
        setAgent(null);
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!busy) {
      return undefined;
    }
    const timer = setInterval(() => {
      setStream(previous => (previous === bufRef.current ? previous : bufRef.current));
    }, 80);
    return () => clearInterval(timer);
  }, [busy]);

  // Redraw on resize. A width change reprints the whole transcript at the new
  // width, since old lines would wrap into ghosts. A height change only, like
  // the Termux keyboard opening, just re-renders the live area.
  useEffect(() => {
    let timer = null;
    let lastColumns = process.stdout.columns;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const next = {columns: process.stdout.columns, rows: process.stdout.rows};
        if (next.columns !== lastColumns) {
          lastColumns = next.columns;
          process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
          setEpoch(value => value + 1);
        }
        setSize(next);
      }, 120);
    };
    process.stdout.on('resize', onResize);
    return () => {
      clearTimeout(timer);
      process.stdout.off('resize', onResize);
    };
  }, []);

  function shrinkArgs(args) {
    const out = {};
    for (const [key, value] of Object.entries(args || {})) {
      out[key] =
        typeof value === 'string' && value.length > 200
          ? value.slice(0, 200) + '...'
          : value;
    }
    return out;
  }

  function compactItem(item) {
    return {
      id: item.id,
      input: item.input,
      reply: item.reply,
      events: (item.events || []).map(event =>
        event.phase === 'note'
          ? {phase: 'note', text: event.text}
          : {
              phase: event.phase,
              tool: event.tool,
              arguments: shrinkArgs(event.arguments),
              detail: detailOfEvent(event)
            }
      )
    };
  }

  function persist(list) {
    const target = agentRef.current;
    const real = list.filter(item => !item.welcome && item.input);
    if (!target || !real.length) {
      return;
    }
    const problem = saveSession({
      id: sessionRef.current.id,
      created: sessionRef.current.created,
      title: String(real[0].input).replace(/\s+/g, ' ').slice(0, 48),
      meta: metaRef.current,
      messages: target.messages,
      items: real.map(compactItem)
    });
    if (problem) {
      flash(`Chat not saved: ${problem}`);
    }
  }

  // Save after a finished turn lands in items, outside any state updater.
  useEffect(() => {
    if (dirty.current) {
      dirty.current = false;
      persist(items);
    }
  }, [items]);

  function answer(decision) {
    const pending = resolver.current;
    resolver.current = null;
    approvalRef.current = null;
    setApproval(null);
    setShowDetail(false);
    if (!pending) {
      return;
    }
    if (decision === 'session' && pending.key) {
      session.current.add(pending.key);
    }
    pending.resolve(decision !== 'deny');
  }

  const decisions = decisionsFor(approval?.key);

  function moveChoice(step) {
    const count = decisionsFor(approvalRef.current?.key).length;
    choiceRef.current = (choiceRef.current + step + count) % count;
    setChoice(choiceRef.current);
  }

  // Approval card keys. Returns after consuming the key, so nothing typed
  // while the card is open can reach the chat input.
  function handleApprovalKey(ch, key) {
    const options = decisionsFor(approvalRef.current?.key);
    const c = ch.toLowerCase();
    if (key.upArrow) {
      moveChoice(-1);
    } else if (key.downArrow || key.tab) {
      moveChoice(1);
    } else if (key.return) {
      answer(options[choiceRef.current]);
    } else if (key.ctrl && c === 'c') {
      answer('deny');
      interrupt();
    } else if (c === 'y' || c === '1') {
      answer('once');
    } else if ((c === 'a' || c === '2') && options.includes('session')) {
      answer('session');
    } else if (c === 'n' || c === String(options.length) || key.escape) {
      answer('deny');
    } else if (c === 'd') {
      setShowDetail(value => !value);
    }
  }

  // Ctrl+C cancels a running request first. When idle, the first press
  // clears the input or arms quit, and a second press within 2s exits.
  function handleCtrlC() {
    if (Date.now() - quitArmed.current < 2000) {
      interrupt();
      exit();
      return;
    }
    if (busyRef.current) {
      interrupt();
      quitArmed.current = Date.now();
      flash('Stopping. Press Ctrl+C again to quit.');
      return;
    }
    quitArmed.current = Date.now();
    setEditor({text: '', cursor: 0});
    flash('Press Ctrl+C again to quit.');
  }

  function flash(text) {
    setNotice(text);
    setTimeout(() => setNotice(current => (current === text ? '' : current)), 2000);
  }

  function interrupt() {
    interrupted.current = true;
    const target = agentRef.current;
    if (target && typeof target.abort === 'function') {
      target.abort();
    }
  }

  useInput((ch, key) => {
      if (approvalRef.current) {
        handleApprovalKey(ch, key);
        return;
      }

      if (key.ctrl) {
        if (ch === 'c') {
          handleCtrlC();
        } else if (ch === 'u') {
          setEditor({text: '', cursor: 0});
        } else if (ch === 'a') {
          setEditor(e => ({...e, cursor: 0}));
        } else if (ch === 'e') {
          setEditor(e => ({...e, cursor: e.text.length}));
        }
        return;
      }

      if (key.escape) {
        if (busyRef.current) {
          interrupt();
        } else {
          setEditor({text: '', cursor: 0});
          setSelected(0);
        }
        return;
      }

      if (key.return) {
        submit();
        return;
      }

      if (key.upArrow || key.downArrow) {
        if (matches.length) {
          setSelected(value =>
            key.upArrow ? (value + matches.length - 1) % matches.length : (value + 1) % matches.length
          );
        } else if (history.current.length) {
          const list = history.current;
          const next = key.upArrow
            ? Math.min(list.length - 1, histIndex.current + 1)
            : Math.max(-1, histIndex.current - 1);
          histIndex.current = next;
          const text = next < 0 ? '' : list[list.length - 1 - next];
          setEditor({text, cursor: text.length});
        }
        return;
      }

      if (key.tab) {
        if (matches.length) {
          const text = matches[Math.min(selected, matches.length - 1)][0];
          setEditor({text, cursor: text.length});
        }
        return;
      }

      if (key.home) {
        setEditor(e => ({...e, cursor: 0}));
        return;
      }

      if (key.end) {
        setEditor(e => ({...e, cursor: e.text.length}));
        return;
      }

      if (key.leftArrow) {
        setEditor(e => ({...e, cursor: Math.max(0, e.cursor - 1)}));
        return;
      }

      if (key.rightArrow) {
        setEditor(e => ({...e, cursor: Math.min(e.text.length, e.cursor + 1)}));
        return;
      }

      if (key.backspace || key.delete) {
        setEditor(e =>
          e.cursor === 0
            ? e
            : {
                text: e.text.slice(0, e.cursor - 1) + e.text.slice(e.cursor),
                cursor: e.cursor - 1
              }
        );
        setSelected(0);
        return;
      }

      if (key.meta || !ch) {
        return;
      }

      // Text plus one trailing Enter in a single chunk (some phone keyboards,
      // piped input) is typing then submit. A multi line paste is joined
      // into one line and not sent.
      const lines = ch.split(/\r\n|\r|\n/);
      if (lines.length === 2 && lines[1] === '') {
        const typed = editor.text.slice(0, editor.cursor) + lines[0] + editor.text.slice(editor.cursor);
        setEditor({text: typed, cursor: typed.length});
        submit(typed);
        return;
      }

      const clean = ch.replace(/[\r\n]+/g, ' ');
      setEditor(e => ({
        text: e.text.slice(0, e.cursor) + clean + e.text.slice(e.cursor),
        cursor: e.cursor + clean.length
      }));
      setSelected(0);
    });

  async function runCommand(command, arg = '') {
    switch (command) {
      case '/exit':
        exit();
        return;

      case '/clear':
        process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
        if (agent?.clear) agent.clear();
        // new session on clear
        sessionRef.current = {id: newSessionId(), created: Date.now()};
        setItems([WELCOME]);
        setEpoch(value => value + 1);
        return;

      case '/chats': {
        const list = listSessions().slice(0, 12);
        say(
          command,
          list.length
            ? list
                .map(
                  (s, i) =>
                    `${String(i + 1).padStart(2)}. ${s.title} (${ago(s.updated)}, ${s.count} turns${s.source === 'web' ? ', web' : ''})`
                )
                .join('\n') + '\n\nGo back to one with /resume 1'
            : 'No saved chats yet. They save automatically after each reply.'
        );
        return;
      }

      case '/resume': {
        const list = listSessions();
        const pick = /^\d+$/.test(arg)
          ? list[Number(arg) - 1]
          : list.find(s => arg && s.id.startsWith(arg));
        const target = agentRef.current;
        if (!pick) {
          say(command, 'Pick one from /chats, like /resume 1');
          return;
        }
        if (!target) {
          say(command, 'Agent is still starting. Try again in a moment.');
          return;
        }
        const data = loadSession(pick.id);
        if (!data) {
          say(command, 'That chat could not be read.');
          return;
        }
        process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
        target.messages = Array.isArray(data.messages) ? data.messages : [];
        sessionRef.current = {id: data.id, created: data.created || Date.now()};
        setMeta(data.meta || {provider: null, model: null});
        setItems([WELCOME, ...(data.items || [])]);
        setEpoch(value => value + 1);
        return;
      }

      case '/new':
        process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
        if (agent?.clear) agent.clear();
        sessionRef.current = {id: newSessionId(), created: Date.now()};
        setItems([WELCOME]);
        setEpoch(value => value + 1);
        return;

      case '/model': {
        const {listModels} = await import('../../server/ai/router.js');
        const list = listModels();
        const target = agentRef.current;
        if (!target) {
          say(command, 'Agent is still starting. Try again in a moment.');
          return;
        }
        if (!arg) {
          const pinned = target.preferred;
          const rows = list.map((item, i) => {
            const marks = [
              pinned && pinned.provider === item.provider && pinned.model === item.model ? 'first' : null,
              meta.provider === item.provider && meta.model === item.model ? 'last reply' : null
            ].filter(Boolean);
            return `${String(i + 1).padStart(2)}. ${item.provider} ${item.model}${marks.length ? `  (${marks.join(', ')})` : ''}`;
          });
          say(
            command,
            `${rows.join('\n')}\n\nOrder: ${pinned ? `${pinned.provider} first, then the rest` : 'automatic, top to bottom'}.\nPick one with /model 2 or /model groq. /model auto restores the order.`
          );
          return;
        }
        if (arg.toLowerCase() === 'auto') {
          target.preferred = null;
          say(command, 'Back to the automatic order.');
          return;
        }
        const pick = /^\d+$/.test(arg)
          ? list[Number(arg) - 1]
          : list.find(item => item.provider === arg.toLowerCase() || item.model === arg);
        if (!pick) {
          say(command, `No model matches ${arg}. Type /model to see the list.`);
          return;
        }
        target.preferred = pick;
        setMeta({provider: pick.provider, model: pick.model});
        say(command, `Using ${pick.provider} ${pick.model} first. The others stay as fallback.`);
        return;
      }

      case '/skills': {
        const list = listSkills();
        say(
          command,
          list.length
            ? list.map(s => s.name.padEnd(16) + ' ' + s.source + '  ' + s.description).join('\n')
            : 'No skills yet.'
        );
        return;
      }

      case '/help':
        say(
          command,
          'Commands\n' +
            COMMANDS.map(([name, text]) => `${name.padEnd(13)} ${text}`).join('\n') +
            '\n\nKeys\n' +
            KEYS.map(([name, text]) => `${name.padEnd(13)} ${text}`).join('\n')
        );
        return;

      case '/status':
        say(
          command,
          `Agent: ${agent ? 'connected' : 'loading'}\n` +
            `Provider: ${meta.provider || 'auto'}\n` +
            `Model: ${meta.model || 'auto'}\n` +
            `Context: about ${formatTokens(agent?.getContextTokens?.() || 0)} tokens in ${agent?.getContextSize?.() || 0} messages`
        );
        return;

      case '/tools':
      case '/permissions':
        try {
          const module = await import('../../server/tools/index.js');
          const registry = module.tools || {};
          const rows = Object.entries(registry).map(
            ([name, tool]) =>
              `${name.padEnd(16)} ${tool.requiresApproval ? 'approval required' : 'automatic'}`
          );
          let reply = rows.length ? rows.join('\n') : 'No tools registered.';
          if (command === '/permissions') {
            const allowed = [...session.current];
            reply += '\n\nSession approvals:\n' + (allowed.length ? allowed.join('\n') : 'none');
          }
          say(command, reply);
        } catch (error) {
          say(command, `Unable to load tool registry: ${error.message}`);
        }
        return;

      case '/revoke':
        session.current.clear();
        say(command, 'Session approvals cleared.');
        return;

      case '/memory':
        try {
          const module = await import('../../server/ai/profileMemory.js');
          const memories = module.getMemories ? module.getMemories() : [];
          say(command, memories.length ? memories.map(item => `• ${item}`).join('\n') : 'No saved memories yet.');
        } catch (error) {
          say(command, `Unable to read the memory module: ${error.message}`);
        }
        return;

      case '/compact':
        say(
          command,
          `History is trimmed automatically to each provider's budget.\nCurrent context: about ${formatTokens(agent?.getContextTokens?.() || 0)} tokens in ${agent?.getContextSize?.() || 0} messages.`
        );
        return;

      case '/doctor':
        say(
          command,
          `Agent: ${agent ? 'loaded' : 'not loaded'}\n` +
            `Platform: ${platformName}\n` +
            `Provider: ${meta.provider || 'none yet'}\n` +
            `Model: ${meta.model || 'none yet'}\n` +
            `Session approvals: ${session.current.size}`
        );
        return;

      default:
        say(command, `Unknown command: ${command}. Type / for commands.`);
    }
  }

  async function submit(raw = editor.text) {
    let text = raw.trim();

    if (!text || busyRef.current) {
      return;
    }

    const candidates =
      text.startsWith('/') && !text.includes(' ')
        ? COMMANDS.filter(([name]) => name.startsWith(text.toLowerCase()))
        : [];
    if (candidates.length && !COMMANDS.some(([name]) => name === text.toLowerCase())) {
      text = candidates[Math.min(selected, candidates.length - 1)][0];
    }

    history.current.push(text);
    histIndex.current = -1;
    setEditor({text: '', cursor: 0});
    setSelected(0);

    if (text.startsWith('/')) {
      const parts = text.split(/\s+/);
      commandLabel.current = text;
      await runCommand(parts[0].toLowerCase(), parts.slice(1).join(' '));
      return;
    }

    if (!agent) {
      say(
        text,
        loadError
          ? `The agent failed to load, so I cannot answer: ${loadError}. Fix that and restart JOEBOT.`
          : 'Agent is still starting. Try again in a moment.'
      );
      return;
    }

    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    events.current = [];
    interrupted.current = false;
    busyRef.current = true;
    setBusy(true);
    setLive({id, input: text, events: []});

    let reply = '';
    try {
      const result = await agent.ask(text);
      setMeta(previous => ({
        provider: result.provider || previous.provider,
        model: result.model || previous.model
      }));
      reply = result.reply || 'No response returned.';
    } catch (error) {
      reply = `Agent error: ${error.message}`;
    } finally {
      dirty.current = true;
      setItems(previous => [...previous, {id, input: text, events: events.current, reply}]);
      busyRef.current = false;
      bufRef.current = '';
      setStream('');
      setBusy(false);
      setLive(null);
    }
  }

  const tokens = agent?.getContextTokens?.() || 0;
  const status = [
    meta.provider || 'auto',
    meta.model ? (layout.compact ? meta.model.split('/').pop() : meta.model) : null,
    tokens ? `${formatTokens(tokens)} ctx` : null
  ]
    .filter(Boolean)
    .join(layout.compact ? ' ' : ` ${g.sep} `);

  return (
    <LayoutContext.Provider value={layout}>
      <Box flexDirection="column">
        <Static key={epoch} items={items}>
          {item => (
            <Box key={item.id} flexDirection="column">
              {item.welcome ? <Welcome /> : <Message item={item} />}
            </Box>
          )}
        </Static>

        {live ? <Live item={live} paused={Boolean(approval)} text={stream} /> : null}

        {approval ? (
          <ApprovalCard approval={approval} decisions={decisions} choice={choice} showDetail={showDetail} />
        ) : null}

        <PromptBox
          text={editor.text}
          cursor={editor.cursor}
          active={!approval}
          placeholder={busy ? 'Working. Type ahead, esc to stop' : 'Message JOEBOT'}
        />

        {!approval ? <CommandMenu matches={matches} selected={selected} /> : null}

        <Footer status={status} approval={Boolean(approval)} notice={notice} />
      </Box>
    </LayoutContext.Provider>
  );
}

const app = render(<App />, {exitOnCtrlC: false});

// Leave the terminal usable however JOEBOT ends: cooked mode, cursor shown.
function restoreTerminal() {
  try {
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false);
    }
  } catch {}
  process.stdout.write('\x1b[?25h');
}

function crash(error) {
  try {
    app.unmount();
  } catch {}
  restoreTerminal();
  console.error('JOEBOT crashed:', error?.stack || error);
  process.exit(1);
}

process.on('uncaughtException', crash);
process.on('unhandledRejection', crash);

for (const signal of ['SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    app.unmount();
    restoreTerminal();
    process.exit(0);
  });
}

app.waitUntilExit().then(() => {
  restoreTerminal();
  process.exit(0);
});
