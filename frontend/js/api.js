// Central API client for MediQueue.
// - sends the in-tab bearer token in the Authorization header
// - never sends cookies or stores authenticated responses
// - unwraps the { success, data, meta } envelope and throws ApiError
// - handles 401 globally (redirects to login, except for /api/auth/*)
// - supports AbortController cancellation
const ACCESS_TOKEN_KEY = 'mq-access-token';
let accessToken = window.sessionStorage.getItem(ACCESS_TOKEN_KEY);

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'ERROR', details = null, saved = false } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.saved = saved;
  }
}

export function setAccessToken(token) {
  accessToken = token || null;
  if (accessToken) window.sessionStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  else window.sessionStorage.removeItem(ACCESS_TOKEN_KEY);
}

export function getAccessToken() {
  return accessToken;
}

export function clearAccessToken() {
  setAccessToken(null);
}

function isApiPath(path) {
  return path.startsWith('/api/');
}

function redirectToLogin() {
  if (window.location.pathname.endsWith('/login.html')) return;
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.replace(`/login.html?next=${next}`);
}

/**
 * Low-level request. Returns the unwrapped `data` for JSON calls or the Response for raw calls.
 * @param {string} path e.g. '/api/patients'
 * @param {{method?: string, body?: any, signal?: AbortSignal, raw?: boolean, skipAuthRedirect?: boolean, query?: object}} options
 */
export async function request(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = { Accept: 'application/json' };
  let url = path;
  if (options.query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(options.query)) {
      if (value !== undefined && value !== null && value !== '') params.set(key, value);
    }
    const qs = params.toString();
    if (qs) url += (url.includes('?') ? '&' : '?') + qs;
  }

  const init = { method, credentials: 'omit', cache: 'no-store', headers, signal: options.signal };
  if (accessToken && isApiPath(path) && path !== '/api/auth/login') headers.Authorization = `Bearer ${accessToken}`;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('Network error: the server could not be reached. Check your connection and try again.', { status: 0, code: 'NETWORK_ERROR' });
  }

  if (res.status === 401 && isApiPath(path) && path !== '/api/auth/login' && !options.skipAuthRedirect) {
    clearAccessToken();
    redirectToLogin();
    throw new ApiError('Your access token has expired or is invalid. Please sign in again.', { status: 401, code: 'UNAUTHORIZED' });
  }

  if (options.raw) {
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new ApiError(body?.error?.message || `Request failed (${res.status}).`, {
        status: res.status,
        code: body?.error?.code || 'ERROR',
        details: body?.error?.details || null,
      });
    }
    return res;
  }

  if (res.status === 204) return null;
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok || body?.success !== true) {
    const err = body?.error || {};
    const apiError = new ApiError(err.message || `Request failed (${res.status}).`, {
      status: res.status,
      code: err.code || 'ERROR',
      details: err.details || null,
      saved: Boolean(err.details?.saved),
    });
    throw apiError;
  }
  if (body.meta !== undefined) {
    return { data: body.data, meta: body.meta, message: body.message };
  }
  return body.data;
}

export const api = {
  get: (path, options = {}) => request(path, { ...options, method: 'GET' }),
  post: (path, body, options = {}) => request(path, { ...options, method: 'POST', body }),
  patch: (path, body, options = {}) => request(path, { ...options, method: 'PATCH', body }),
  put: (path, body, options = {}) => request(path, { ...options, method: 'PUT', body }),
  delete: (path, options = {}) => request(path, { ...options, method: 'DELETE' }),
  async me() {
    const data = await request('/api/auth/me', { skipAuthRedirect: true });
    return data?.user || null;
  },
  async login(email, password) {
    const data = await request('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuthRedirect: true,
    });
    setAccessToken(data?.accessToken);
    return data?.user;
  },
  async register(payload) {
    const data = await request('/api/auth/register', {
      method: 'POST',
      body: payload,
      skipAuthRedirect: true,
    });
    setAccessToken(data?.accessToken);
    return data?.user;
  },
  async logout() {
    try {
      await request('/api/auth/logout', { method: 'POST', skipAuthRedirect: true });
    } finally {
      clearAccessToken();
    }
  },
};

/** Download an authorised CSV report through the authenticated API. */
export async function downloadCsv(type, query = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, v);
  }
  const qs = params.toString();
  const res = await request(`/api/reports/${encodeURIComponent(type)}${qs ? `?${qs}` : ''}`, { raw: true });
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = match ? match[1] : `${type.replace(/\.csv$/, '')}.csv`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return { filename, bytes: blob.size };
}
