// Where JOEBOT sends its model requests. Any service that speaks the OpenAI
// chat completions format works: set JOEBOT_BASE_URL, JOEBOT_API_KEY and
// JOEBOT_MODEL. With no JOEBOT_BASE_URL it uses OpenRouter.
const OPENROUTER = 'https://openrouter.ai/api/v1';

const KNOWN = [
  ['openrouter.ai', 'OpenRouter'],
  ['api.openai.com', 'OpenAI'],
  ['api.groq.com', 'Groq'],
  ['generativelanguage.googleapis.com', 'Google Gemini'],
  ['api.anthropic.com', 'Anthropic'],
  ['api.mistral.ai', 'Mistral'],
  ['api.deepseek.com', 'DeepSeek'],
  ['api.x.ai', 'xAI'],
  ['api.together.xyz', 'Together AI'],
  ['api.cerebras.ai', 'Cerebras']
];
const LOCAL_PORTS = {11434: 'Ollama', 1234: 'LM Studio', 8000: 'vLLM'};

// This machine, or a private network address that never crosses the internet.
export function isLocalHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1') {
    return true;
  }
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every(part => /^\d{1,3}$/.test(part))) {
    return false;
  }
  const [a, b] = parts.map(Number);
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function nameFor(url) {
  const known = KNOWN.find(([host]) => url.hostname === host);
  if (known) {
    return known[1];
  }
  return (isLocalHost(url.hostname) && LOCAL_PORTS[url.port]) || url.host;
}

function clean(value) {
  return String(value || '').trim();
}

// Never throws: a bad setting comes back as problem, a sentence for the user,
// so the interface still opens and can say what to fix.
export function readEndpoint(env = process.env) {
  const typed = clean(env.JOEBOT_BASE_URL);
  const fail = problem => ({
    name: 'Custom endpoint',
    base: null,
    key: '',
    keyName: 'JOEBOT_API_KEY',
    openrouter: false,
    local: false,
    allowPaid: false,
    problem
  });

  let url;
  try {
    url = new URL(typed || OPENROUTER);
  } catch {
    return fail('JOEBOT_BASE_URL is not a valid address. Use a full one, like https://api.openai.com/v1.');
  }
  if (!['https:', 'http:'].includes(url.protocol)) {
    return fail('JOEBOT_BASE_URL must start with https:// or http://.');
  }
  if (url.username || url.password) {
    return fail('Take the user name and password out of JOEBOT_BASE_URL and put the key in JOEBOT_API_KEY.');
  }

  const local = isLocalHost(url.hostname);
  if (url.protocol === 'http:' && !local) {
    return fail('JOEBOT_BASE_URL must use https://, because plain http would send your key and chats unprotected. Plain http is only allowed for a server on your own machine or network.');
  }

  // People often paste the full chat address, so accept that too.
  const path = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  const openrouter = url.hostname === 'openrouter.ai';
  const own = clean(env.JOEBOT_API_KEY);
  // An OpenRouter key is only ever sent to OpenRouter.
  const key = own || (openrouter ? clean(env.OPENROUTER_API_KEY) : '');
  const name = nameFor(url);
  const keyName = openrouter && !own ? 'OPENROUTER_API_KEY' : 'JOEBOT_API_KEY';

  let problem = null;
  if (!key && !local) {
    problem = openrouter
      ? 'No API key is set. Run npm run setup in the joebot folder, or add OPENROUTER_API_KEY to .env, then restart JOEBOT.'
      : `No API key is set for ${name}. Run npm run setup in the joebot folder, or add JOEBOT_API_KEY to .env, then restart JOEBOT.`;
  } else if (!openrouter && !clean(env.JOEBOT_MODEL)) {
    problem = `No model is set for ${name}. Run npm run setup in the joebot folder, or add JOEBOT_MODEL to .env, then restart JOEBOT.`;
  }

  return {
    name,
    base: url.origin + path,
    key,
    keyName,
    openrouter,
    local,
    allowPaid: /^(1|true|yes)$/i.test(clean(env.JOEBOT_ALLOW_PAID)),
    problem
  };
}

export default readEndpoint();
