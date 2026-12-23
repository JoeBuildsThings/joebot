import './nodecheck.js';
import './env.js';
import {platformName} from './platform.js';
import {setLastUserText} from './tools/exactquery.js';

import express from 'express';
import path from 'path';
import {fileURLToPath} from 'url';

import {generate, listModels} from './ai/router.js';

import {
  createConversation,
  getConversation,
  listConversations,
  addMessage,
  renameConversation,
  deleteConversation
} from './conversations/manager.js';

import {
  getMemories,
  removeMemory,
  clearMemories
} from './ai/memory.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

const PORT = 8765;
const HOST = '127.0.0.1';

// Only answer requests addressed to this machine by name. A web page using
// DNS rebinding would arrive with its own Host header and is refused.
app.use((req, res, next) => {
  const port = req.socket.localPort;
  const allowed = [`${HOST}:${port}`, `localhost:${port}`];
  if (!allowed.includes(String(req.headers.host || '').toLowerCase())) {
    return res.status(403).json({error: 'Host not allowed'});
  }
  // Browsers name the page a request comes from. Another website open in the
  // same browser can send simple requests here, so only this page may.
  if (req.headers.origin && !allowed.some(own => req.headers.origin === `http://${own}`)) {
    return res.status(403).json({error: 'Origin not allowed'});
  }
  next();
});

app.use(express.json({limit: '1mb'}));
app.use(express.static(path.join(__dirname, '../public')));

app.get('/api/status', (req, res) => {
  res.json({
    name: 'JOEBOT',
    status: 'online',
    runtime: platformName,
    providers: listModels(),
    memory: {
      enabled: true,
      count: getMemories().length
    }
  });
});

app.get('/api/chats', (req, res) => {
  res.json(listConversations());
});

app.post('/api/chats', (req, res) => {
  const firstMessage =
    typeof req.body?.message === 'string' ? req.body.message : '';

  const chat = createConversation(firstMessage);

  res.status(201).json(chat);
});

app.get('/api/chats/:id', (req, res) => {
  const chat = getConversation(req.params.id);

  if (!chat) {
    return res.status(404).json({error: 'Chat not found'});
  }

  res.json(chat);
});

app.patch('/api/chats/:id', (req, res) => {
  const title =
    typeof req.body?.title === 'string' ? req.body.title.trim() : '';

  if (!title) {
    return res.status(400).json({error: 'Title is required'});
  }

  if (!getConversation(req.params.id)) {
    return res.status(404).json({error: 'Chat not found'});
  }

  res.json(renameConversation(req.params.id, title));
});

app.delete('/api/chats/:id', (req, res) => {
  const deleted = deleteConversation(req.params.id);

  if (!deleted) {
    return res.status(404).json({error: 'Chat not found'});
  }

  res.json({success: true});
});

app.post('/api/chats/:id/messages', async (req, res) => {
  try {
    const chat = getConversation(req.params.id);

    if (!chat) {
      return res.status(404).json({error: 'Chat not found'});
    }

    const message =
      typeof req.body?.message === 'string' ? req.body.message.trim() : '';

    if (!message) {
      return res.status(400).json({error: 'Message is required'});
    }

    setLastUserText(message);

    const messages = [
      ...chat.messages.map(item => ({
        role: item.role,
        content: item.content
      })),
      {role: 'user', content: message}
    ];

    const result = await generate({messages, projectMemory: false});

    addMessage(req.params.id, 'user', message);
    addMessage(req.params.id, 'assistant', result.reply);

    const updatedChat = getConversation(req.params.id);

    res.json({
      chat: updatedChat,
      reply: result.reply,
      provider: result.provider,
      model: result.model
    });
  } catch (error) {
    console.error('[JOEBOT] Chat error:', error.message);

    // Model failure messages are written for the user and carry no secrets.
    if (error.code === 'MODEL_FAILED') {
      return res.status(error.status === 429 ? 429 : 503).json({error: error.message});
    }

    res.status(500).json({error: 'JOEBOT could not answer. Check the terminal running the server for details.'});
  }
});

// The page is not in a project, so it shows only what is true everywhere.
app.get('/api/memory', (req, res) => {
  res.json({memories: getMemories()});
});

app.delete('/api/memory', (req, res) => {
  clearMemories();
  res.json({success: true});
});

app.delete('/api/memory/:index', (req, res) => {
  const index = Number(req.params.index);
  const memories = getMemories();

  if (!Number.isInteger(index) || index < 0 || index >= memories.length) {
    return res.status(404).json({error: 'Memory not found'});
  }

  removeMemory(memories[index], 'everywhere');
  res.json({success: true});
});

export default app;

// Listen only when run directly (npm start), so tests can import the app.
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  app.listen(PORT, HOST, () => {
    console.log(`[JOEBOT] Online at http://${HOST}:${PORT}`);
  });
}
