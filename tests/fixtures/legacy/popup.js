'use strict';
(async () => {
  const input = document.querySelector('#url');
  const start = document.querySelector('#start');
  const status = document.querySelector('#status');
  let sourceTab = null;
  function message(text, bad = false) { status.textContent = text; status.className = bad ? 'status bad' : 'status'; }
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (tab && /^https:\/\/(?:www\.)?chatgpt\.com\//i.test(tab.url || '')) {
      sourceTab = tab;
      if (/\/g\/g-p-[a-f0-9]{32}/i.test(tab.url)) input.value = tab.url;
    }
  } catch (e) { message(String(e.message || e), true); }
  start.addEventListener('click', async () => {
    message('');
    const url = input.value.trim();
    let parsed;
    try { parsed = new URL(url); }
    catch { message('Paste a valid ChatGPT Project URL.', true); return; }
    if (parsed.protocol !== 'https:' || !['chatgpt.com','www.chatgpt.com'].includes(parsed.hostname) ||
        !/\/g\/(g-p-[a-f0-9]{32})(?:-[^/]*)?(?:\/|$)/i.test(parsed.pathname)) {
      message('That does not appear to be a ChatGPT Project link (it needs /g/g-p-...).', true); return;
    }
    if (!sourceTab) {
      message('First open chatgpt.com in a normal signed-in Firefox tab, and click the Archiver icon from that tab.', true); return;
    }
    start.disabled = true;
    try {
      const answer = await browser.tabs.sendMessage(sourceTab.id, {source:'gremlin-project-archiver', action:'ping'});
      if (!answer || !answer.ok) throw new Error('Could not reach ChatGPT tab. Refresh that tab and try again.');
      const query = new URLSearchParams({ project: url, tab: String(sourceTab.id), ask: document.querySelector('#showSaveAs').checked ? '1' : '0' });
      await browser.tabs.create({ url: browser.runtime.getURL('exporter.html') + '?' + query.toString() });
      window.close();
    } catch (e) {
      message('Could not communicate with the ChatGPT page. Refresh that tab, then try again. ' + (e.message || e), true);
      start.disabled = false;
    }
  });
})();
