// 曰：名配、路由、寄址，皆自環境而來；缺則明言而止，不作臆斷之默認。

function requireString(env, name) {
  const value = env[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${name} must be a non-empty string`);
  }
  return value.trim();
}

function parseJson(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    if (fallback !== undefined) return fallback;
    throw new Error(`${name} must be set to a JSON value`);
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${name} is not valid JSON: ${detail}`);
  }
}

function requireAddress(value, where) {
  if (typeof value !== 'string' || !value.includes('@') || value.trim() !== value || value === '') {
    throw new Error(`${where} must be a plain email address, received ${JSON.stringify(value)}`);
  }
  return value;
}

// 名配：[{from,to}] 之列；from 為所易之詞，to 為新名。
export function parsePairs(value, name = 'NAME_MAP') {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${name} must be a non-empty array of {"from":string,"to":string}`);
  }
  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`${name}[${index}] must be an object with "from" and "to"`);
    }
    const from = entry.from;
    const to = entry.to;
    if (typeof from !== 'string' || from.trim() === '') {
      throw new Error(`${name}[${index}].from must be a non-empty string`);
    }
    if (typeof to !== 'string' || to === '') {
      throw new Error(`${name}[${index}].to must be a non-empty string`);
    }
    return { from: from.trim(), to };
  });
}

// 路由：{ "alias@domain": ["a@x","b@y"] } — 鍵不計大小寫，值不可空。
export function parseRoutes(value, name = 'ROUTES') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} must be an object mapping an address to an array of destinations`);
  }
  const routes = new Map();
  for (const [address, destinations] of Object.entries(value)) {
    const key = requireAddress(address, `${name} key`).toLowerCase();
    if (!Array.isArray(destinations) || destinations.length === 0) {
      throw new Error(`${name}["${address}"] must be a non-empty array of destinations`);
    }
    routes.set(key, destinations.map((destination, index) =>
      requireAddress(destination, `${name}["${address}"][${index}]`)));
  }
  return routes;
}

export function parseAddressList(value, name = 'DEFAULT_DESTINATIONS') {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${name} must be a non-empty array of destinations`);
  }
  return value.map((destination, index) => requireAddress(destination, `${name}[${index}]`));
}

// 一讀全配：壞配即拋，寧停而不默投。
export function readConfig(env) {
  const mailFrom = requireAddress(requireString(env, 'MAIL_FROM'), 'MAIL_FROM');
  const pairs = parsePairs(parseJson(env, 'NAME_MAP'));
  const routes = parseRoutes(parseJson(env, 'ROUTES', {}));
  const defaultDestinations = parseAddressList(parseJson(env, 'DEFAULT_DESTINATIONS'));
  const domain = mailFrom.slice(mailFrom.lastIndexOf('@') + 1);
  const configured = typeof env.VIA_LABEL === 'string' ? env.VIA_LABEL.trim() : '';
  const viaLabel = configured || `via ${domain}`;
  return { mailFrom, pairs, routes, defaultDestinations, viaLabel };
}

// 收者之址先查其路由，無則歸於默認；每次新列，勿使改及本源。
export function destinationsFor(recipient, { routes, defaultDestinations }) {
  const key = String(recipient ?? '').trim().toLowerCase();
  return [...(routes.get(key) ?? defaultDestinations)];
}
