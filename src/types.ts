/** External API records are deliberately optional: ChatGPT's API is undocumented. */
type Timestamp = number | string | null;
type VisibleRole = 'user' | 'assistant';
interface Project { id: string; url: string }
interface ConversationSummary {
  id: string;
  title?: string;
  create_time?: Timestamp;
  update_time?: Timestamp;
}
interface Attachment {
  id?: string;
  name?: string;
  mime_type?: string;
  size?: number;
  [key: string]: unknown;
}
interface MessageMetadata {
  hidden?: boolean;
  is_visually_hidden_from_conversation?: boolean;
  recipient?: string;
  channel?: string;
  attachments?: Attachment[];
  [key: string]: unknown;
}
interface ContentPart {
  content_type?: string;
  type?: string;
  text?: string;
  [key: string]: unknown;
}
interface MessageContent {
  content_type?: string;
  parts?: unknown[];
  text?: string;
  language?: string;
  [key: string]: unknown;
}
interface Message {
  id?: string;
  author?: { role?: string; recipient?: string; channel?: string };
  content?: MessageContent;
  metadata?: MessageMetadata;
  recipient?: string;
  channel?: string;
  hidden?: boolean;
  is_visually_hidden_from_conversation?: boolean;
  end_turn?: boolean;
  create_time?: Timestamp;
}
interface ConversationNode {
  id?: string;
  parent?: string | null;
  children?: string[];
  message?: Message | null;
}
interface Conversation {
  title?: string;
  update_time?: Timestamp;
  mapping?: Record<string, ConversationNode>;
  current_node?: string;
  linear_conversation?: (string | ConversationNode)[];
  conversation?: Conversation;
}
interface VisibleMessage { role: VisibleRole; body: string; created: Timestamp }
interface ExportOptions { showSaveAs: boolean; userName: string; assistantName: string; includeMedia?: boolean; incremental?: boolean }
interface RenderResult { markdown: string; count: number; messages: VisibleMessage[] }
interface ArchiveEntry { id: string; title: string; file: string; updated: string; created: string; messages: number }
interface ExportFailure { id: string; title: string; error: string }
interface ExportResult {
  version: string; projectId: string; projectName: string; projectUrl: string;
  startedAt: string; completedAt: string; listingComplete: boolean;
  expectedConversations: number; exportedConversations: number; failedConversations: number;
  stoppedEarly: boolean; entries: ArchiveEntry[]; failures: ExportFailure[]; note: string;
  media?: MediaManifestEntry[];
  mediaSummary?: { total: number; downloaded: number; reused: number; unavailable: number };
  projectFiles?: { listingComplete: boolean; error?: string; entries: MediaManifestEntry[] };
  options?: ExportOptions;
}
type APIResult = { ok: true; status: number; data: unknown } | { ok: false; status: number; error: string };
interface ArchiveRequest { source: 'gremlin-project-archiver'; action: 'ping' | 'api' | 'media' | 'scope'; path?: string; attachment?: MediaReference; conversationId?: string; projectId?: string }
interface Session { token: string; accountId: string; cacheScope?: string }
interface SessionResponse { accessToken?: string; access_token?: string; account?: { id?: string }; activeAccountId?: string; accountId?: string; user?: { id?: string } }
interface ZipEntry { filename: Uint8Array<ArrayBuffer>; crc: number; length: number; offset: number; date: number; time: number }
declare const content: { fetch: typeof fetch } | undefined;
declare const module: { exports: unknown } | undefined;

type MediaKind = 'image' | 'video' | 'audio' | 'file';
interface MediaReference {
  key: string;
  source: string;
  fileId?: string;
  sandboxPath?: string;
  kind: MediaKind;
  name?: string;
  mimeType?: string;
  size?: number;
  width?: number;
  height?: number;
  format?: string;
  messageId?: string;
  location: string;
  sourceReferences?: string[];
  locations?: string[];
  metadata?: Record<string, string | number | boolean | null>;
  unavailableReason?: string;
}
interface DownloadedMedia {
  bytes: ArrayBuffer;
  name: string;
  mimeType: string;
  resolver: string;
  sha256: string;
}
interface MediaDownloadAttempt { route: string; stage: 'resolver' | 'download'; status: number }
type MediaDownloadResult = { ok: true; media: Omit<DownloadedMedia, 'sha256'> }
  | { ok: false; status: number; error: string; retryable?: boolean; attempts?: MediaDownloadAttempt[] };
interface MediaManifestEntry extends MediaReference {
  conversationId?: string;
  projectId?: string;
  status: 'downloaded' | 'reused' | 'unavailable' | 'failed' | 'skipped';
  file?: string;
  bytes?: number;
  sha256?: string;
  resolver?: string;
  error?: string;
  attempts?: MediaDownloadAttempt[];
}
interface MediaProgress {
  completed: number;
  total: number;
  active: { name: string; step: string }[];
}
interface MediaCache {
  get(key: string): Promise<DownloadedMedia | undefined>;
  put(key: string, value: DownloadedMedia): Promise<void>;
  clear(): Promise<void>;
}
