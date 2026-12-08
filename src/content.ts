/* ChatGPT Project Archiver — runs only on ChatGPT tabs. */
(() => {
  'use strict';
  const ORIGIN = 'https://chatgpt.com';
  const FETCH = (typeof content !== 'undefined' && typeof content.fetch === 'function')
    ? content.fetch.bind(content)
    : window.fetch.bind(window);
  let cachedSession: Session | null = null;
  type MediaFailure = Extract<MediaDownloadResult, {ok:false}>;
  const mediaFailure = (status: number, error: string, retryable?: boolean): MediaFailure => ({ok:false,status,error,retryable});

  async function getSession(refresh = false): Promise<Session> {
    if (cachedSession && !refresh) return cachedSession;
    const r = await FETCH(`${ORIGIN}/api/auth/session`, {
      credentials: 'include', cache: 'no-store', headers: { accept: 'application/json' }
    });
    if (!r.ok) throw new Error(`Sign-in session endpoint returned HTTP ${r.status}. Make sure ChatGPT is open and signed in in this tab.`);
    const ct = r.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('json')) {
      throw new Error('The sign-in session endpoint returned a webpage rather than JSON. Check your normal ChatGPT tab.');
    }
    const j: SessionResponse = await r.json();
    const token = j && (j.accessToken || j.access_token);
    if (!token) throw new Error('Your ChatGPT session did not return an access token. Sign in normally, then refresh the tab.');
    const accountId = j.account?.id || j.activeAccountId || j.accountId || '';
    cachedSession = {
      token,
      accountId,
      // The media cache requires a stable user and workspace identity.
      cacheScope: j.user?.id ? JSON.stringify([j.user.id, accountId || 'personal']) : ''
    };
    return cachedSession;
  }

  async function callAPI(endpoint: string, retryAuth = true): Promise<APIResult> {
    if (!/^\/backend-api\/(?:gizmos\/|conversation\/|files\/)/.test(endpoint) || endpoint.includes('//') || endpoint.includes('..')) {
      return { ok: false, status: 0, error: 'Unexpected endpoint refused.' };
    }
    let auth;
    try { auth = await getSession(); }
    catch (e) { return { ok: false, status: 401, error: e instanceof Error ? e.message : String(e) }; }
    const headers: Record<string, string> = { accept: 'application/json', authorization: `Bearer ${auth.token}` };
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
      return { ok: false, status: 0, error: String(e instanceof Error ? e.message : e) };
    }
  }

  async function mediaResponse(target: URL, projectId?: string): Promise<Response | MediaFailure> {
    const sameOrigin = target.origin === ORIGIN;
    for (let attempt = 0; attempt < 2; attempt++) {
      const headers: Record<string, string> = { accept:'*/*' };
      if (sameOrigin) {
        try {
          const auth = await getSession(attempt > 0);
          headers.authorization = `Bearer ${auth.token}`;
          if (auth.accountId) headers['ChatGPT-Account-Id'] = auth.accountId;
          if (projectId) headers['ChatGPT-Project-Id'] = projectId;
        } catch { return mediaFailure(401,'Could not authenticate the original-file request.'); }
      }
      let response: Response;
      try {
        response = await (sameOrigin ? FETCH : globalThis.fetch)(target.href, {
          credentials:sameOrigin?'include':'omit', headers, redirect:'manual', cache:'no-store', referrerPolicy:'no-referrer'
        });
      } catch { return mediaFailure(0, 'Could not reach the original-file host.'); }
      if (response.status !== 401 || !sameOrigin || attempt > 0) return response;
      await response.body?.cancel();
    }
    return mediaFailure(401, 'Could not authenticate the original-file request.');
  }

  async function fetchOriginal(start: URL, projectId?: string): Promise<Response | MediaFailure> {
    let target = start;
    for (let hop = 0; hop <= 3; hop++) {
      const response = await mediaResponse(target, projectId);
      if ('error' in response) return response;
      if (response.type === 'opaqueredirect') {
        // A signed download URL can redirect to storage. Firefox may hide its
        // redirect headers. Only follow that chain without credentials.
        if (target.origin === ORIGIN && target.pathname !== '/backend-api/estuary/content') {
          return mediaFailure(0, 'Firefox hid the authenticated resolver redirect destination.', false);
        }
        const redirected = await globalThis.fetch(target.href, {
          credentials:'omit', redirect:'follow', cache:'no-store', referrerPolicy:'no-referrer'
        });
        if (!permittedDownloadURL(redirected.url)) {
          await redirected.body?.cancel();
          return mediaFailure(0, 'Original-file redirect points to an unsupported host.', false);
        }
        return redirected;
      }
      if (![301,302,303,307,308].includes(response.status)) return response;
      await response.body?.cancel();
      const next = response.headers.get('location');
      const redirect = next ? permittedDownloadURL(next, target) : null;
      if (!redirect) return mediaFailure(0, 'Original-file redirect points to an unsupported host.', false);
      target = redirect;
    }
    return mediaFailure(0, 'Original-file download exceeded the redirect limit.', false);
  }

  function permittedDownloadURL(raw: string, base: string | URL = ORIGIN): URL | null {
    try {
      const url = new URL(raw, base);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
      if (url.hostname === 'chatgpt.com' && /^\/backend-api\/(?:estuary\/content|files\/|conversation\/)/.test(url.pathname)) return url;
      if (url.hostname === 'oaiusercontent.com' || url.hostname.endsWith('.oaiusercontent.com')
          || url.hostname === 'files.openai.com' || url.hostname === 'oaidalleapiprodscus.blob.core.windows.net') return url;
    } catch { /* Invalid or unsupported URL is recorded as a failure. */ }
    return null;
  }

  async function downloadMedia(reference: MediaReference, conversationId?: string, projectId?: string): Promise<MediaDownloadResult> {
    const hasFileId = reference && typeof reference.fileId === 'string' && /^[a-zA-Z0-9_-]+$/.test(reference.fileId);
    const hasSandbox = reference && typeof reference.sandboxPath === 'string' && reference.sandboxPath.startsWith('/mnt/data/')
      && !reference.sandboxPath.split('/').includes('..') && /^[a-zA-Z0-9_-]+$/.test(reference.messageId || '');
    const projectSource = conversationId === undefined;
    const validProject = typeof projectId === 'string' && /^g-p-[a-f0-9]{32}$/i.test(projectId);
    const validContext = projectSource ? validProject && hasFileId && !hasSandbox
      : /^[a-zA-Z0-9_-]+$/.test(conversationId) && (hasFileId || hasSandbox) && (projectId === undefined || validProject);
    if (!validContext || reference.unavailableReason) {
      return {ok:false, status:0, error:'No supported original-file reference.'};
    }
    const file = encodeURIComponent(reference.fileId || ''), conversation = encodeURIComponent(conversationId || '');
    const resolve = `/backend-api/files/download/${file}`;
    const legacy = `/backend-api/files/${file}/download`;
    const scopedAttachment = ['Conversation attachment', `/backend-api/conversation/${conversation}/attachment/${file}/download`] as const;
    const isPointer = reference.source?.startsWith('sediment://');
    const endpoints: (readonly [string, string])[] = hasSandbox ? [
      ['Generated file', `/backend-api/conversation/${conversation}/interpreter/download?${new URLSearchParams({message_id:reference.messageId!,sandbox_path:reference.sandboxPath!,download_intent:'true'})}`]
    ] : projectSource ? [
      ['Project source', `${resolve}?gizmo_id=${encodeURIComponent(projectId!)}&inline=false`],
      ['Project source (legacy lookup)', `${legacy}?gizmo_id=${encodeURIComponent(projectId!)}`],
      ['Project source (direct download)', `/backend-api/files/${file}?gizmo_id=${encodeURIComponent(projectId!)}&download=1`]
    ] : [
      ...(isPointer ? [scopedAttachment] : []),
      ...(projectId ? [['Project conversation', `${resolve}?${new URLSearchParams({
        gizmo_id:projectId, check_context_scopes_for_conversation_id:conversationId!, download_intent:'true'
      })}`] as const] : []),
      ['Conversation file', `${resolve}?conversation_id=${conversation}&inline=false${projectId ? '&download_intent=true' : ''}`],
      ...(!isPointer ? [scopedAttachment] : []),
      ['File (legacy lookup)', legacy],
      ['File (legacy download)', `${resolve}?post_id=&inline=false`]
    ];
    const attempts: MediaDownloadAttempt[] = [];
    const finish = (failure: MediaFailure) => ({...failure, attempts});
    let failure = mediaFailure(404, 'Original file was not available from supported download endpoints.');
    let refused: MediaFailure | undefined;
    for (const [route, endpoint] of endpoints) {
      // When a route refuses this Project chat, try the other requests that
      // include the same authorized chat context. Stop before unscoped routes.
      if (refused && route.startsWith('File (legacy')) return finish(refused);
      let result: MediaDownloadResult;
      let stage: MediaDownloadAttempt['stage'] = 'resolver';
      try { result = await downloadCandidate(endpoint, reference, projectId, () => { stage = 'download'; }); }
      catch { result = mediaFailure(0, 'Could not read the original-file response.'); }
      if (result.ok) return result;
      attempts.push({route, stage, status:result.status});
      if (result.status === 403 && projectId && !projectSource && !hasSandbox && stage === 'resolver' && !route.startsWith('File (legacy')) {
        refused ??= result;
        continue;
      }
      if ([401,403,429].includes(result.status) || result.status >= 500) return finish(result);
      // Keep actionable failures even if later routes return "not found".
      if (![400,404,405,410,422].includes(result.status) || failure.status === 404 && [404,410].includes(result.status)) failure = result;
    }
    return finish(refused ?? failure);
  }

  async function downloadCandidate(endpoint: string, reference: MediaReference, projectId: string | undefined, downloading: () => void): Promise<MediaDownloadResult> {
    let response = await fetchOriginal(new URL(endpoint, ORIGIN), projectId);
    if ('error' in response) return response;
    if (!response.ok) {
      await response.body?.cancel();
      return mediaFailure(response.status, `Original-file resolver returned HTTP ${response.status}.`);
    }
    let resolved: Record<string, unknown> = {};
    const signedType = response.headers.get('content-type')?.toLowerCase() || '';
    if (signedType.includes('json') && !response.headers.get('content-disposition')) {
      const payload: unknown = await response.json();
      if (payload && typeof payload === 'object' && 'download_url' in payload && typeof payload.download_url === 'string') {
        resolved = payload as Record<string, unknown>;
        const target = permittedDownloadURL(payload.download_url);
        if (!target) return mediaFailure(0,'Original download host or URL is unsupported.',false);
        downloading();
        response = await fetchOriginal(target, projectId);
        if ('error' in response) return response;
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status === 403 && target.origin !== ORIGIN) {
            return mediaFailure(0,'Signed original URL was refused or expired.',true);
          }
          return mediaFailure(response.status,`Original media download returned HTTP ${response.status}.`);
        }
      } else {
        return mediaFailure(404, 'Original-file resolver did not return a download URL.');
      }
    }
    downloading();
    return readOriginal(response, resolved, reference, endpoint);
  }

  async function readOriginal(response: Response, resolved: Record<string, unknown>, reference: MediaReference, resolver: string): Promise<MediaDownloadResult> {
    const MAX_BYTES = 256 * 1024 * 1024;
    try {
      if (response.status === 206) {
        await response.body?.cancel();
        return mediaFailure(0, 'The server returned only part of the original file.', false);
      }
      const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      const mimeType = contentType && contentType !== 'application/octet-stream' ? contentType
        : String(resolved.mime_type || reference.mimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase();
      const expectedName = String(resolved.file_name || reference.name || '');
      const expectedType = String(resolved.mime_type || reference.mimeType || '').split(';')[0].toLowerCase();
      if ((mimeType === 'text/html' && expectedType !== mimeType && !/\.html?$/i.test(expectedName))
          || (mimeType === 'application/json' && expectedType !== mimeType && !/\.json$/i.test(expectedName))) {
        await response.body?.cancel();
        return mediaFailure(0,'Download returned an unexpected HTML/JSON response instead of original media.',false);
      }
      const family = mimeType.split('/')[0];
      if (reference.kind !== undefined && reference.kind !== 'file' && mimeType !== 'application/octet-stream' && family !== reference.kind) {
        await response.body?.cancel();
        return mediaFailure(0, `Original ${reference.kind} download returned ${mimeType}.`, false);
      }
      const expected = Number(resolved.file_size_bytes ?? reference.size);
      const length = Number(response.headers.get('content-length'));
      if (length > MAX_BYTES || expected > MAX_BYTES) { await response.body?.cancel(); return mediaFailure(0,'Original exceeds the 256 MiB per-file memory limit; download it manually.',false); }
      const reader = response.body?.getReader();
      if (!reader) return {ok:false,status:0,error:'Original download had no readable body.'};
      const chunks: Uint8Array[] = []; let total = 0;
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        total += next.value.byteLength;
        if (total > MAX_BYTES) { await reader.cancel(); return mediaFailure(0,'Original exceeds the 256 MiB per-file memory limit; download it manually.',false); }
        chunks.push(next.value);
      }
      if (Number.isFinite(expected) && expected > 0 && total !== expected) return {ok:false,status:0,error:`Original size mismatch: expected ${expected}, received ${total} bytes.`};
      const bytes = new Uint8Array(total); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      const disposition = response.headers.get('content-disposition') || '';
      const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
      let name = (typeof resolved.file_name === 'string' ? resolved.file_name : '') || reference.name || '';
      if (!name && encoded) { try { name = decodeURIComponent(encoded); } catch { /* Use the plain filename if malformed. */ } }
      if (!name) name = /filename="([^"]+)"/i.exec(disposition)?.[1] || /filename=([^;]+)/i.exec(disposition)?.[1] || reference.fileId || 'attachment';
      // No signed URL survives the content-script boundary or enters the cache.
      return {ok:true,media:{bytes:bytes.buffer, name:name.split(/[\\/]/).pop() || reference.fileId || 'attachment', mimeType, resolver}};
    } catch { return {ok:false,status:0,error:'Original download failed (network, redirect, CORS, or expired URL); retry from the signed-in Firefox tab.'}; }
  }

  // A tab can receive both the manifest script and the exporter's recovery injection.
  const instance = globalThis as typeof globalThis & { projectArchiverListener?: boolean };
  if (instance.projectArchiverListener) return;
  browser.runtime.onMessage.addListener((request: ArchiveRequest) => {
    if (!request || request.source !== 'gremlin-project-archiver') return undefined;
    if (request.action === 'ping') {
      return Promise.resolve({ ok: true, page: location.href });
    }
    if (request.action === 'api' && typeof request.path === 'string') {
      return callAPI(request.path);
    }
    if (request.action === 'scope') {
      return getSession(true).then(session => ({ok:true,scope:session.cacheScope || ''}), () => ({ok:false,scope:''}));
    }
    if (request.action === 'media' && request.attachment && (typeof request.conversationId === 'string' || typeof request.projectId === 'string')) {
      return downloadMedia(request.attachment, request.conversationId, request.projectId);
    }
    return Promise.resolve({ ok: false, status: 0, error: 'Unknown request.' });
  });
  instance.projectArchiverListener = true;
})();
