/* Firefox Project export controller — no remote server, no Node, no Playwright. */
'use strict';
(async () => {
  function $(id: 'start' | 'cancel'): HTMLButtonElement;
  function $(id: 'progress'): HTMLProgressElement;
  function $(id: string): HTMLElement;
  function $(id: string): HTMLElement { return document.getElementById(id)!; }
  const L=ArchiverLogic;
  const input=new URLSearchParams(location.search);
  const tabId=Number(input.get('tab'));
  const asked=input.get('ask') !== '0';
  const url=input.get('project') || '';
  const options: ExportOptions = {showSaveAs:asked,userName:input.get('userName') || 'You',assistantName:input.get('assistantName') || 'Assistant',
    includeMedia:input.get('media') === '1',incremental:input.get('incremental') !== '0'};
  let project: Project;
  let running=false, cancelled=false;
  const logBox=$('log');
  function log(text: string) { logBox.textContent += `[${new Date().toLocaleTimeString()}] ${text}\n`; logBox.scrollTop=logBox.scrollHeight; }
  function status(text: string) { $('status').textContent=text; }
  function sleep(ms: number) { return new Promise(resolve => setTimeout(resolve,ms)); }
  function safely(v: unknown){return String(v ?? '').replace(/[\r\n]+/g,' ').slice(0,200);}
  function errMsg(e: unknown){return String(e && typeof e === 'object' && 'message' in e && e.message || e || 'Unknown error');}
  function link(filename: string) { return encodeURI(filename).replace(/\(/g,'%28').replace(/\)/g,'%29'); }
  const requestSpacing = 150;

  function showMediaProgress(label: string, update: MediaProgress) {
    status(`${label} (${update.completed} of ${update.total} checked)`);
    $('counter').textContent = update.active.map(file => `${file.step}: ${safely(file.name)}`).join('\n')
      || (update.completed === update.total ? 'Finished checking attachments.' : 'Preparing attachments…');
  }

  async function request(path: string, retries=3): Promise<unknown> {
    for(let attempt=0; attempt<=retries; attempt++) {
      let response: APIResult | undefined;
      try { response=await browser.tabs.sendMessage(tabId, {source:'gremlin-project-archiver', action:'api', path}); }
      catch(e) { throw new Error('Could not contact the signed-in ChatGPT tab. Keep it open and refresh it if needed: '+errMsg(e)); }
      if(response && response.ok) return response.data;
      const code=response && response.status || 0;
      const msg=response && response.error || 'No response';
      if (attempt<retries && (code===429 || code>=500 && code<600 || code===0)) {
        const delay=Math.min(16000, 1400 * 2**attempt);
        log(`Temporary HTTP ${code || 'network'} response. Retrying in ${(delay/1000).toFixed(1)}s...`);
        await sleep(delay);
        continue;
      }
      throw new Error(`HTTP ${code} — ${safely(msg)} (endpoint: ${path})`);
    }
    throw new Error('Retries exhausted.');
  }

  async function connectToChatGPT() {
    const ping = async () => {
      const reply = await browser.tabs.sendMessage(tabId, {source:'gremlin-project-archiver',action:'ping'});
      if (!reply?.ok) throw new Error('ChatGPT tab is not reachable.');
    };
    try { await ping(); return; } catch { /* The tab may predate the add-on. */ }

    try {
      const tab = await browser.tabs.get(tabId);
      if (!tab.url || !/^https:\/\/(?:www\.)?chatgpt\.com\//i.test(tab.url)) throw new Error('The original tab is no longer on ChatGPT.');
      const script = new URL('content.js', location.href).pathname;
      await browser.tabs.executeScript(tabId, {file:script});
      await ping();
    } catch (error) {
      throw new Error(`Could not connect to the ChatGPT tab. Refresh the original Project tab, then click Start export here. (${errMsg(error)})`);
    }
  }

  async function listConversations(id: string): Promise<{items: ConversationSummary[]; complete: boolean}> {
    const all=new Map<string, ConversationSummary>(), seen=new Set<string>();
    let cursor='0';
    for(let page=0; page<500; page++) {
      if (cancelled) break;
      if (seen.has(cursor)) throw new Error('Project API repeated a pagination cursor. Stopped to avoid an endless loop.');
      seen.add(cursor);
      const raw=await request(`/backend-api/gizmos/${encodeURIComponent(id)}/conversations?cursor=${encodeURIComponent(cursor)}`);
      const parsed=L.parseProjectPage(raw);
      for(const item of parsed.items) all.set(item.id,item);
      status(`Listing Project conversations (${all.size} found)`);
      log(`Page ${page+1}: ${parsed.items.length} entries, ${all.size} distinct total.`);
      if(parsed.next == null) return {items:[...all.values()],complete:true};
      if(parsed.next===cursor) throw new Error('Project pagination did not advance.');
      cursor=parsed.next;
      await sleep(requestSpacing);
    }
    if(cancelled) return {items:[...all.values()],complete:false};
    throw new Error('Project list exceeded 500 pages. Export halted rather than silently losing conversations.');
  }

  async function listProjectFiles(detail: unknown, id: string): Promise<MediaReference[]> {
    const direct = ArchiverMedia.projectFiles(detail);
    if (direct !== undefined) return direct;

    const seen = new Set<string>();
    let cursor = '';
    while (!cancelled && seen.size < 100 && !seen.has(cursor)) {
      seen.add(cursor);
      const query = new URLSearchParams({conversations_per_gizmo:'0',limit:'20'});
      if (cursor) query.set('cursor', cursor);
      const page = await request(`/backend-api/gizmos/snorlax/sidebar?${query}`, 1);
      const match = ArchiverMedia.projectFromSidebar(page, id);
      const files = ArchiverMedia.projectFiles(match);
      if (files !== undefined) return files;
      if (match || !page || typeof page !== 'object' || !('cursor' in page) || !page.cursor) break;
      cursor = String(page.cursor);
      status(`Finding Project source files (sidebar page ${seen.size+1})`);
    }
    throw new Error(cancelled ? 'Export stopped before the Project Sources list could be read.' : 'ChatGPT did not expose a Project Sources file list.');
  }

  async function doDownload(blob: Blob, filename: string) {
    const objectURL=URL.createObjectURL(blob);
    try {
      let dl;
      try {
        dl=await browser.downloads.download({url:objectURL,filename,saveAs:asked,conflictAction:'uniquify'});
      } catch(e) {
        // In rare Firefox versions, blob:moz-extension URLs can be refused by the
        // downloads API. The document-owned <a download> still works.
        log('Firefox Downloads API refused the ZIP URL; trying normal browser download.');
        const anchor=document.createElement('a'); anchor.href=objectURL; anchor.download=filename;
        document.body.appendChild(anchor); anchor.click(); anchor.remove();
        setTimeout(()=>URL.revokeObjectURL(objectURL), 120000);
        return;
      }
      const listener=(delta: browser.downloads._OnChangedDownloadDelta)=>{
        if(delta.id===dl && delta.state && ['complete','interrupted'].includes(delta.state.current!)) {
          browser.downloads.onChanged.removeListener(listener);
          URL.revokeObjectURL(objectURL);
        }
      };
      browser.downloads.onChanged.addListener(listener);
      // Keep ZIP data alive in case the save dialog stays open for a while.
      setTimeout(()=>{
        try { browser.downloads.onChanged.removeListener(listener); } catch {}
        URL.revokeObjectURL(objectURL);
      }, 30*60*1000);
    } catch(e) { URL.revokeObjectURL(objectURL); throw e; }
  }

  async function run() {
    if(running) return;
    running=true; cancelled=false;
    $('start').disabled=true; $('cancel').disabled=false;
    $('issues').hidden = true;
    $('progress').value = 0;
    $('counter').textContent = '';
    $('elapsed').textContent = '0s elapsed';
    const began = Date.now();
    const updateElapsed = () => {
      const seconds = Math.floor((Date.now() - began) / 1000);
      $('elapsed').textContent = seconds < 60 ? `${seconds}s elapsed` : `${Math.floor(seconds / 60)}m ${seconds % 60}s elapsed`;
    };
    const timer = setInterval(updateElapsed, 1000);
    const zip=new ArchiverZip.Builder();
    let total=0, saved=0, failed=0, listedCompletely=false;
    const failedRows: ExportFailure[]=[], rows: ArchiveEntry[]=[], seenIds=new Set<string>();
    const mediaEntries: MediaManifestEntry[]=[];
    let mediaArchiver: InstanceType<typeof ArchiverMedia.Archiver> | undefined;
    let projectFiles: ExportResult['projectFiles'];
    let found: ConversationSummary[]=[];
    const started=new Date().toISOString();
    try {
      let projectName=L.projectTitle(null,url,project.id);
      status('Connecting to your signed-in Firefox tab');
      log('Contacting ChatGPT using the already signed-in browser tab.');
      await connectToChatGPT();
      if (options.includeMedia) {
        const sourceTab=await browser.tabs.get(tabId);
        if(sourceTab.incognito) { options.incremental=false; log('Private Firefox tab: persistent media caching disabled.'); }
        let scope = '';
        if (options.incremental) {
          const answer: {ok:boolean;scope?:string} = await browser.tabs.sendMessage(tabId,{source:'gremlin-project-archiver',action:'scope'});
          scope = answer?.ok ? answer.scope || '' : '';
          if (!scope) log('User/workspace identity unavailable; persistent media reuse disabled for this export.');
        }
        const cache = options.incremental && scope ? new ArchiverCache.BrowserCache() : undefined;
        let rateLimitUntil = 0;
        mediaArchiver = new ArchiverMedia.Archiver(async (attachment, context, step) => {
          for (let attempt = 0; attempt < 4; attempt++) {
            while (!cancelled && rateLimitUntil > Date.now()) {
              const remaining = rateLimitUntil - Date.now();
              step(`Waiting ${Math.ceil(remaining / 1000)}s for ChatGPT’s rate limit`);
              await sleep(remaining);
            }
            if (cancelled) return {ok:false,status:0,error:'Export stopped before retrying this attachment.'};
            step(attempt ? `Retrying download (${attempt + 1})` : 'Downloading');
            const result: MediaDownloadResult = await browser.tabs.sendMessage(tabId,{source:'gremlin-project-archiver',action:'media',attachment,projectId:project.id,...context});
            if (result?.ok) return result;
            if (cancelled) return {ok:false,status:0,error:'Export stopped before retrying this attachment.'};
            if (result?.status === 429) rateLimitUntil = Math.max(rateLimitUntil, Date.now() + 1400 * 2**attempt);
            if (result && result.retryable !== false && (result.status === 429 ? attempt < 3 : attempt < 2 && (result.status === 0 || result.status >= 500))) {
              const delay = result.status === 429 ? 1400 * 2**attempt : 750 * 2**attempt;
              const reason = result.status === 429 ? 'ChatGPT is rate limiting downloads' : `Download failed${result.status ? ` (HTTP ${result.status})` : ''}`;
              step(`${reason}. Retrying in ${(delay / 1000).toFixed(1)}s`);
              log(`  ${safely(ArchiverMedia.mediaName(attachment))}: ${reason}. Retrying in ${(delay / 1000).toFixed(1)}s.`);
              await sleep(delay);
              continue;
            }
            return result || {ok:false,status:0,error:'No response from the Firefox media downloader.'};
          }
          return {ok:false,status:0,error:'Original media retries exhausted.'};
        }, cache, scope, log);
      }
      status('Finding conversations');
      const [maybeDetail,listResult]=await Promise.all([
        request(`/backend-api/gizmos/${encodeURIComponent(project.id)}`,1).catch(()=>null),
        listConversations(project.id)
      ]);
      if(maybeDetail) projectName=L.projectTitle(maybeDetail,url,project.id);
      if (mediaArchiver) {
        status('Finding Project source files');
        let files: MediaReference[] | undefined;
        try { files = await listProjectFiles(maybeDetail, project.id); }
        catch (error) {
          projectFiles = {listingComplete:false,error:errMsg(error),entries:[]};
          log(`Project Sources: ${safely(projectFiles.error)}.`);
        }
        if (files) {
          status('Archiving Project source files');
          const entries = await mediaArchiver.archiveProject(files, project.id, zip, () => cancelled,
            update => showMediaProgress('Project source files', update));
          projectFiles = {listingComplete:true,entries};
          const archived = entries.filter(entry => entry.file).length;
          log(`Project Sources: ${archived} of ${entries.length} files archived.`);
        }
      }
      found=listResult.items;
      listedCompletely=listResult.complete;
      found.sort((a,b)=>L.timestamp(a.create_time).localeCompare(L.timestamp(b.create_time)));
      total=found.length;
      $('progress').max=Math.max(1,total);
      log(`Project: ${projectName}. Found ${total} conversations.`);
      if(total===0 && !cancelled && !projectFiles?.entries.length) throw new Error('No conversations found. Check that you opened the correct Project and have access to its threads.');
      if(cancelled) log('Stop requested during listing. Preparing whatever was retrieved.');
      for(let i=0;i<found.length;i++) {
        if(cancelled) break;
        const item=found[i], id=String(item.id), title=String(item.title || 'Untitled conversation');
        if(seenIds.has(id)) continue;
        seenIds.add(id);
        status(`Exporting conversation ${i+1} of ${total}`);
        $('counter').textContent=`${i+1} / ${total}: ${title}`;
        log(`[${i+1}/${total}] ${safely(title)}`);
        try {
          const response=await request(`/backend-api/conversation/${encodeURIComponent(id)}`) as Conversation | null;
          const nested = response?.conversation;
          const data = response?.mapping ? response : nested?.mapping || nested?.linear_conversation ? nested : response;
          if(!data || (!data.mapping && !data.linear_conversation)) throw new Error('Conversation JSON had no message tree.');
          const attachments = mediaArchiver ? await mediaArchiver.archive({...data,update_time:data.update_time ?? item.update_time},id,zip,()=>cancelled,
            update => { if (update.total) showMediaProgress(`Conversation ${i+1} of ${total} · Attachments`, update); }) : [];
          const rendered=L.renderConversation(attachments.length ? ArchiverMedia.localizeMediaLinks(data,attachments) : data,title,`https://chatgpt.com/c/${id}`,options);
          if(rendered.count===0 && attachments.length===0) throw new Error('No visible messages found; refused to save an empty transcript.');
          const short=id.replace(/[^a-z0-9]/gi,'');
          const file=`conversations/${L.safeName(title)} [${short.slice(0,8)}-${short.slice(-8)}].md`;
          zip.add(file,mediaArchiver ? ArchiverMedia.appendLinks(rendered.markdown,attachments) : rendered.markdown);
          mediaEntries.push(...attachments);
          rows.push({id,title,file,updated:L.timestamp(item.update_time),created:L.timestamp(item.create_time),messages:rendered.count});
          saved++;
          log(`  Saved: ${rendered.count} visible messages.`);
        } catch(e) {
          failed++;
          failedRows.push({id,title,error:errMsg(e)});
          log('  FAILED: '+errMsg(e));
          // Authentication errors indicate the remainder would likely fail too.
          if (/HTTP (401|403)\b/.test(errMsg(e))) {
            log('Authorization failure: stopping rather than requesting more conversations.');
            cancelled=true;
          }
        }
        $('progress').value=i+1;
        if (!cancelled && i+1 < total) await sleep(requestSpacing);
      }
      status('Building ZIP archive');
      $('counter').textContent = 'Preparing the files and index for download…';
      $('cancel').disabled = true;
      // Give Firefox a chance to paint the new status before assembling the ZIP.
      await sleep(0);
      const manifest: ExportResult={
        version:'1.2.0', projectId:project.id, projectName, projectUrl:url,
        startedAt:started, completedAt:new Date().toISOString(), listingComplete:listedCompletely,
        expectedConversations:total, exportedConversations:saved, failedConversations:failed,
        stoppedEarly:cancelled, entries:rows, failures:failedRows,
        note:'Markdown includes visible user and assistant messages only; attached binaries are not included.'
      };
      const allMedia = [...mediaEntries, ...(projectFiles?.entries ?? [])];
      const missingFiles = allMedia.filter(e=>!e.file);
      const missingMedia = missingFiles.length;
      const incompleteMedia = missingMedia > 0 || projectFiles?.listingComplete === false;
      const notAttempted = total-saved-failed;
      const conversationTitles = new Map(rows.map(row => [row.id, row.title]));
      const issueLabel = (entry: MediaManifestEntry) => {
        const title = entry.conversationId ? conversationTitles.get(entry.conversationId) || 'Conversation' : 'Project Sources';
        return safely(`${title} · ${ArchiverMedia.mediaName(entry)}`);
      };
      const reasons: string[] = [];
      if (!listedCompletely) reasons.push('The conversation list is incomplete.');
      if (failed) reasons.push(`${failed} conversation${failed === 1 ? '' : 's'} failed.`);
      if (notAttempted) reasons.push(`${notAttempted} conversation${notAttempted === 1 ? ' was' : 's were'} not attempted.`);
      if (cancelled && !reasons.length && !incompleteMedia) reasons.push('The export was stopped early.');
      if (projectFiles?.listingComplete === false) reasons.push('Could not list Project source files.');
      if (missingMedia) reasons.push(`${missingMedia} attachment reference${missingMedia === 1 ? ' was' : 's were'} unavailable, failed, or skipped.`);
      const partial = cancelled || !listedCompletely || failed > 0 || incompleteMedia;
      const missingByReason = new Map<string, number>();
      for (const entry of missingFiles) {
        const reason = safely(entry.error || 'Unavailable');
        missingByReason.set(reason, (missingByReason.get(reason) ?? 0) + 1);
      }
      const issues = [
        ...failedRows.map(row => `${safely(row.title)}: ${safely(row.error)}`),
        ...missingFiles.map(entry => `${issueLabel(entry)}: ${safely(entry.error || 'Unavailable')}`)
      ];
      if (options.includeMedia) {
        manifest.version='1.4.0'; manifest.options=options; manifest.media=mediaEntries;
        manifest.projectFiles = projectFiles;
        manifest.mediaSummary={total:allMedia.length,downloaded:allMedia.filter(e=>e.status==='downloaded').length,
          reused:allMedia.filter(e=>e.status==='reused').length,unavailable:missingMedia};
        manifest.note='Original media bytes are included where accessible. See media records for unavailable files and failures. No thumbnails are substituted.';
      }
      const index=[`# ${projectName}`,'',`**Project:** ${url}`,'',
        `**Conversations located:** ${total}`,'',`**Successfully exported:** ${saved}`,'',
        `**Failed:** ${failed}`,'',`**Exported:** ${new Date().toISOString()}`,'',
        'This archive contains user and visible assistant text. Media files are not downloaded.','','---',''];
      if(cancelled || !listedCompletely) index.push('**Warning:** Export is incomplete; this is a partial archive.','');
      if(options.includeMedia) {
        const at=index.indexOf('This archive contains user and visible assistant text. Media files are not downloaded.');
        if(at>=0) index[at]=`Original media archived where accessible. ${missingMedia} unavailable, failed or skipped attachment references; see manifest.json.`;
        if(incompleteMedia) index.push('**Warning:** Media archive is incomplete.','');
      }
      for(const row of rows) {
        const label=row.title.replace(/([\\\[\]])/g,'\\$1').replace(/[\r\n]+/g,' ');
        index.push(`- [${label}](${link(row.file)})${row.updated ? ' — updated '+row.updated : ''}`);
      }
      if (projectFiles) {
        index.push('', '## Project source files', '');
        if (projectFiles.error) index.push(`Could not list Project source files. ${safely(projectFiles.error)}`);
        else if (!projectFiles.entries.length) index.push('No Project source files found.');
        else index.push(...ArchiverMedia.projectFileLinks(projectFiles.entries));
      }
      const missingChatMedia = mediaEntries.filter(entry => !entry.file);
      if (missingChatMedia.length) {
        index.push('', '## Missing chat attachments', '');
        for (const entry of missingChatMedia) index.push(`- ${issueLabel(entry)}: ${safely(entry.error || 'Unavailable')}`);
      }
      if(failedRows.length) {
        index.push('','## Failed conversations','');
        for(const f of failedRows) index.push(`- ${safely(f.title)} (${f.id}): ${safely(f.error)}`);
      }
      zip.add('00 - Project Index.md',index.join('\n').trim()+'\n');
      zip.add('manifest.json',JSON.stringify(manifest,null,2)+'\n');
      const blob=zip.finish();
      const base=L.safeName(projectName);
      const tag=partial ? ' - PARTIAL' : '';
      const filename=`${base} [${project.id.slice(-8)}]${tag}.zip`;
      if (partial) {
        $('issues').hidden = false;
        $('issueDetails').textContent = [
          ...reasons,
          ...(projectFiles?.error ? [safely(projectFiles.error)] : []),
          ...[...missingByReason].map(([reason, count]) => `${count} × ${reason}`),
          ...issues.slice(0, 8),
          ...(issues.length > 8 ? [`Plus ${issues.length - 8} more. See the Project Index and manifest.json in the ZIP.`] : [])
        ].join('\n');
      }
      status(asked ? 'Waiting for you to choose where to save the ZIP' : 'Starting the ZIP download');
      $('counter').textContent = filename;
      await doDownload(blob,filename);
      status(partial ? 'Partial archive ready' : 'Archive ready');
      log(`ZIP download started: ${filename}`);
      log(`${saved} exported, ${failed} failed, ${notAttempted} not attempted. ${(blob.size/1024/1024).toFixed(2)} MB.`);
      if (options.includeMedia) log(`Attachments: ${allMedia.length - missingMedia} saved or reused, ${missingMedia} missing.`);
      $('counter').textContent=`${saved} of ${total} conversations saved.${options.includeMedia ? ` ${allMedia.length - missingMedia} of ${allMedia.length} attachment references archived.` : ''}`;
    } catch(e) {
      status('Export failed');
      log('ERROR: '+errMsg(e));
      $('counter').textContent='Nothing was downloaded. Check the log and refresh ChatGPT before retrying.';
    } finally {
      clearInterval(timer);
      updateElapsed();
      $('start').disabled=false;
      $('cancel').disabled=true;
      running=false;
    }
  }

  $('cancel').addEventListener('click',()=>{
    cancelled=true;
    $('cancel').disabled=true;
    log(options.includeMedia ? 'Stop requested: finishing work in progress before saving a partial ZIP.' : 'Stop requested: will save a partial ZIP after current request.');
  });
  $('start').addEventListener('click',run);
  try {
    project=L.parseProjectURL(url);
    if(!Number.isInteger(tabId) || tabId < 0) throw new Error('Invalid Firefox tab ID. Open exporter from the toolbar while viewing ChatGPT.');
    $('projectUrl').textContent=project.url;
    $('status').textContent='Ready';
    run();
  } catch(e) {
    status('Invalid request'); log(errMsg(e)); $('start').disabled=true;
  }
})();
