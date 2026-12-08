/* ChatGPT Project Archiver — runs only on ChatGPT tabs. */
(() => {
  'use strict';
  const ORIGIN = 'https://chatgpt.com';
  const FETCH = (typeof content !== 'undefined' && typeof content.fetch === 'function')
    ? content.fetch.bind(content)
    : window.fetch.bind(window);
  let cachedSession = null;

  async function getSession(refresh = false) {
    if (cachedSession && !refresh) return cachedSession;
    const r = await FETCH(`${ORIGIN}/api/auth/session`, {
      credentials: 'include', cache: 'no-store', headers: { accept: 'application/json' }
    });
    if (!r.ok) throw new Error(`Sign-in session endpoint returned HTTP ${r.status}. Make sure ChatGPT is open and signed in in this tab.`);
    const ct = r.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('json')) {
      throw new Error('The sign-in session endpoint returned a webpage rather than JSON. Check your normal ChatGPT tab.');
    }
    const j = await r.json();
    const token = j && (j.accessToken || j.access_token);
    if (!token) throw new Error('Your ChatGPT session did not return an access token. Sign in normally, then refresh the tab.');
    const account = j.account || {};
    cachedSession = {
      token,
      accountId: account.id || j.activeAccountId || j.accountId || ''
    };
    return cachedSession;
  }

  async function callAPI(endpoint, retryAuth = true) {
    if (!/^\/backend-api\/(?:gizmos\/|conversation\/)/.test(endpoint) || endpoint.includes('//') || endpoint.includes('..')) {
      return { ok: false, status: 0, error: 'Unexpected endpoint refused.' };
    }
    let auth;
    try { auth = await getSession(); }
    catch (e) { return { ok: false, status: 401, error: e.message }; }
    const headers = { accept: 'application/json', authorization: `Bearer ${auth.token}` };
    if (auth.accountId) headers['ChatGPT-Account-Id'] = auth.accountId;
    try {
      const r = await FETCH(ORIGIN + endpoint, {
        method: 'GET', credentials: 'include', cache: 'no-store', headers
      });
      if (r.status === 401 && retryAuth) {
        cachedSession = null;
        return callAPI(endpoint, false);
      }
      if (!r.ok) {
        const errorText = await r.text();
        return { ok: false, status: r.status, error: errorText.slice(0, 400) };
      }
      const ct = r.headers.get('content-type') || '';
      if (!ct.toLowerCase().includes('json')) {
        return { ok: false, status: 0, error: 'ChatGPT returned an HTML page instead of API JSON. The session may be blocked or expired.' };
      }
      return { ok: true, status: r.status, data: await r.json() };
    } catch (e) {
      return { ok: false, status: 0, error: String(e.message || e) };
    }
  }

  browser.runtime.onMessage.addListener((request) => {
    if (!request || request.source !== 'gremlin-project-archiver') return undefined;
    if (request.action === 'ping') {
      return Promise.resolve({ ok: true, page: location.href });
    }
    if (request.action === 'api' && typeof request.path === 'string') {
      return callAPI(request.path);
    }
    return Promise.resolve({ ok: false, status: 0, error: 'Unknown request.' });
  });
})();
