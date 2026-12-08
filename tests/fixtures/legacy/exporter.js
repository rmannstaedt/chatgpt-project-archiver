/* Firefox Project export controller — no remote server, no Node, no Playwright. */
'use strict';
(async () => {
  const $=id=>document.getElementById(id);
  const L=ArchiverLogic;
  const input=new URLSearchParams(location.search);
  const tabId=Number(input.get('tab'));
  const asked=input.get('ask') !== '0';
  const url=input.get('project') || '';
  let project;
  let running=false, cancelled=false;
  const logBox=$('log');
  function log(text) { logBox.textContent += `[${new Date().toLocaleTimeString()}] ${text}\n`; logBox.scrollTop=logBox.scrollHeight; }
  function status(text) { $('status').textContent=text; }
  function sleep(ms) { return new Promise(resolve => setTimeout(resolve,ms)); }
  function safely(v){return String(v ?? '').replace(/[\r\n]+/g,' ').slice(0,200);}
  function errMsg(e){return String(e && e.message || e || 'Unknown error');}
  function link(filename) { return encodeURI(filename).replace(/\(/g,'%28').replace(/\)/g,'%29'); }

  async function request(path, retries=3) {
    for(let attempt=0; attempt<=retries; attempt++) {
      let response;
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

  async function listConversations(id) {
    const all=new Map(), seen=new Set();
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
      await sleep(450);
    }
    if(cancelled) return {items:[...all.values()],complete:false};
    throw new Error('Project list exceeded 500 pages. Export halted rather than silently losing conversations.');
  }

  async function doDownload(blob, filename) {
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
      const listener=delta=>{
        if(delta.id===dl && delta.state && ['complete','interrupted'].includes(delta.state.current)) {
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
    const zip=new ArchiverZip.Builder();
    let total=0, saved=0, failed=0, listedCompletely=false;
    const failedRows=[], rows=[], seenIds=new Set();
    let found=[];
    const started=new Date().toISOString();
    let projectName=L.projectTitle(null,url,project.id);
    try {
      status('Connecting to your signed-in Firefox tab');
      log('Contacting ChatGPT using the already signed-in browser tab.');
      const test=await browser.tabs.sendMessage(tabId,{source:'gremlin-project-archiver',action:'ping'});
      if(!test || !test.ok) throw new Error('ChatGPT tab is not reachable.');
      status('Finding conversations');
      const [maybeDetail,listResult]=await Promise.all([
        request(`/backend-api/gizmos/${encodeURIComponent(project.id)}`,1).catch(()=>null),
        listConversations(project.id)
      ]);
      if(maybeDetail) projectName=L.projectTitle(maybeDetail,url,project.id);
      found=listResult.items;
      listedCompletely=listResult.complete;
      found.sort((a,b)=>L.timestamp(a.create_time).localeCompare(L.timestamp(b.create_time)));
      total=found.length;
      $('progress').max=Math.max(1,total);
      log(`Project: ${projectName}. Found ${total} conversations.`);
      if(total===0 && !cancelled) throw new Error('No conversations found. Check that you opened the correct Project and have access to its threads.');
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
          const response=await request(`/backend-api/conversation/${encodeURIComponent(id)}`);
          const data=response && response.mapping ? response : response && response.conversation && response.conversation.mapping ? response.conversation : response;
          if(!data || (!data.mapping && !data.linear_conversation)) throw new Error('Conversation JSON had no message tree.');
          const rendered=L.renderConversation(data,title,`https://chatgpt.com/c/${id}`);
          if(rendered.count===0) throw new Error('No visible messages found; refused to save an empty transcript.');
          const short=id.replace(/[^a-z0-9]/gi,'');
          const file=`conversations/${L.safeName(title)} [${short.slice(0,8)}-${short.slice(-8)}].md`;
          zip.add(file,rendered.markdown);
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
        await sleep(950);
      }
      status('Building ZIP archive');
      const manifest={
        version:'1.2.0', projectId:project.id, projectName, projectUrl:url,
        startedAt:started, completedAt:new Date().toISOString(), listingComplete:listedCompletely,
        expectedConversations:total, exportedConversations:saved, failedConversations:failed,
        stoppedEarly:cancelled, entries:rows, failures:failedRows,
        note:'Markdown includes visible user and assistant messages only; attached binaries are not included.'
      };
      const index=[`# ${projectName}`,'',`**Project:** ${url}`,'',
        `**Conversations located:** ${total}`,'',`**Successfully exported:** ${saved}`,'',
        `**Failed:** ${failed}`,'',`**Exported:** ${new Date().toISOString()}`,'',
        'This archive contains user and visible assistant text. Media files are not downloaded.','','---',''];
      if(cancelled || !listedCompletely) index.push('**Warning:** Export is incomplete; this is a partial archive.','');
      for(const row of rows) {
        const label=row.title.replace(/([\\\[\]])/g,'\\$1').replace(/[\r\n]+/g,' ');
        index.push(`- [${label}](${link(row.file)})${row.updated ? ' — updated '+row.updated : ''}`);
      }
      if(failedRows.length) {
        index.push('','## Failed conversations','');
        for(const f of failedRows) index.push(`- ${safely(f.title)} (${f.id}): ${safely(f.error)}`);
      }
      zip.add('00 - Project Index.md',index.join('\n').trim()+'\n');
      zip.add('manifest.json',JSON.stringify(manifest,null,2)+'\n');
      const blob=zip.finish();
      const base=L.safeName(projectName);
      const tag=cancelled || !listedCompletely || failed ? ' - PARTIAL' : '';
      const filename=`${base} [${project.id.slice(-8)}]${tag}.zip`;
      await doDownload(blob,filename);
      status(cancelled || failed || !listedCompletely ? 'Partial archive ready' : 'Archive ready');
      log(`ZIP download started: ${filename}`);
      log(`${saved} exported, ${failed} failed, ${total-saved-failed} not attempted. ${(blob.size/1024/1024).toFixed(2)} MB.`);
      $('counter').textContent='You can inspect 00 - Project Index.md inside the ZIP for details.';
    } catch(e) {
      status('Export failed');
      log('ERROR: '+errMsg(e));
      $('counter').textContent='Nothing was downloaded. Check the log and refresh ChatGPT before retrying.';
    } finally {
      $('start').disabled=false;
      $('cancel').disabled=true;
      running=false;
    }
  }

  $('cancel').addEventListener('click',()=>{cancelled=true; $('cancel').disabled=true; log('Stop requested: will save a partial ZIP after current request.');});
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
