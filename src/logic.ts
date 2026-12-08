/* Pure extraction / Markdown helpers. No network calls or browser dependencies. */
'use strict';
const ArchiverLogic = (() => {
  const EXCLUDED_TYPES = new Set([
    'thoughts','reasoning_recap','analysis','tool_response','execution_output',
    'model_editable_context','tool_call','tool_use', 'computer', 'computer_call'
  ]);
  const VISIBLE_CHANNELS = new Set(['final','commentary']);
  const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

  function parseProjectURL(raw: unknown): Project {
    let u;
    try { u = new URL(String(raw).trim()); } catch { throw new Error('Invalid URL.'); }
    if (u.protocol !== 'https:' || !['chatgpt.com', 'www.chatgpt.com'].includes(u.hostname))
      throw new Error('A ChatGPT Project URL must use https://chatgpt.com/.');
    const m = u.pathname.match(/(?:^|\/)g\/(g-p-[a-f0-9]{32})(?:-[^/]*)?(?:\/|$)/i);
    if (!m) throw new Error('Could not find a Project ID (g-p-...) in the URL.');
    return { url: u.toString(), id: m[1] };
  }

  function safeName(name: unknown, fallback = 'Untitled') {
    let s = String(name || fallback).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').trim();
    if (s.length > 115) s = s.slice(0,115).trim().replace(/[. ]+$/g,'');
    if (!s) s = fallback;
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(s)) s = '_' + s;
    return s;
  }

  function orderedMessages(data: Conversation): Message[] {
    if (Array.isArray(data.linear_conversation) && data.linear_conversation.length) {
      const mapping: Record<string, ConversationNode> = isObj(data.mapping) ? data.mapping : {};
      return data.linear_conversation.map(entry => {
        if (isObj(entry) && isObj(entry.message)) return entry.message;
        const id = typeof entry === 'string' ? entry : entry && entry.id;
        return id && mapping[id] ? mapping[id].message : null;
      }).filter((m): m is Message => Boolean(m));
    }
    const mapping: Record<string, ConversationNode> = isObj(data.mapping) ? data.mapping : {};
    const keys = Object.keys(mapping);
    if (data.current_node && mapping[data.current_node]) {
      const chain: Message[] = [], visited = new Set<string>();
      let id: string | null | undefined = data.current_node;
      while (id && mapping[id] && !visited.has(id)) {
        visited.add(id);
        if (mapping[id].message) chain.push(mapping[id].message!);
        id = mapping[id].parent;
      }
      if (chain.length) return chain.reverse();
    }
    const root = keys.find(id => isObj(mapping[id]) && (mapping[id].parent == null));
    if (root) {
      const chain: Message[] = [], seen = new Set<string>();
      let id: string | null | undefined = root;
      while (id && mapping[id] && !seen.has(id)) {
        seen.add(id);
        const node: ConversationNode = mapping[id];
        if (node.message) chain.push(node.message);
        const children = Array.isArray(node.children) ? node.children : [];
        id = children.length ? children[children.length - 1] : null;
      }
      return chain;
    }
    return keys.map(k => mapping[k] && mapping[k].message).filter((m): m is Message => Boolean(m));
  }

  function visible(message: Message | null | undefined): message is Message & { author: { role: VisibleRole } } {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return false;
    const role = message.author && message.author.role;
    if (role !== 'user' && role !== 'assistant') return false;
    const meta = isObj(message.metadata) ? message.metadata : {};
    if (message.is_visually_hidden_from_conversation || meta.is_visually_hidden_from_conversation) return false;
    if (message.hidden === true || meta.hidden === true) return false;
    const type = String((message.content && message.content.content_type) || '').toLowerCase();
    if (EXCLUDED_TYPES.has(type)) return false;
    if (role === 'assistant') {
      const recipient = String(message.recipient || (message.author && message.author.recipient) || meta.recipient || '').toLowerCase().trim();
      if (recipient && recipient !== 'all') return false;
      const channel = String(message.channel || meta.channel || (message.author && message.author.channel) || '').toLowerCase().trim();
      if (channel && !VISIBLE_CHANNELS.has(channel)) return false;
      // Assistant content_type=code is how shell tool invocations appear in
      // some exports. A code fence inside a final TEXT response remains intact.
      if (type === 'code' && !(message.end_turn === true && channel === 'final')) return false;
    }
    return true;
  }

  function contentMarkdown(message: Message) {
    const content: MessageContent = isObj(message.content) ? message.content : {};
    const type = String(content.content_type || '').toLowerCase();
    function convertPart(part: unknown) {
      if (typeof part === 'string') return part;
      if (!isObj(part)) return '';
      const kind = String(part.content_type || part.type || '').toLowerCase();
      if (kind.includes('image')) return '[image attachment]';
      if (kind.includes('audio')) return '[audio attachment]';
      if (kind.includes('video')) return '[video attachment]';
      if (kind.includes('file')) return '[file attachment]';
      return typeof part.text === 'string' ? part.text : '';
    }
    if (type === 'code') {
      const body = String(content.text || '').replace(/\n$/, '');
      const lang = /^[a-z0-9+#_.-]*$/i.test(content.language || '') ? (content.language || '') : '';
      return body ? `\`\`\`${lang}\n${body}\n\`\`\`` : '';
    }
    if (Array.isArray(content.parts)) return content.parts.map(convertPart).filter(Boolean).join('\n\n').trim();
    if (typeof content.text === 'string') return content.text.trim();
    return '';
  }

  function extractVisibleMessages(data: Conversation): VisibleMessage[] {
    const result: VisibleMessage[] = [];
    for (const m of orderedMessages(data)) {
      if (!visible(m)) continue;
      const body = contentMarkdown(m);
      if (!body) continue;
      result.push({ role: m.author.role, body, created: m.create_time || null });
    }
    return result;
  }

  function renderConversation(data: Conversation, fallback: string, sourceUrl: string, speakers?: Pick<ExportOptions, 'userName' | 'assistantName'>): RenderResult {
    const title = String(data.title || fallback || 'Untitled conversation').replace(/[\r\n]+/g, ' ').trim();
    const messages = extractVisibleMessages(data);
    const out = [`# ${title}`, '', `[Open conversation](${sourceUrl})`, '', '---', ''];
    for (const m of messages) {
      const name = m.role === 'user' ? speakers?.userName || 'You' : speakers?.assistantName || 'Assistant';
      out.push('## ' + name.replace(/[\r\n]+/g, ' '), '', m.body, '', '');
    }
    return { markdown: out.join('\n').trim() + '\n', count: messages.length, messages };
  }

  function parseProjectPage(value: unknown): { items: ConversationSummary[]; next: string | null } {
    const obj = isObj(value) ? value : {};
    const list = Array.isArray(obj.items) ? obj.items :
      isObj(obj.conversations) && Array.isArray(obj.conversations.items) ? obj.conversations.items : null;
    if (!list) throw new Error('Unexpected Project API response: no conversation items list.');
    const items = list.filter((v): v is ConversationSummary => isObj(v) && typeof v.id === 'string' && Boolean(v.id));
    const box = isObj(obj.conversations) ? obj.conversations : obj;
    const hasMore = typeof box.has_more === 'boolean' ? box.has_more :
      (typeof obj.has_more === 'boolean' ? obj.has_more : null);
    const next = box.next_cursor ?? box.cursor ?? obj.next_cursor ?? obj.cursor ?? null;
    if (hasMore === true && (next === null || next === undefined || next === ''))
      throw new Error('The Project API says more pages exist but did not return a cursor. Stopping rather than omitting conversations.');
    return { items, next: hasMore === false ? null : next == null || next === '' ? null : String(next) };
  }

  function projectTitle(detail: unknown, url: string, id: string) {
    const d = detail as { gizmo?: { gizmo?: { display?: {name?: string}; name?: string }; display?: {name?: string}; name?: string }; item?: { gizmo?: { display?: {name?: string}; name?: string } }; display?: {name?: string}; name?: string } | null;
    const g = d && (d.gizmo && (d.gizmo.gizmo || d.gizmo) || d.item && d.item.gizmo || d);
    const actual = g && (g.display && g.display.name || g.name);
    if (actual && typeof actual === 'string') return actual;
    const slug = new URL(url).pathname.match(/g-p-[a-f0-9]{32}-([^/]+)/i);
    return slug ? decodeURIComponent(slug[1]).replace(/-/g,' ') : `Project ${id.slice(-8)}`;
  }

  function timestamp(v: unknown) {
    if (v == null || v === '') return '';
    if (typeof v === 'number') {
      const d = new Date(v < 1e11 ? v * 1000 : v);
      return Number.isNaN(d.getTime()) ? '' : d.toISOString();
    }
    return String(v);
  }

  return { parseProjectURL, safeName, orderedMessages, visible, contentMarkdown, extractVisibleMessages,
    renderConversation, parseProjectPage, projectTitle, timestamp };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ArchiverLogic;
