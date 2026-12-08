# ChatGPT Project Archiver

A Firefox extension that backs up a ChatGPT Project as a local ZIP. It exports
conversations as Markdown and downloads original chat attachments and Project
source files when ChatGPT makes them available. The archive includes an index
and a manifest that records what was saved and what could not be downloaded.

The extension uses your existing signed-in Firefox tab. It runs locally and
has no runtime dependencies. The source uses strict TypeScript.

**User guide:** [Read on GitHub](docs/user-guide.md) ·
[View the illustrated PDF](docs/chatgpt-project-archiver-user-guide.pdf)

## Build and install

Requires Firefox 115 or newer. To build from source, use Node.js 22 or newer and
npm.

```powershell
npm ci
npm run build
```

1. Open Firefox at `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on**, then select **dist/manifest.json**.
3. Refresh your ordinary signed-in ChatGPT tab and open a Project.
4. Click the extension icon. **Include chat attachments and Project source files**
   is checked by default. Speaker names, save location, and media reuse are also configurable.
   Speaker names start as **You** and **Aven**. Edits are saved in Firefox as you
   type. Clear a name to restore its default.
5. Click **Export Project**. Keep the ChatGPT and exporter tabs open until the
   ZIP download starts. The exporter shows elapsed time, attachment progress,
   retry waits, and the ZIP save step. **Stop and save partial ZIP** finishes work
   already in progress and records remaining attachments as skipped.

Temporary add-ons disappear when Firefox restarts. Persistent installation
requires Mozilla signing. Run `npm run package` to build a standalone extension
ZIP in `releases/`. Extract it and load its manifest to test the packaged build.

## Archive layout

```text
00 - Project Index.md
manifest.json
project-files/
  reference-hash-original-name.pdf
conversations/
  Conversation title [id-prefix-id-suffix].md
  assets/
    conversation-id/
      reference-hash-original-name.png
      reference-hash-original-name.mp4
```

The Project index links to files in `project-files/`. Chat images can appear
inline where they occur in a message, and each transcript lists its media under
**Archived attachments**. Supported ChatGPT image and sandbox-file links become
local links when the original downloads. Extract the whole ZIP together.

The manifest retains project/conversation counts, timestamps, filenames and
conversation failures. Media exports add options, counts, a `media` array for
chat attachments, and a `projectFiles` section with its own listing status.
Records include conversation/message IDs, source references, field locations,
available metadata, status, filename/MIME, local path, byte length, SHA-256,
resolver reference or failure reason. Signed URL query strings are omitted.
When a download fails, its `attempts` list identifies each route, the step that
failed, and the HTTP status when available.

Unavailable, failed or skipped attachments and failed Project Sources lookups
make the ZIP **PARTIAL**, even when all transcripts succeeded. The exporter
displays the reasons under **Why this archive is partial**. The Project index
lists the missing chat attachments and Project source files. Successful items
are still included. Shared references can appear in more than one place in the
ZIP while reusing the same downloaded bytes.

## Attachment support

- Uploaded files in message attachment metadata.
- Files uploaded directly to Project Sources, including Projects with only files.
- Uploaded/generated images using `sediment://` or `file-service://` file pointers.
- Nested audio/video parts with accessible original-file pointers.
- Explicit media parts in tool multimodal results on the selected branch, without
  exporting tool text, invocations, hidden records or reasoning.
- Generated Markdown `sandbox:/mnt/data/...` links with actual message IDs.

The content script resolves original download URLs using the Firefox session,
then copies bytes without resizing, transcoding or recompression. It requests
download variants and checks known byte sizes. Thumbnails, posters and video
frames never silently substitute for originals. Containers without originals are
recorded as unavailable; separately accessible audio can still be archived.

Download hosts are ChatGPT's backend, OpenAI's file hosts, and a specific OpenAI
Azure Blob host. CDN requests omit ChatGPT tokens, workspace and Project headers,
cookies and referrers. Unsupported URLs, expired files and access errors are
reported. Linked Project sources without a downloadable file ID are listed as
unavailable.

## Incremental exports and local storage

Successful downloads are deduplicated by stable file reference. With reuse
enabled, IndexedDB stores original bytes, hashes, names and MIME types under the
current user/workspace identity, refreshed for each export. No token or signed
download URL is persisted. Missing identity disables persistent reuse. Cached
bytes are rehashed before use. Sandbox keys include conversation revision;
missing revisions disable persistent sandbox reuse. File IDs are treated as
immutable references.

Every export fetches current listings/transcripts and produces a complete ZIP,
including cached originals. Failed media is retried on later exports. Cache/quota
failures are logged and downloads continue. Leave cached copies in place for
normal repeat exports. **Clear cached copies** frees the media cache's local
storage or makes the next export request fresh originals. Saved ZIPs, ChatGPT
files, and your speaker names are unaffected. Turning reuse off prevents reuse
and storage during that export. Clearing is the separate action that removes
copies already on this device.

## Validation and limits

Run `npm run typecheck`, `npm test` and `npm run test:legacy` to check the build.
The tests cover message filtering, code preservation, conversation branches,
retries, original file bytes, relative links, partial archives and cache reuse.
The project has been tested manually in signed-in Firefox. Automated integration
tests simulate ChatGPT responses. Attachment coverage depends on the formats
and download routes ChatGPT currently provides. See the endpoint research and
manual test checklist in [MEDIA_RESEARCH.md](MEDIA_RESEARCH.md).

Mozilla's `web-ext lint` reports zero errors and one warning about the newer
`data_collection_permissions` manifest declaration. That publishing metadata is
not set by this local development build; resolve it before an AMO submission.
See [Mozilla's declaration documentation](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/).

Each attachment currently has a **256 MiB memory limit**. Larger originals are
explicit failures requiring manual download. The existing in-memory ZIP/STORE
writer has a 4 GiB limit and may exhaust browser memory first. The extension
cannot recover originals already deleted or expired on the server.

## Source map

- `src/types.ts`: API, archive, request, result and attachment types.
- `src/content.ts`: session access, authenticated API and original downloads.
- `src/popup.ts`: Project selection, speaker/media choices and cache clearing.
- `src/exporter.ts`: export loop, pagination, progress and Firefox download.
- `src/report.ts`: archive manifest, Markdown index and completion details.
- `src/logic.ts`: existing message filtering and Markdown rendering.
- `src/zip.ts`: existing STORE/CRC-32 writer, extended for binary entries.
- `src/media.ts`: discovery, relative links, deduplication and manifest records.
- `src/cache.ts`: browser-local media cache.
- `tests/fixtures/legacy`: untouched original scripts as regression oracles.
- `scripts`: small copy/package steps; TypeScript compiles the extension.

## Troubleshooting

**Cannot communicate with ChatGPT:** refresh the signed-in tab after loading the
extension, then start from its toolbar icon again.

**401/403** usually indicates an account, workspace or access issue. Check the
same Firefox tab. A file access failure appears in the manifest, while chat
authorization failures can stop the remaining transcript requests.
For files uploaded into a Project chat, the archiver first tries requests with
the original Project and conversation context. A preview in Firefox can still
be available when the server declines to provide the original file.

**Unexpected response or no conversations:** inspect the exporter log. Unexpected
shapes and repeated pagination cursors halt export rather than silently truncate.

**Missing media:** inspect the manifest error. Refresh ChatGPT and retry.
Unsupported representations, unavailable originals and memory limits remain
explicit. Cached originals remain usable after their signed URLs expire.

## License

The project is licensed under the [MIT License](LICENSE).
The Firefox toolbar dialog shows the installed version. Select **About** to
view the author and full license offline.
