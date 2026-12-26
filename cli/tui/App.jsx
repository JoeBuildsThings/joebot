import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Box, Static, useApp, useInput, usePaste, useStdout, render} from 'ink';
import {listSkills} from '../../server/ai/skills.js';
import {ago, listSessions, loadSession, sessionLine, shortPath, worksElsewhere} from '../sessions.js';
import {QUIET_MS, sessionKey, decisionsFor} from '../approvals.js';
import {COMMANDS, KEYS} from '../commands.js';
import {addEvent, closeChecklist, replyText, saveChat} from '../transcript.js';
import {costNote, mcpCommand} from '../mcp.js';
import {closeServers, listServers, onServerChange, startServers} from '../../server/mcp/index.js';
import {checkCommand, listCommands, onCommandEnd} from '../../server/tools/shell.js';
import endpoint from '../../server/config/endpoint.js';
import {g} from './glyphs.js';
import {cleanPaste, continueLine, insert, lineEnd, lineStart, moveLine} from './editor.js';
import {platformName, asciiOnly, dumbTerminal, projectRootProblem} from '../../server/platform.js';

import {
  LayoutContext,
  layoutFor,
  formatTokens,
  Welcome,
  Message,
  Note,
  Live,
  ApprovalCard,
  QuestionCard,
  CommandMenu,
  PromptBox,
  Footer
} from './components.jsx';

const WELCOME = {id: 'welcome', welcome: true};
const NO_MODEL = {provider: null, model: null};
// Only a single word is still a command being typed.
const typingCommand = text => /^\/\S*$/.test(text);

const CLEAR_SCREEN = '\x1b[2J\x1b[3J\x1b[H';

// An old chat as the transcript shows it, with a line that names it.
const reopened = session => [
  WELCOME,
  ...session.items,
  {id: `opened_${session.number}`, note: `Chat ${session.number}, last used ${ago(session.updated)}.`}
];

// saved is a chat to carry on with. chat is the one being written, which the
// caller reads on exit to say how to open it again.
function App({saved, chat, quietMs}) {
  const {exit} = useApp();
  const {stdout} = useStdout();

  const [items, setItems] = useState(() => (saved ? reopened(saved) : [WELCOME]));
  const [epoch, setEpoch] = useState(0);
  const [size, setSize] = useState({columns: stdout.columns, rows: stdout.rows});
  const layout = useMemo(() => layoutFor(size.columns, size.rows), [size]);
  const [live, setLive] = useState(null);
  const [agent, setAgent] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [meta, setMeta] = useState(saved?.meta || NO_MODEL);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const liveRef = useRef(null);
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const [editor, setEditor] = useState({text: '', cursor: 0});
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [notice, setNotice] = useState('');
  const quitArmed = useRef(0);
  const [stream, setStream] = useState('');
  const [approval, setApproval] = useState(null);
  const [question, setQuestion] = useState(null);
  const [running, setRunning] = useState(0);
  const [choice, setChoice] = useState(0);
  const [showDetail, setShowDetail] = useState(false);

  const resolver = useRef(null);
  // The open approval, set synchronously so keypresses route correctly even
  // before React re-renders. choiceRef mirrors choice for the same reason.
  const approvalRef = useRef(null);
  const choiceRef = useRef(0);
  // The open question, with resolve to answer it. Kept in a ref for the same
  // reason as the approval.
  const questionRef = useRef(null);
  // When a card opened, when a key last came, and whether the keys are an
  // answer to it by now.
  const openedAt = useRef(0);
  const keyAt = useRef(0);
  const answering = useRef(false);
  const bufRef = useRef('');
  const events = useRef([]);
  const session = useRef(new Set());
  const history = useRef([]);
  const histIndex = useRef(-1);
  const busyRef = useRef(false);
  const interrupted = useRef(false);
  const agentRef = useRef(null);
  const dirty = useRef(false);

  const matches = useMemo(
    () =>
      typingCommand(editor.text)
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

  const countRunning = () => setRunning(listCommands().filter(command => command.running).length);

  // A command in the background can end at any moment. The person sees it, and
  // the model hears of it with the next message.
  useEffect(
    () =>
      onCommandEnd(({id, command, exitCode, told}) => {
        countRunning();
        if (told) {
          return;
        }
        const name = command.replace(/\s+/g, ' ').slice(0, 80);
        tell(`Command ${id} ended with exit code ${exitCode}: ${name}`);
        agentRef.current?.note(`Command ${id} in the background (${name}) ended with exit code ${exitCode}. check_command shows what it printed.`);
      }),
    []
  );

  // Keys that come while a word is being typed belong to the message. After a
  // pause they answer the card that is open, until it closes.
  function isAnswer() {
    const now = Date.now();
    answering.current ||= now - Math.max(openedAt.current, keyAt.current) >= quietMs;
    keyAt.current = now;
    return answering.current;
  }

  function opened() {
    openedAt.current = Date.now();
    answering.current = false;
  }

  // Shows an approval card and returns once, session or deny. Without a key
  // there is no yes for the session.
  function showCard(request, key) {
    return new Promise(resolve => {
      opened();
      resolver.current = {resolve};
      approvalRef.current = {...request, key};
      choiceRef.current = 0;
      setChoice(0);
      setShowDetail(false);
      setApproval({...request, key});
    });
  }

  function tell(note) {
    setItems(previous => [...previous, {id: `note_${Date.now()}_${Math.random()}`, note}]);
  }

  // MCP servers start beside the chat, and only what needs the user is said.
  useEffect(() => {
    const told = new Set();
    const forget = onServerChange(server => {
      const note = server.state === 'failed' ? `MCP server ${server.name}: ${server.problem}` : server.state === 'on' ? costNote(server) : null;
      if (note && !told.has(note)) {
        told.add(note);
        tell(note);
      }
    });
    startServers()
      .then(() => {
        const waiting = listServers().filter(server => server.state === 'waiting').map(server => server.name);
        if (waiting.length) {
          tell(
            `.mcp.json here names ${waiting.length === 1 ? 'an MCP server that has not run' : 'MCP servers that have not run'}: ${waiting.join(', ')}. ` +
              `/mcp start ${waiting[0]} shows what it would run, and asks.`
          );
        }
      })
      .catch(error => tell(`MCP servers could not be started: ${error.message}`));
    return forget;
  }, []);

  // Shows a question and returns the answer, or null when it is closed.
  function ask(request) {
    return new Promise(resolve => {
      opened();
      questionRef.current = {...request, resolve};
      choiceRef.current = 0;
      setChoice(0);
      setQuestion(request);
    });
  }

  function answerQuestion(answer) {
    const open = questionRef.current;
    questionRef.current = null;
    setQuestion(null);
    setEditor({text: '', cursor: 0});
    open?.resolve(answer);
  }

  // The prompt stays open for an answer of your own, so once something is
  // typed there, every key but Esc belongs to it. Returns true for a key that
  // was meant for the question.
  function handleQuestionKey(ch, key) {
    const {options, numbered = true} = questionRef.current;
    const typed = Boolean(editor.text);
    const move = step => {
      choiceRef.current = (choiceRef.current + step + options.length) % options.length;
      setChoice(choiceRef.current);
    };
    if (key.ctrl && ch === 'c') {
      answerQuestion(null);
      interrupt();
    } else if (key.escape) {
      if (typed) {
        setEditor({text: '', cursor: 0});
      } else {
        answerQuestion(null);
      }
    } else if (typed || !options.length) {
      return false;
    } else if (key.upArrow) {
      move(-1);
    } else if (key.downArrow || key.tab) {
      move(1);
    } else if (key.return) {
      answerQuestion(options[choiceRef.current]);
    } else if (numbered && /^[1-9]$/.test(ch) && options[ch - 1]) {
      answerQuestion(options[ch - 1]);
    } else {
      return false;
    }
    return true;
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
            let list = events.current;

            if (event.phase === 'requested' && bufRef.current.trim()) {
              list = addEvent(list, {phase: 'note', text: bufRef.current.trim()});
              bufRef.current = '';
              setStream('');
            }

            list = addEvent(list, event);
            events.current = list;
            countRunning();
            setLive(previous => (previous ? {...previous, events: list} : previous));
          },

          onText(chunk) {
            bufRef.current += chunk;
          },

          onReset() {
            bufRef.current = '';
          },

          askUser: ask,
          onProgress: () => persist({...liveRef.current, events: events.current}),

          async approveTool(request) {
            const key = sessionKey(request);
            if (key && session.current.has(key)) {
              return true;
            }
            const decision = await showCard(request, key);
            if (decision === 'session' && key) {
              session.current.add(key);
            }
            return decision !== 'deny';
          }
        });

        instance.messages = saved?.messages || [];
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
    let lastColumns = stdout.columns;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const next = {columns: stdout.columns, rows: stdout.rows};
        if (next.columns !== lastColumns) {
          lastColumns = next.columns;
          stdout.write(CLEAR_SCREEN);
          setEpoch(value => value + 1);
        }
        setSize(next);
      }, 120);
    };
    stdout.on('resize', onResize);
    return () => {
      clearTimeout(timer);
      stdout.off('resize', onResize);
    };
  }, []);

  // live is the message still being worked on.
  function persist(live = null) {
    const {problem, forkedFrom} = saveChat(chat, {items: itemsRef.current, live, messages: agentRef.current?.messages, meta: metaRef.current});
    if (problem) {
      flash(`Chat not saved: ${problem}`);
    } else if (forkedFrom) {
      tell(`Chat ${forkedFrom} is open in another window and changed there, so from here on this one is chat ${chat.number}.`);
    }
  }

  // Clears the screen and shows this chat instead, or an empty one.
  function show(session = null) {
    stdout.write(CLEAR_SCREEN);
    agentRef.current?.clear();
    if (session && agentRef.current) {
      agentRef.current.messages = session.messages;
    }
    Object.assign(chat, {number: session?.number, updated: session?.updated, created: session?.created || Date.now()});
    if (session) {
      setMeta(session.meta || NO_MODEL);
    }
    setItems(session ? reopened(session) : [WELCOME]);
    setEpoch(value => value + 1);
  }

  // Save after a finished turn lands in items, outside any state updater.
  useEffect(() => {
    if (dirty.current) {
      dirty.current = false;
      persist();
    }
  }, [items]);

  function answer(decision) {
    const pending = resolver.current;
    resolver.current = null;
    approvalRef.current = null;
    setApproval(null);
    setShowDetail(false);
    pending?.resolve(decision);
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
    if (key.escape) {
      answer('deny');
    } else if (key.ctrl && c === 'c') {
      answer('deny');
      interrupt();
    } else if (key.ctrl || key.meta) {
      return;
    } else if (key.upArrow) {
      moveChoice(-1);
    } else if (key.downArrow || key.tab) {
      moveChoice(1);
    } else if (key.return) {
      answer(options[choiceRef.current]);
    } else if (c === 'y' || c === '1') {
      answer('once');
    } else if ((c === 'a' || c === '2') && options.includes('session')) {
      answer('session');
    } else if (c === 'n' || c === String(options.length)) {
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

  function flash(text, ms = 2000) {
    setNotice(text);
    setTimeout(() => setNotice(current => (current === text ? '' : current)), ms).unref();
  }

  function interrupt() {
    interrupted.current = true;
    const target = agentRef.current;
    if (target && typeof target.abort === 'function') {
      target.abort();
    }
  }

  useInput((ch, key) => {
      const answers = isAnswer() || key.escape || (key.ctrl && ch === 'c');
      if (approvalRef.current && answers) {
        handleApprovalKey(ch, key);
        return;
      }
      if (questionRef.current && answers && handleQuestionKey(ch, key)) {
        return;
      }
      if (!answers && (approvalRef.current || questionRef.current)) {
        flash('Typed into your message. Pause, then answer.', 3000);
        if (key.return) {
          return;
        }
      }

      if (key.ctrl) {
        if (ch === 'c') {
          handleCtrlC();
        } else if (ch === 'u') {
          setEditor({text: '', cursor: 0});
        } else if (ch === 'a') {
          setEditor(lineStart);
        } else if (ch === 'e') {
          setEditor(lineEnd);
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
        const next = key.meta || key.shift ? insert(editor, '\n') : continueLine(editor);
        if (next) {
          setEditor(next);
        } else {
          submit();
        }
        return;
      }

      if (key.upArrow || key.downArrow) {
        if (matches.length) {
          setSelected(value =>
            key.upArrow ? (value + matches.length - 1) % matches.length : (value + 1) % matches.length
          );
          return;
        }
        // Inside a longer message the arrows move the cursor first.
        const moved = moveLine(editor, key.upArrow ? -1 : 1);
        if (moved) {
          setEditor(moved);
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
        setEditor(lineStart);
        return;
      }

      if (key.end) {
        setEditor(lineEnd);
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
      // piped input) is typing then submit. More lines than that are a paste
      // from a terminal that does not mark pastes, so nothing is sent.
      const typed = cleanPaste(ch);
      if (typed.endsWith('\n') && typed.indexOf('\n') === typed.length - 1) {
        const next = insert(editor, typed.slice(0, -1));
        const longer = continueLine(next);
        setEditor(longer || next);
        if (!longer) {
          submit(next.text);
        }
        return;
      }

      setEditor(e => insert(e, typed));
      setSelected(0);
    });

  // A paste is never sent by itself, whatever it ends with.
  usePaste(text => {
    if (approvalRef.current) {
      return;
    }
    const pasted = cleanPaste(text);
    setEditor(e => insert(e, pasted.includes('\n') ? pasted.replace(/\n+$/, '') : pasted));
    setSelected(0);
  });

  function setPlanMode(on) {
    if (agentRef.current) {
      agentRef.current.planMode = on;
    }
    setPlanning(on);
  }

  async function runCommand(command, arg = '') {
    switch (command) {
      case '/plan':
        if (!agentRef.current) {
          say(command, 'Still starting up. Try again in a second.');
          return;
        }
        if (['on', 'off'].includes(arg.toLowerCase()) || !arg) {
          const on = arg ? arg.toLowerCase() === 'on' : !agentRef.current.planMode;
          setPlanMode(on);
          say(command, on ? 'Plan mode is on. I will look and propose, and change nothing. /go carries a plan out, /plan turns this off.' : 'Plan mode is off.');
          return;
        }
        setPlanMode(true);
        await send(arg, {shown: `${command} ${arg}`, said: arg});
        return;

      case '/go': {
        const target = agentRef.current;
        if (!target?.planMode || target.messages.at(-1)?.role !== 'assistant') {
          say(command, 'There is no plan to carry out yet. Start one with /plan and what you want done.');
          return;
        }
        setPlanMode(false);
        await send(`Plan mode is off. Carry out the plan above now.${arg ? ` Also: ${arg}` : ''}`, {shown: arg ? `${command} ${arg}` : command, said: ''});
        return;
      }

      case '/undo': {
        try {
          const {undoLastChange} = await import('../../server/tools/filesystem.js');
          const result = await undoLastChange({force: arg.toLowerCase() === 'force'});
          if (result.status === 'nothing') {
            say(command, 'There is no file change to undo in this folder. Changes made by commands are not covered.');
          } else if (result.status === 'conflict') {
            say(command, `Nothing was undone, because this changed again since:\n${result.files.map(file => `${g.bullet} ${file}`).join('\n')}\n\n/undo force puts the old version back anyway.`);
          } else {
            const names = result.files.map(file => `${file.path} ${file.removed ? '(new file, removed)' : '(put back)'}`);
            agentRef.current?.note(`The user undid your last file changes: ${names.join(', ')}. Read a file again before changing it.`);
            say(command, `Undone:\n${names.map(name => `${g.bullet} ${name}`).join('\n')}\n\nType /undo again to go one step further back.`);
          }
        } catch (error) {
          say(command, `Could not undo: ${error.message}`);
        }
        return;
      }

      case '/review': {
        try {
          const {reviewRequest} = await import('../review.js');
          const request = await reviewRequest(arg);
          if (!request) {
            say(command, 'Nothing to review. There are no uncommitted changes here.');
            return;
          }
          await send(request, {shown: arg ? `${command} ${arg}` : command, said: '', readOnly: true});
        } catch (error) {
          say(command, `Could not start the review: ${error.message}`);
        }
        return;
      }

      case '/exit':
        exit();
        return;

      case '/new':
      case '/clear':
        show();
        return;

      case '/chats': {
        const list = listSessions(12);
        say(
          command,
          list.length
            ? `${list.map(sessionLine).join('\n')}\n\nReopen one with /resume and its number.`
            : 'No saved chats yet. Each one saves by itself as you go.'
        );
        return;
      }

      case '/running': {
        const [, stop] = arg.match(/^stop\s+(\d+)$/i) || [];
        if (stop) {
          try {
            await checkCommand({id: stop, stop: true});
            countRunning();
            agentRef.current?.note(`The user stopped command ${stop} in the background.`);
            say(command, `Stopped command ${stop}.`);
          } catch (error) {
            say(command, error.message);
          }
          return;
        }
        const list = listCommands();
        say(
          command,
          list.length
            ? `${list.map(item => `${item.id}. ${item.command} (${item.running ? `${item.seconds}s` : 'ended'})`).join('\n')}\n\nEnd one with /running stop and its number. All of them end when you quit.`
            : 'No command is running in the background.'
        );
        return;
      }

      case '/resume': {
        if (!arg) {
          const list = listSessions(8);
          if (!list.length) {
            say(command, 'No saved chats yet. Each one saves by itself as you go.');
            return;
          }
          const lines = list.map(sessionLine);
          const choosing = ask({question: 'Which chat?', options: lines, numbered: false, own: 'Or type a chat number'});
          // The user opened this list, so the next key is meant for it.
          answering.current = true;
          const answer = await choosing;
          if (!answer) {
            return;
          }
          arg = String(list[lines.indexOf(answer)]?.number ?? answer);
        }
        if (!/^\d+$/.test(arg)) {
          say(command, `${arg} is not a chat number. /chats lists them.`);
          return;
        }
        if (!agentRef.current) {
          say(command, 'Still starting up. Try again in a second.');
          return;
        }
        const session = loadSession(arg);
        if (!session) {
          say(command, `There is no chat ${arg}. /chats lists the ones you have.`);
          return;
        }
        if (worksElsewhere(session)) {
          say(command, `Chat ${session.number} works in ${shortPath(session.folder)}. Quit, then open it there with:\njoebot --session ${session.number}`);
          return;
        }
        show(session);
        return;
      }

      case '/model': {
        const {listModels} = await import('../../server/ai/router.js');
        const list = listModels();
        const target = agentRef.current;
        if (!target) {
          say(command, 'Still starting up. Try again in a second.');
          return;
        }
        if (!arg) {
          const pinned = target.preferred;
          const order = pinned ? [pinned, ...list.filter(item => item.model !== pinned.model)] : list;
          const rows = order.map((item, i) => {
            const mark = meta.model === item.model ? '  (answered last)' : '';
            return `${String(i + 1).padStart(2)}. ${item.model}${mark}`;
          });
          say(
            command,
            `Models on ${endpoint.name}, tried top to bottom:\n${rows.join('\n')}\n\n` +
              'Put one first with /model 2. Restore the default order with /model auto.\n' +
              'Change the service, key or models with joebot --setup.'
          );
          return;
        }
        if (arg.toLowerCase() === 'auto') {
          target.preferred = null;
          say(command, 'Default model order restored.');
          return;
        }
        const pick = /^\d+$/.test(arg) ? list[Number(arg) - 1] : list.find(item => item.model === arg);
        if (!pick) {
          say(command, `No model matches "${arg}". Type /model to see the list.`);
          return;
        }
        target.preferred = pick;
        setMeta({provider: pick.provider, model: pick.model});
        say(command, `${pick.model} now goes first. The others stay as fallbacks.`);
        return;
      }

      case '/usage': {
        try {
          const {quota} = await import('../../server/ai/router.js');
          const daily = await quota({signal: AbortSignal.timeout(15000)});
          if (daily?.unsupported) {
            say(command, `JOEBOT can only read usage from OpenRouter. Check your ${daily.name} account for yours.`);
            return;
          }
          say(
            command,
            daily
              ? `Free requests today: ${daily.used} used, ${daily.remaining} left of ${daily.limit}.\n` +
                  'The count resets at 00:00 UTC. Each step of a task, including every tool call, uses one request.'
              : 'OpenRouter does not apply the free daily limit to this key.'
          );
        } catch (error) {
          say(command, `Could not check usage: ${error.message}`);
        }
        return;
      }

      case '/skills': {
        const list = listSkills();
        say(
          command,
          list.length
            ? list.map(s => s.name.padEnd(16) + ' ' + s.source + '  ' + s.description).join('\n')
            : 'No skills installed. Ask JOEBOT to save one, or add a .md file to the skills folder.'
        );
        return;
      }

      case '/help':
        say(
          command,
          '**Commands**\n' +
            COMMANDS.map(([name, text]) => `\`${name}\` ${text}`).join('\n') +
            '\n\n**Keys**\n' +
            KEYS.map(([name, text]) => `\`${name}\` ${text}`).join('\n')
        );
        return;

      case '/status':
        say(
          command,
          `Chat: ${chat.number || 'none yet, it gets a number with your first message'}\n` +
            `Model: ${meta.model || 'none yet, send a message first'}\n` +
            `Service: ${endpoint.name}${endpoint.openrouter && !endpoint.allowPaid ? ', free models only' : ''}\n` +
            `Context: about ${formatTokens(agent?.getContextTokens?.() || 0)} tokens in ${agent?.getContextSize?.() || 0} messages. Older turns are trimmed automatically.`
        );
        return;

      case '/tools':
      case '/permissions':
        try {
          const module = await import('../../server/tools/index.js');
          const registry = module.tools || {};
          const rows = Object.entries(registry).map(
            ([name, tool]) =>
              `${name.padEnd(16)} ${tool.asks || (tool.requiresApproval ? 'asks first' : 'runs without asking')}`
          );
          rows.push(...listServers().filter(server => server.state === 'on').map(server => `${server.name.padEnd(16)} ${server.count} tools over MCP, each asks first`));
          let reply = rows.join('\n');
          if (command === '/permissions') {
            const allowed = [...session.current];
            reply += '\n\nApproved for this session:\n' + (allowed.length ? allowed.join('\n') : 'nothing yet');
          }
          say(command, reply);
        } catch (error) {
          say(command, `Could not load the tool list: ${error.message}`);
        }
        return;

      case '/mcp':
        try {
          say(
            command,
            await mcpCommand(arg, {
              confirm: request => showCard(request, 'folder'),
              onStart: name => flash(`Starting ${name}. The first time can take a minute.`, 60000)
            })
          );
        } catch (error) {
          say(command, error.message);
        }
        setNotice('');
        return;

      case '/revoke':
        session.current.clear();
        say(command, 'Session approvals cleared. Every tool will ask again.');
        return;

      case '/memory':
        try {
          const {memoryCommand} = await import('../memory.js');
          say(arg ? `${command} ${arg}` : command, memoryCommand(arg));
        } catch (error) {
          say(command, `Could not use memory: ${error.message}`);
        }
        return;

      case '/doctor': {
        const has = name => Boolean(process.env[name]);
        const cols = stdout.columns || 0;
        const rows = stdout.rows || 0;
        say(
          command,
          [
            `Node: ${process.versions.node}, on ${platformName}`,
            `Model service: ${endpoint.name}${endpoint.base ? `, ${endpoint.base}` : ''}`,
            endpoint.problem
              ? `Model setup: not ready. ${endpoint.problem}`
              : `Model setup: ready, ${endpoint.key ? `${endpoint.keyName} is set` : 'no key needed for a local server'}`,
            has('TAVILY_API_KEY') ? 'Web search: on' : 'Web search: off. Add TAVILY_API_KEY to .env to turn it on.',
            projectRootProblem ? `File tools: off. ${projectRootProblem}` : `File tools: on, limited to ${process.cwd()}`,
            `Terminal: ${cols} by ${rows}, ${dumbTerminal ? 'dumb' : process.env.NO_COLOR ? 'no colour' : 'colour'}, ${asciiOnly ? 'ASCII' : 'Unicode'}`,
            `Approvals this session: ${session.current.size}`
          ].join('\n')
        );
        return;
      }

      default:
        say(command, `Unknown command ${command}. Type /help to see every command.`);
    }
  }

  async function submit(raw = editor.text) {
    let text = raw.trim();

    if (text && questionRef.current) {
      answerQuestion(text);
      return;
    }
    if (!text || busyRef.current) {
      return;
    }

    const candidates =
      typingCommand(text)
        ? COMMANDS.filter(([name]) => name.startsWith(text.toLowerCase()))
        : [];
    if (candidates.length && !COMMANDS.some(([name]) => name === text.toLowerCase())) {
      text = candidates[Math.min(selected, candidates.length - 1)][0];
    }

    history.current.push(text);
    histIndex.current = -1;
    setEditor({text: '', cursor: 0});
    setSelected(0);

    // A pasted path or stack trace can start with a slash too.
    const [first] = text.split(/\s/, 1);
    if (/^\/[^/\\.]*$/.test(first)) {
      commandLabel.current = text;
      await runCommand(first.toLowerCase(), text.slice(first.length).trim());
      return;
    }

    await send(text);
  }

  // shown is what the transcript prints, and said is what a web search uses,
  // when the model gets more than what was typed.
  async function send(text, {shown = text, said = text, readOnly = false} = {}) {
    if (!agent) {
      say(
        shown,
        loadError
          ? `JOEBOT could not start its agent: ${loadError}. Fix that, then restart JOEBOT.`
          : 'Still starting up. Try again in a second.'
      );
      return;
    }

    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    events.current = [];
    interrupted.current = false;
    busyRef.current = true;
    setBusy(true);
    liveRef.current = {id, input: shown};
    setLive({id, input: shown, events: []});

    let reply = '';
    try {
      const result = await agent.ask(text, {readOnly, said});
      setMeta(previous => ({
        provider: result.provider || previous.provider,
        model: result.model || previous.model
      }));
      reply = replyText(result);
      events.current = closeChecklist(events.current, result);
    } catch (error) {
      reply = error.name === 'AbortError' ? 'Stopped.' : `Could not finish: ${error.message}`;
    } finally {
      dirty.current = true;
      setItems(previous => [...previous, {id, input: shown, events: events.current, reply}]);
      busyRef.current = false;
      bufRef.current = '';
      setStream('');
      setBusy(false);
      setLive(null);
    }
  }

  const tokens = agent?.getContextTokens?.() || 0;
  const status = [
    meta.model ? (layout.compact ? meta.model.split('/').pop() : meta.model) : endpoint.name,
    tokens ? `${formatTokens(tokens)} ctx` : null,
    planning ? (layout.compact ? 'plan' : 'plan mode') : null,
    running ? `${running} running` : null
  ]
    .filter(Boolean)
    .join(layout.compact ? ' ' : ` ${g.sep} `);

  return (
    <LayoutContext.Provider value={layout}>
      <Box flexDirection="column">
        <Static key={epoch} items={items}>
          {item => (
            <Box key={item.id} flexDirection="column">
              {item.welcome ? <Welcome /> : item.note ? <Note text={item.note} /> : <Message item={item} />}
            </Box>
          )}
        </Static>

        {live ? <Live item={live} paused={Boolean(approval || question)} text={stream} /> : null}

        {approval ? (
          <ApprovalCard approval={approval} decisions={decisions} choice={choice} showDetail={showDetail} />
        ) : null}

        {question ? <QuestionCard {...question} choice={choice} /> : null}

        <PromptBox
          status={status}
          text={editor.text}
          cursor={editor.cursor}
          active={!approval}
          tight={busy || Boolean(approval)}
          placeholder={
            approval
              ? 'Answer the question above first'
              : question
                ? question.own || 'Or type your own answer'
                : busy
                  ? 'Working. Type ahead, or press Esc to stop'
                  : 'Message JOEBOT'
          }
        />

        {matches.length && !approval && !notice ? (
          <CommandMenu matches={matches} selected={selected} />
        ) : (
          <Footer kind={approval ? 'approval' : question ? 'question' : 'chat'} notice={notice} />
        )}
      </Box>
    </LayoutContext.Provider>
  );
}

// Puts the screen up. Tests pass a pretend terminal in streams.
export function draw(saved = null, {quietMs = QUIET_MS, ...streams} = {}) {
  const chat = {number: saved?.number, updated: saved?.updated, created: saved?.created || Date.now()};
  return {chat, app: render(<App saved={saved} chat={chat} quietMs={quietMs} />, {exitOnCtrlC: false, ...streams})};
}

export async function run(saved) {
  const {app, chat} = draw(saved);

  // Leave the terminal usable however JOEBOT ends: cooked mode, cursor shown.
  const restoreTerminal = () => {
    try {
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(false);
      }
    } catch {}
    process.stdout.write('\x1b[?25h');
  };
  const sayHowToReturn = () => {
    if (chat.number) {
      console.log(`To carry on with this chat: joebot --session ${chat.number}`);
    }
  };
  const crash = error => {
    try {
      app.unmount();
    } catch {}
    restoreTerminal();
    console.error('JOEBOT crashed:', error?.stack || error);
    sayHowToReturn();
    process.exit(1);
  };

  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);
  for (const signal of ['SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      app.unmount();
      restoreTerminal();
      process.exit(0);
    });
  }

  await app.waitUntilExit();
  restoreTerminal();
  sayHowToReturn();
  // Servers get a moment to finish, and are ended if they do not.
  await Promise.race([closeServers(), new Promise(resolve => setTimeout(resolve, 1500))]);
  process.exit(0);
}
