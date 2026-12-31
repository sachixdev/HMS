// Central API client for MediQueue (MySQL-backed HttpOnly session cookie + CSRF token).
// Zero localStorage/sessionStorage auth tokens; credentials travel only via HttpOnly cookie.
let csrfToken = null;
let csrfPromise = null;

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

export function setCsrfToken(token) {
  csrfToken = token || null;
}

export async function ensureCsrfToken(force = false) {
  if (csrfToken && !force) return csrfToken;
  if (!csrfPromise || force) {
    csrfPromise = fetch('/api/auth/csrf', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    })
      .then((res) => res.json())
      .then((body) => {
        csrfToken = body?.data?.csrfToken || null;
        return csrfToken;
      })
      .finally(() => {
        csrfPromise = null;
      });
  }
  return csrfPromise;
}

function redirectToLogin() {
  const p = window.location.pathname;
  if (p.endsWith('/login.html') || p.endsWith('/register.html') || p.endsWith('/index.html') || p === '/') return;
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.replace(`/login.html?next=${next}`);
}

export async function request(path, options = {}, retriedCsrf = false) {
  const method = (options.method || 'GET').toUpperCase();
  const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(method);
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

  if (isMutating) {
    const token = await ensureCsrfToken();
    if (token) headers['X-CSRF-Token'] = token;
  }

  const init = {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers,
    signal: options.signal,
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('Network error: the server could not be reached. Please try again.', {
      status: 0,
      code: 'NETWORK_ERROR',
    });
  }

  // Refresh CSRF token once if server rotated/expired the anonymous session.
  if (res.status === 403 && !retriedCsrf && isMutating) {
    const peek = await res.clone().json().catch(() => null);
    if (peek?.error?.code === 'CSRF_INVALID') {
      await ensureCsrfToken(true);
      return request(path, options, true);
    }
  }

  if (res.status === 401 && path.startsWith('/api/') && !path.startsWith('/api/auth/login') && !options.skipAuthRedirect) {
    redirectToLogin();
    throw new ApiError('Your session has expired. Please log in again.', { status: 401, code: 'UNAUTHORIZED' });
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
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.success !== true) {
    const err = body?.error || {};
    throw new ApiError(err.message || `Request failed (${res.status}).`, {
      status: res.status,
      code: err.code || 'ERROR',
      details: err.details || null,
      saved: Boolean(err.details?.saved),
    });
  }
  if (body.data?.csrfToken) csrfToken = body.data.csrfToken;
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
    if (data?.csrfToken) csrfToken = data.csrfToken;
    return data || null;
  },
  async login(email, password) {
    const data = await request('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuthRedirect: true,
    });
    if (data?.csrfToken) csrfToken = data.csrfToken;
    return data;
  },
  async register(payload) {
    const data = await request('/api/auth/register', {
      method: 'POST',
      body: payload,
      skipAuthRedirect: true,
    });
    if (data?.csrfToken) csrfToken = data.csrfToken;
    return data;
  },
  async logout() {
    try {
      await request('/api/auth/logout', { method: 'POST', skipAuthRedirect: true });
    } finally {
      csrfToken = null;
    }
  },
};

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
