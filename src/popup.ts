'use strict';
(async () => {
  const input = document.querySelector<HTMLInputElement>('#url')!;
  const start = document.querySelector<HTMLButtonElement>('#start')!;
  const status = document.querySelector<HTMLElement>('#status')!;
  const clearCache = document.querySelector<HTMLButtonElement>('#clearCache')!;
  const speakerHint = document.querySelector<HTMLElement>('#speakerHint')!;
  const userName = document.querySelector<HTMLInputElement>('#userName')!;
  const assistantName = document.querySelector<HTMLInputElement>('#assistantName')!;
  const openAbout = document.querySelector<HTMLButtonElement>('#openAbout')!;
  const about = document.querySelector<HTMLDialogElement>('#aboutDialog')!;
  const speakers = [userName, assistantName];
  const editedSpeakers = new Set<HTMLInputElement>();
  const speakerName = (field: HTMLInputElement) => field.value.trim() || field.defaultValue;
  function message(text: string, bad = false) { status.textContent = text; status.className = bad ? 'status bad' : 'status'; }

  if (typeof browser === 'undefined' || !browser.tabs) {
    message('Load manifest.json as a temporary Firefox add-on, then open the Archiver from the toolbar.', true);
    speakerHint.textContent = 'Speaker names are saved when you use the Firefox add-on.';
    start.disabled = true;
    clearCache.disabled = true;
    return;
  }

  const { version, author } = browser.runtime.getManifest();
  const versionLabel = `Version ${version}`;
  document.querySelector('#popupVersion')!.textContent = versionLabel;
  document.querySelector('#aboutVersion')!.textContent = versionLabel;
  document.querySelector('#aboutAuthor')!.textContent = author ?? '';
  openAbout.addEventListener('click', () => about.showModal());
  openAbout.disabled = false;

  async function loadSpeakerNames() {
    try {
      const saved = await browser.storage.local.get(speakers.map(field => field.id));
      for (const field of speakers) {
        const value: unknown = saved[field.id];
        // A storage read can finish after the user starts typing.
        if (!editedSpeakers.has(field) && typeof value === 'string' && value.trim()) {
          field.value = value.trim().slice(0, field.maxLength);
        }
      }
    } catch {
      if (!editedSpeakers.size) speakerHint.textContent = 'Could not load saved speaker names. You can edit them for this export.';
    }
  }

  async function saveSpeakerName(field: HTMLInputElement) {
    editedSpeakers.add(field);
    try { await browser.storage.local.set({[field.id]: speakerName(field)}); }
    catch { speakerHint.textContent = 'Could not save your edit for next time. This export will still use it.'; }
  }

  async function findSourceTab(): Promise<number | undefined> {
    try {
      const [tab] = await browser.tabs.query({active:true, currentWindow:true});
      if (!tab || typeof tab.id !== 'number' || !/^https:\/\/(?:www\.)?chatgpt\.com\//i.test(tab.url || '')) return;
      if (!input.value.trim() && tab.url && /\/g\/g-p-[a-f0-9]{32}/i.test(tab.url)) input.value = tab.url;
      return tab.id;
    } catch {
      return undefined;
    }
  }

  clearCache.addEventListener('click', async () => {
    clearCache.disabled = true;
    try { await new ArchiverCache.BrowserCache().clear(); message('Cached copies cleared. Future exports will download included media again.'); }
    catch { message('Could not clear the local media cache. Close other exporter tabs and retry.',true); }
    finally { clearCache.disabled = false; }
  });

  const sourceTab = findSourceTab();
  start.addEventListener('click', async () => {
    if (start.disabled) return;
    start.disabled = true;
    message('Checking the ChatGPT tab…');
    const user = speakerName(userName);
    const assistant = speakerName(assistantName);
    try {
      const tabId = await sourceTab;
      const url = input.value.trim();
      let parsed;
      try { parsed = new URL(url); }
      catch { message('Paste a valid ChatGPT Project URL.', true); return; }
      if (parsed.protocol !== 'https:' || !['chatgpt.com','www.chatgpt.com'].includes(parsed.hostname) ||
          !/\/g\/(g-p-[a-f0-9]{32})(?:-[^/]*)?(?:\/|$)/i.test(parsed.pathname)) {
        message('That does not appear to be a ChatGPT Project link (it needs /g/g-p-...).', true); return;
      }
      if (tabId === undefined) {
        message('First open chatgpt.com in a normal signed-in Firefox tab, and click the Archiver icon from that tab.', true); return;
      }

      message('Opening the exporter…');
      const query = new URLSearchParams({ project: url, tab: String(tabId), ask: document.querySelector<HTMLInputElement>('#showSaveAs')!.checked ? '1' : '0' });
      query.set('userName', user);
      query.set('assistantName', assistant);
      query.set('media',document.querySelector<HTMLInputElement>('#includeMedia')!.checked ? '1' : '0');
      query.set('incremental',document.querySelector<HTMLInputElement>('#incremental')!.checked ? '1' : '0');
      const exporter = new URL('exporter.html', location.href);
      exporter.search = query.toString();
      await browser.tabs.create({ url: exporter.href });
      window.close();
    } catch (error) {
      message('Could not open the exporter tab. ' + (error instanceof Error ? error.message : String(error)), true);
    } finally {
      start.disabled = false;
    }
  });
  message('');
  start.disabled = false;

  if (browser.extension.inIncognitoContext) {
    speakerHint.textContent = 'Speaker name edits apply to this private export only.';
  } else {
    for (const field of speakers) field.addEventListener('input', () => { void saveSpeakerName(field); });
    void loadSpeakerNames();
  }
})();
