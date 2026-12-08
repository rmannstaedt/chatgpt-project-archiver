/** Media discovery adds to the existing selected branch; text filtering stays in logic.ts. */
const ArchiverMedia = (() => {
  const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
  const str = (value: unknown): string | undefined => typeof value === 'string' && value ? value : undefined;
  const number = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  function kindOf(type: string): MediaKind {
    return type.includes('video') ? 'video' : type.includes('audio') ? 'audio' : type.includes('image') ? 'image' : 'file';
  }
  function sourceReference(source: string): string {
    if (source.startsWith('data:')) return source.slice(0, source.indexOf(',') + 1) + '[inline data omitted]';
    if (source.startsWith('/backend-api/')) return source.split(/[?#]/)[0];
    try { const url = new URL(source); return ['https:', 'http:'].includes(url.protocol) ? url.origin + url.pathname : source.slice(0, 1000); }
    catch { return source.slice(0, 1000); }
  }
  function fileIdFrom(source: string | undefined): string | undefined {
    if (!source) return;
    const pointer = /^(?:sediment|file-service):\/\/([a-zA-Z0-9_-]+)$/.exec(source);
    if (pointer && pointer[1] !== 'file_upload') return pointer[1];
    if (/^file[-_][a-zA-Z0-9_-]+$/.test(source) && source !== 'file_upload') return source;
    // Estuary URLs in rendered content can be previews. Re-resolve the file ID
    // for an original and never fetch the display URL or keep its signature.
    try {
      const url = new URL(source, 'https://chatgpt.com');
      const id = url.searchParams.get('id');
      if (url.origin === 'https://chatgpt.com' && url.pathname === '/backend-api/estuary/content'
          && id && /^file[-_][a-zA-Z0-9_-]+$/.test(id) && id !== 'file_upload') return id;
    } catch { /* Not a recognized file reference. */ }
  }
  function projectFiles(detail: unknown): MediaReference[] | undefined {
    if (!object(detail)) return;
    const item = object(detail.item) ? detail.item : {};
    const gizmo = object(detail.gizmo) ? detail.gizmo : {};
    const itemGizmo = object(item.gizmo) ? item.gizmo : {};
    const candidates = [[detail, 'files'], [gizmo, 'gizmo.files'], [item, 'item.files'], [itemGizmo, 'item.gizmo.files']] as const;
    const list = candidates.find(([owner]) => Array.isArray(owner.files) && owner.files.length > 0)
      ?? candidates.find(([owner]) => Array.isArray(owner.files));
    if (!list) return;
    const [owner, path] = list;
    const files = owner.files as unknown[];
    return files.map((raw, index) => {
      const file = object(raw) ? raw : {};
      const fileId = fileIdFrom(str(file.file_id)) ?? fileIdFrom(str(file.id));
      const type = str(file.mime_type) ?? str(file.type);
      const mimeType = type?.includes('/') ? type : undefined;
      const location = `${path}[${index}]`;
      return {
        key: fileId ? `file:${fileId}` : `project-source:${location}`,
        source: fileId ?? str(file.id) ?? location,
        fileId, kind: kindOf(mimeType || ''), name: str(file.name) ?? str(file.file_name), mimeType,
        size: number(file.size) ?? number(file.size_bytes), location,
        unavailableReason: fileId ? undefined : 'ChatGPT did not expose a downloadable file ID for this Project source.'
      };
    });
  }
  function projectFromSidebar(page: unknown, projectId: string): unknown {
    if (!object(page) || !Array.isArray(page.items)) throw new Error('ChatGPT returned an unexpected Project sidebar response.');
    return page.items.find((item: unknown) => {
      if (!object(item)) return false;
      const gizmo = object(item.gizmo) ? item.gizmo : item;
      const project = object(gizmo.gizmo) ? gizmo.gizmo : gizmo;
      return project.id === projectId;
    });
  }
  /** Touch real Markdown links only; preserve fenced, indented and inline code examples. */
  function mapMarkdownLinks(text: string, replace: (source: string, image: boolean, label: string) => string): string {
    const replaceLinks = (part: string) => part.replace(/(!?\[([^\]\n]*)\]\()<?(sandbox:\/[^\s)>]+|(?:https:\/\/chatgpt\.com)?\/backend-api\/estuary\/content\?[^\s)>]+)>?(\))/g,
      (_whole, prefix: string, label: string, source: string, suffix: string) => prefix + replace(source, prefix.startsWith('!'), label) + suffix);
    const replaceParagraph = (paragraph: string) => {
      // Backtick runs must match exactly; a code span may cross a line break.
      const code = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;
      let result = '', end = 0;
      for (const match of paragraph.matchAll(code)) {
        result += replaceLinks(paragraph.slice(end, match.index)) + match[0];
        end = match.index! + match[0].length;
      }
      return result + replaceLinks(paragraph.slice(end));
    };
    let fence = '', fenceLength = 0;
    const output: string[] = [], paragraph: string[] = [];
    const flush = () => { if (paragraph.length) { output.push(replaceParagraph(paragraph.join('\n'))); paragraph.length = 0; } };
    for (const line of text.split('\n')) {
      const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence) {
        output.push(line);
        if (marker && marker[1][0] === fence && marker[1].length >= fenceLength && !marker[2].trim()) fence = '';
      } else if (marker && (marker[1][0] !== '`' || !marker[2].includes('`'))) {
        flush(); fence = marker[1][0]; fenceLength = marker[1].length; output.push(line);
      } else if (!line.trim() || /^(?: {4}|\t)/.test(line)) {
        flush(); output.push(line);
      } else paragraph.push(line);
    }
    flush();
    return output.join('\n');
  }
  function discover(data: Conversation): MediaReference[] {
    const results: MediaReference[] = [];
    const messages = ArchiverLogic.orderedMessages(data);
    const selected = new Set(messages.filter(message => ArchiverLogic.visible(message))
      .map(message => str(message.metadata?.selected_image_message_id)).filter(Boolean));
    const selectedImages = selected.size ? Object.entries(data.mapping ?? {}).flatMap(([nodeId, node]) => {
      const message = node?.message;
      return message && (selected.has(nodeId) || selected.has(message.id)) && !messages.includes(message) ? [message] : [];
    }) : [];
    [...messages, ...selectedImages].forEach((message, index) => {
      // A generated image can be delivered as a tool's multimodal result. Only
      // asset parts from that result are eligible; its tool text is never exported.
      const toolChannel = String(message.channel || message.metadata?.channel || message.author?.channel || '').trim().toLowerCase();
      const toolMedia = message.author?.role === 'tool' && ['multimodal_text','image_asset_pointer','audio_asset_pointer','video_asset_pointer','execution_output'].includes(message.content?.content_type || '')
        && !message.hidden && !message.metadata?.hidden && !message.is_visually_hidden_from_conversation
        && !message.metadata?.is_visually_hidden_from_conversation && ['', 'final', 'commentary'].includes(toolChannel);
      if (!ArchiverLogic.visible(message) && !toolMedia) return;
      const messageId = message.id || `message-${index}`;
      const seen = new Set<string>();
      const byKey = new Map<string, MediaReference>();
      function visit(value: unknown, location: string, inherited: MediaKind = 'file', preview = false): void {
        if (Array.isArray(value)) { value.forEach((item, i) => visit(item, `${location}[${i}]`, inherited, preview)); return; }
        if (typeof value === 'string' && preview) { visit({asset_pointer:value,content_type:inherited+'_asset_pointer'},location,inherited,true); return; }
        if (!object(value)) return;
        const type = str(value.content_type) || str(value.type) || str(value.mime_type) || '';
        const kind = type ? kindOf(type) : inherited;
        const isPreview = preview || /thumbnail|preview|poster|frames_asset_pointers/.test(location);
        const sources = [value.asset_pointer, value.video_container_asset_pointer, value.audio_asset_pointer,
          value.file_id, location.startsWith('metadata.attachments') ? value.id : undefined,
          value.original_url, value.download_url, value.image_url].map(str);
        const source = sources.find(candidate => fileIdFrom(candidate)) || sources.find(Boolean);
        const isMedia = /image|audio|video|file|attachment/.test(type) || location.startsWith('metadata.attachments');
        const uploadPlaceholder = source === 'file-service://file_upload' || source === 'file_upload';
        if (!uploadPlaceholder && (source || isMedia && !['multimodal_text', 'text_audio', 'audio_transcription', 'text'].includes(type))) {
          const pointer = source || `(unavailable ${type || kind})`;
          const fileId = fileIdFrom(source);
          const key = fileId ? `file:${fileId}` : sourceReference(pointer);
          const metadata: Record<string, string | number | boolean | null> = {};
          for (const field of ['duration','duration_seconds','expiry_datetime']) {
            const item=value[field]; if (typeof item==='string' || typeof item==='number') metadata[field]=item;
          }
          if (object(value.metadata)) for (const group of ['generation','dalle']) {
            const details=value.metadata[group];
            if (object(details)) for (const field of ['gen_id','seed','transparent_background','orientation']) {
              const item=details[field]; if (typeof item==='string' || typeof item==='number' || typeof item==='boolean') metadata[group+'.'+field]=item;
            }
          }
          const found: MediaReference = { key, source: sourceReference(pointer), fileId, kind, messageId, location,
            sourceReferences:[sourceReference(pointer)],locations:[location],metadata,
            name: str(value.name) || str(value.file_name), mimeType: str(value.mime_type),
            size: number(value.size_bytes) ?? number(value.size), width: number(value.width), height: number(value.height), format: str(value.format),
            unavailableReason: isPreview ? 'Only a thumbnail, preview or video frame is exposed; original was not substituted.'
              : !fileId ? source ? 'No supported original-file reference; direct display URLs are not assumed to be originals.' : 'No original-file reference is exposed.' : undefined };
          const existing=byKey.get(key);
          if (!existing) {
            seen.add(key);
            results.push(found); byKey.set(key,found);
          } else {
            if (!existing.sourceReferences!.includes(found.source)) existing.sourceReferences!.push(found.source);
            existing.locations!.push(location);
            if (!isPreview) {
              for (const field of ['name','mimeType','size','width','height','format'] as const) {
                if (found[field] !== undefined && existing[field] === undefined) Object.assign(existing,{[field]:found[field]});
              }
              Object.assign(existing.metadata!,metadata);
              if (!found.unavailableReason && existing.unavailableReason) Object.assign(existing,{...found,sourceReferences:existing.sourceReferences,locations:existing.locations});
            }
          }
        }
        for (const [key, child] of Object.entries(value)) {
          if (key === 'metadata' || /thumbnail|preview|poster|frames_asset_pointers/.test(key)) continue;
          if (object(child) || Array.isArray(child)) visit(child, `${location}.${key}`, kind, isPreview);
          else if (typeof child === 'string' && ['audio_asset_pointer','video_container_asset_pointer'].includes(key) && child !== source) {
            visit({asset_pointer:child,content_type:key.includes('video')?'video_asset_pointer':'audio_asset_pointer'},`${location}.${key}`,kind,isPreview);
          }
        }
        // A preview alongside a real original is redundant. A preview-only
        // representation still tells the user why an original could not be saved.
        const hasOriginal = !isPreview && fileIdFrom(source) && !(kind === 'video' && source === value.audio_asset_pointer);
        if (!hasOriginal) for (const key of ['thumbnail', 'preview', 'poster', 'frames_asset_pointers']) {
          if (value[key] !== undefined) visit(value[key], `${location}.${key}`, kind, true);
        }
      }
      if (message.content?.content_type !== 'execution_output') visit(message.content, 'content');
      visit(message.metadata?.attachments, 'metadata.attachments');
      if (ArchiverLogic.visible(message)) {
        const byFile = message.metadata?.content_references_by_file;
        const references = object(byFile) ? Object.values(byFile).flat() : [];
        references.forEach((value, referenceIndex) => {
          if (object(value) && (fileIdFrom(str(value.file_id)) || fileIdFrom(str(value.asset_pointer)))) {
            visit(value, `metadata.content_references_by_file[${referenceIndex}]`);
          }
        });
      }
      if (toolMedia && message.content?.content_type === 'execution_output') {
        const aggregate=message.metadata?.aggregate_result;
        if (object(aggregate) && Array.isArray(aggregate.messages)) aggregate.messages.forEach((output,i)=>{
          if (object(output) && output.message_type === 'image' && typeof output.image_url === 'string') {
            visit({content_type:'image_asset_pointer',asset_pointer:output.image_url,width:output.width,height:output.height},`metadata.aggregate_result.messages[${i}]`,'image');
          }
        });
      }
      if (ArchiverLogic.visible(message) && message.content?.content_type !== 'code') {
        mapMarkdownLinks(ArchiverLogic.contentMarkdown(message), (source, image, label) => {
          if (!source.startsWith('sandbox:')) {
            const fileId = fileIdFrom(source);
            if (fileId) visit({asset_pointer:source,content_type:image?'image_asset_pointer':'file_asset_pointer',name:label}, 'content.markdown');
            return source;
          }
          let path = source.slice('sandbox:'.length);
          try { path = decodeURIComponent(path); } catch { /* Keep source as-is for the manifest. */ }
          if (!seen.has(source)) {
            seen.add(source);
            let unavailableReason: string | undefined;
            if (/^\/?[a-z]:[/\\]/i.test(path)) unavailableReason = 'The link points to a local Windows file. ChatGPT does not provide a downloadable copy.';
            else if (!path.startsWith('/mnt/data/') || path.split('/').includes('..')) unavailableReason = 'Unsupported sandbox path.';
            else if (!message.id) unavailableReason = 'Sandbox download requires the original message ID.';
            results.push({key:`sandbox:${messageId}:${path}`,source,sandboxPath:path,kind:kindOf(/\.(png|jpe?g|webp|gif|avif)$/i.test(path)?'image':/\.(mp4|webm|mov)$/i.test(path)?'video':/\.(wav|mp3|ogg|m4a)$/i.test(path)?'audio':'file'),
              name:path.split(/[/\\]/).pop(),messageId,location:'content.markdown',unavailableReason});
          }
          return source;
        });
      }
    });
    return results;
  }
  function localizeMediaLinks(data: Conversation, entries: MediaManifestEntry[]): Conversation {
    const copy = structuredClone(data);
    const referencesByMessage = new Map<string, MediaManifestEntry[]>();
    for (const entry of entries) {
      if (entry.messageId === undefined) continue;
      const refs = referencesByMessage.get(entry.messageId);
      if (refs) refs.push(entry);
      else referencesByMessage.set(entry.messageId, [entry]);
    }
    ArchiverLogic.orderedMessages(copy).forEach((message,index) => {
      if (!ArchiverLogic.visible(message) || message.content?.content_type === 'code') return;
      const refs = referencesByMessage.get(message.id || `message-${index}`);
      // A recognized display URL also needs handling when its original is absent.
      const rewrite = (text: string) => mapMarkdownLinks(text, source => {
        const fileId = fileIdFrom(source);
        const entry = refs?.find(e => fileId ? e.fileId === fileId : e.source === source);
        if (entry?.file) return markdownPath(entry.file.replace(/^conversations\//, ''));
        if (fileId) return '#archived-attachments';
        return source;
      });
      if (Array.isArray(message.content?.parts)) message.content.parts = message.content.parts.map((part, partIndex) => {
        if (typeof part === 'string') return rewrite(part);
        const location = `content.parts[${partIndex}]`;
        const entry = refs?.find(ref => ref.file && ref.kind === 'image' && ref.locations?.includes(location));
        if (!entry?.file) return part;
        const name = markdownLabel(entry.name || 'Image attachment');
        return `![${name}](${markdownPath(entry.file.replace(/^conversations\//, ''))})`;
      });
      if (typeof message.content?.text === 'string') message.content.text = rewrite(message.content.text);
    });
    return copy;
  }
  const markdownPath = (path: string) => path.split('/').map(segment => encodeURIComponent(segment).replace(/[()]/g, c => c === '(' ? '%28' : '%29')).join('/');
  const markdownLabel = (label: string) => label.replace(/[\r\n]+/g, ' ').replace(/[\\[\]<>]/g, '\\$&');
  async function digest(bytes: ArrayBuffer): Promise<string> {
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function assetName(name: string, mimeType: string): string {
    const base = name.split(/[\\/]/).pop() || 'attachment';
    const extensions: Record<string, string> = { 'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp','image/gif':'.gif','image/avif':'.avif','image/svg+xml':'.svg','video/mp4':'.mp4','video/webm':'.webm','audio/mpeg':'.mp3','audio/wav':'.wav','audio/ogg':'.ogg','audio/mp4':'.m4a','application/pdf':'.pdf','application/zip':'.zip' };
    const extension = /\.[a-zA-Z0-9]{1,10}$/.exec(base)?.[0] || extensions[mimeType.split(';')[0]] || '.bin';
    const stem = base.endsWith(extension) ? base.slice(0, -extension.length) : base;
    return ArchiverLogic.safeName(stem).slice(0, 80) + extension;
  }
  function appendLinks(markdown: string, entries: MediaManifestEntry[]): string {
    if (!entries.length) return markdown;
    const escape = markdownLabel;
    const lines = [markdown.trimEnd(), '', '## Archived attachments', ''];
    for (const e of entries) {
      const name = escape(e.name || e.fileId || `${e.kind} attachment`);
      const label = e.messageId ? `${name} (${escape(e.messageId)})` : name;
      if (e.file) {
        const relative = e.file.replace(/^conversations\//, '');
        const link = markdownPath(relative);
        lines.push(e.kind === 'image' ? `![${label}](${link})` : `- [${label}](${link})`);
      } else lines.push(`- ${label}: ${escape(e.error || e.unavailableReason || 'Unavailable')}`);
      lines.push('');
    }
    return lines.join('\n').trimEnd() + '\n';
  }
  function projectFileLinks(entries: MediaManifestEntry[]): string[] {
    return entries.map(entry => {
      const label = markdownLabel(entry.name || entry.fileId || 'Project source');
      return entry.file ? `- [${label}](${markdownPath(entry.file)})` : `- ${label}: ${markdownLabel(entry.error || 'Unavailable')}`;
    });
  }
  function mediaName(reference: MediaReference): string {
    return reference.name || reference.fileId || `${reference.kind} attachment`;
  }
  class Archiver {
    private downloaded = new Map<string, DownloadedMedia>();
    private cacheWarning = false;
    constructor(private download: (ref: MediaReference, context: {conversationId?: string; projectId?: string}, step: (text: string) => void) => Promise<MediaDownloadResult>,
      private cache: MediaCache | undefined, private scope: string, private log: (text: string) => void) {}
    private warn(error: unknown): void {
      if (!this.cacheWarning) { this.log(`Media cache unavailable; continuing with original downloads (${String(error)}).`); this.cacheWarning = true; }
    }
    async archive(data: Conversation, conversationId: string, zip: InstanceType<typeof ArchiverZip.Builder>, cancelled: () => boolean,
      progress?: (update: MediaProgress) => void): Promise<MediaManifestEntry[]> {
      return this.archiveReferences(discover(data), {conversationId}, `conversations/assets/${ArchiverLogic.safeName(conversationId)}`, zip, cancelled, progress, data.update_time);
    }
    async archiveProject(files: MediaReference[], projectId: string, zip: InstanceType<typeof ArchiverZip.Builder>, cancelled: () => boolean,
      progress?: (update: MediaProgress) => void): Promise<MediaManifestEntry[]> {
      return this.archiveReferences(files, {projectId}, 'project-files', zip, cancelled, progress);
    }
    private async archiveReferences(references: MediaReference[], context: {conversationId?: string; projectId?: string},
      folder: string, zip: InstanceType<typeof ArchiverZip.Builder>, cancelled: () => boolean,
      progress?: (update: MediaProgress) => void, revision?: Timestamp): Promise<MediaManifestEntry[]> {
      const entries: MediaManifestEntry[] = references.map(reference => ({...reference, ...context, status:'unavailable'}));
      const groups = new Map<string, MediaManifestEntry[]>();
      let completed = 0;
      const active = new Map<string, MediaProgress['active'][number]>();
      const report = () => progress?.({completed, total:entries.length, active:[...active.values()]});
      for (const entry of entries) {
        if (entry.unavailableReason) { entry.error = entry.unavailableReason; completed++; continue; }
        const key = entry.sandboxPath ? JSON.stringify([context.conversationId,entry.key,revision ?? '']) : entry.key;
        const group = groups.get(key);
        if (group) group.push(entry);
        else groups.set(key,[entry]);
      }
      const queue = groups.entries();
      report();
      const worker = async () => {
        for (const [key, group] of queue) {
          const entry = group[0];
          const step = (text: string) => { active.set(key,{name:mediaName(entry),step:text}); report(); };
          await this.archiveFile(entry, key, context, folder, zip, cancelled, step, revision);
          for (const duplicate of group.slice(1)) {
            if (entry.file && duplicate.size !== undefined && duplicate.size !== entry.bytes) {
              duplicate.status = 'failed';
              duplicate.error = `Original size mismatch: expected ${duplicate.size}, received ${entry.bytes} bytes.`;
            } else {
              Object.assign(duplicate,{file:entry.file, bytes:entry.bytes, sha256:entry.sha256, resolver:entry.resolver,
                name:entry.file ? entry.name : duplicate.name, mimeType:entry.file ? entry.mimeType : duplicate.mimeType,
                status:entry.file ? 'reused' : entry.status, error:entry.error, attempts:entry.attempts});
            }
          }
          completed += group.length;
          active.delete(key);
          report();
        }
      };
      // Two independent files can transfer together. Never start multiple
      // downloads for the same file within this folder.
      await Promise.all([worker(), worker()]);
      return entries;
    }
    private async archiveFile(entry: MediaManifestEntry, identityKey: string, context: {conversationId?: string; projectId?: string},
      folder: string, zip: InstanceType<typeof ArchiverZip.Builder>, cancelled: () => boolean, step: (text: string) => void,
      revision?: Timestamp): Promise<void> {
      const skip = () => {
        entry.status = 'skipped';
        entry.error = 'Export stopped before this attachment was downloaded.';
      };
      if (cancelled()) { skip(); return; }
      const cacheKey = JSON.stringify([this.scope, identityKey]);
      const cache = this.scope && (!entry.sandboxPath || revision != null) ? this.cache : undefined;
      try {
        let value = this.downloaded.get(identityKey), reused = Boolean(value);
        if (!value && cache) {
          step('Checking cached copy');
          try {
            const cached = await cache.get(cacheKey);
            if (cached && cached.bytes instanceof ArrayBuffer && (entry.size === undefined || cached.bytes.byteLength === entry.size)
                && cached.sha256 === await digest(cached.bytes)) { value = cached; reused = true; }
          } catch (error) { this.warn(error); }
        }
        if (value && entry.size !== undefined && entry.size !== value.bytes.byteLength) { value = undefined; reused = false; }
        if (!value) {
          if (cancelled()) { skip(); return; }
          step('Downloading');
          const result = await this.download(entry, context, step);
          if (!result.ok) {
            entry.status = cancelled() && result.status===0 ? 'skipped' : result.status === 404 || result.status === 410 ? 'unavailable' : 'failed';
            entry.error = result.error;
            entry.attempts = result.attempts;
            return;
          }
          if (entry.size !== undefined && entry.size !== result.media.bytes.byteLength) {
            entry.status = 'failed';
            entry.error = `Original size mismatch: expected ${entry.size}, received ${result.media.bytes.byteLength} bytes.`;
            return;
          }
          step('Verifying downloaded bytes');
          value = { ...result.media, sha256: await digest(result.media.bytes) };
          if (cache) {
            step('Saving cached copy');
            try { await cache.put(cacheKey, value); } catch (error) { this.warn(error); }
          }
        }
        this.downloaded.set(identityKey, value);
        step('Adding to ZIP');
        const identity = await digest(new TextEncoder().encode(entry.key).buffer);
        const file = `${folder}/${identity.slice(0, 24)}-${assetName(value.name || entry.name || 'attachment', value.mimeType)}`;
        zip.add(file, value.bytes);
        Object.assign(entry, {status:reused?'reused':'downloaded', file, bytes:value.bytes.byteLength,
          sha256:value.sha256, resolver:value.resolver, name:value.name, mimeType:value.mimeType});
      } catch {
        entry.status = 'failed';
        entry.error = 'Could not retrieve or store original bytes; refresh the signed-in tab and retry.';
      }
    }
  }
  return { discover, digest, appendLinks, assetName, localizeMediaLinks, projectFiles, projectFromSidebar, projectFileLinks, mediaName, Archiver };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ArchiverMedia;
