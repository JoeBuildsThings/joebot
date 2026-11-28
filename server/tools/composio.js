// The SDK costs about 130 ms and 30 MB to load, so it is imported only when
// a Composio action is actually requested.
const apiKey = process.env.COMPOSIO_API_KEY;
const userId = process.env.COMPOSIO_USER_ID || 'default';

let client = null;

async function getClient() {
  if (client) {
    return client;
  }

  if (!apiKey) {
    return null;
  }

  const {Composio} = await import('@composio/core');
  client = new Composio({apiKey});
  return client;
}

export function setClientForTests(fake) {
  client = fake;
}

const NOT_CONFIGURED = {status: 'error', message: 'Composio is not configured yet. Add COMPOSIO_API_KEY to .env first.'};

// Step one: find candidate actions and show their parameters. Read only.
export async function searchComposioAction(request, app) {
  const composio = await getClient();

  if (!composio) {
    return NOT_CONFIGURED;
  }

  if (app) {
    const connection = await composio.connectedAccounts.list({userIds: [userId], toolkitSlugs: [app]});

    if (!connection?.items?.length) {
      const link = await composio.toolkits.authorize(userId, app);
      return {
        status: 'needs_connection',
        app,
        connectUrl: link.redirectUrl,
        message: `${app} is not connected yet. Open this link to connect it, then try again: ${link.redirectUrl}`
      };
    }
  }

  const found = await composio.tools.getRawComposioTools({
    search: request,
    ...(app ? {toolkits: [app]} : {}),
    limit: 3
  });

  if (!found?.length) {
    return {status: 'not_found', message: `No matching Composio action found for: ${request}`};
  }

  return {
    status: 'choose',
    message: 'Pick the best action, then call use_composio again with action set to its slug and arguments_json holding its arguments.',
    actions: found.map(tool => ({
      slug: tool.slug,
      description: String(tool.description || '').slice(0, 300),
      parameters: tool.inputParameters || {}
    }))
  };
}

// Step two: run the chosen action with the model's arguments. Approved first.
export async function executeComposioAction(slug, argumentsJson = '{}') {
  const composio = await getClient();

  if (!composio) {
    return NOT_CONFIGURED;
  }

  let args;
  try {
    args = JSON.parse(argumentsJson || '{}');
  } catch (error) {
    return {status: 'error', message: `arguments_json is not valid JSON: ${error.message}`};
  }

  const {version} = await composio.tools.getRawComposioToolBySlug(slug);
  const result = await composio.tools.execute(slug, {userId, version, arguments: args});

  return {
    status: result.successful ? 'ok' : 'error',
    data: result.data,
    message: result.error || 'Action completed.'
  };
}
