# Attachment investigation — 2026-10-11

## December 2026 follow-up

Version 1.4 reads `files` from Project detail or the paged Project sidebar. The
download lookup uses a file's `file_id` together with `gizmo_id`. The separate
Project source record ID can be different. The fallback covers both observed
sidebar shapes. [Project endpoint observations](https://github.com/Hekleiman/portsmith/blob/main/docs/chatgpt-endpoints.md)

Chat attachments carry the conversation and Project context. The downloader
tries other original-file routes if a route returns a missing file or a success
response without a download URL. Recognized ChatGPT image URLs in Markdown
provide file IDs for a fresh original lookup. Successful downloads replace
those links locally. The exporter also reads file references attached to visible
messages. [Conversation file discovery](https://github.com/ha0xin/chatgpt-multimodal-exporter)

The integration test drives the content script and exporter together, reads the
ZIP and checks the original file bytes, local links, and failure records.

## Evidence and limits

The original parser emitted placeholders for image, audio, video and file parts.
The original scripts are preserved under `tests/fixtures/legacy`.

Primary implementation sources below inform a best-effort adapter. They do not
prove that a particular account currently returns identical responses.

- [ChatGPT Exporter API source](https://github.com/pionxzh/chatgpt-exporter/blob/master/src/api.ts)
  models upload metadata, image pointers, nested audio/video and file resolution.
- [Project file endpoint investigation](https://github.com/brianjlacy/export-chatgpt/blob/main/_docs/PROJECTS_FILES_RESEARCH.md)
  documents conversation-aware original-file resolution and expiring download URLs.
- [Image resolver implementation](https://github.com/69gg/gpt2api/blob/main/app/chatgpt/image.py)
  provides alternative file/conversation attachment routes.
- [Sandbox resolver implementation](https://github.com/lanqian528/chat2api/blob/main/chatgpt/ChatService.py)
  uses conversation ID, message ID and sandbox path to resolve generated files.
- [OpenAI Images documentation](https://help.openai.com/en/articles/11084440-chatgpt-images-faq)
  describes saving generated images in the UI, but does not document private API
  schemas or establish that displayed previews are originals.

## Adapter decisions

| Representation | Handling |
| --- | --- |
| Upload metadata with file ID/name/MIME/size | Resolve original; merge matching content-pointer metadata. |
| `image_asset_pointer`, `sediment://`, `file-service://` | Extract stable file ID and retain available dimensions/generation metadata. |
| Nested audio pointer | Resolve independently. |
| Video container pointer | Resolve when supported; null container is explicitly unavailable. |
| Thumbnail, preview, poster or frame | Record unavailable original; never substitute. |
| Tool multimodal/media result on selected branch | Archive explicit assets only; keep internal text/reasoning filtered. |
| Prose Markdown sandbox link | Resolve with actual message ID and rewrite successful link relatively. |
| Fenced, indented or inline code | Preserve; do not discover sandbox examples inside it. |
| Unknown/display URL or inline data | Record unsupported original; redact query strings/inline payloads. |

Resolution starts at `/backend-api/files/download/{fileId}` with conversation ID
and `inline=false`. Missing routes can fall back to `/files/{fileId}/download`,
then a conversation attachment route. Sandbox files use the conversation's
`interpreter/download` route. All are authenticated GETs. Unsupported downloads,
security challenges and CORS failures remain visible failures.

Bytes are copied directly, known file sizes checked and SHA-256 recorded. This
verifies preservation after retrieval, not whether the server retained the same
quality as the initial upload. No display URL/thumbnail route claims an original.

## Manual Firefox test checklist

1. Load `dist/manifest.json` in signed-in Firefox, refresh ChatGPT, and export a
   small Project without media. Check the transcript, project index and manifest.
2. Export uploaded JPEG/PNG/WebP, animated GIF, PDF and generated images. Compare
   bytes/hashes with the UI's original download action.
3. Export accessible audio/video and sandbox files. Verify MIME, extension,
   size, playback and relative links after extracting the ZIP offline.
4. Include expired media and a preview-only video. Check PARTIAL naming and
   manifest reasons; confirm no preview replaced an original.
5. Export twice with reuse enabled. Confirm no second original download and that
   the second ZIP includes all bytes. Update a sandbox conversation to check
   revision invalidation, then clear the cache and repeat.
6. Switch account/workspace and verify cache isolation. Check cancellation,
   expired authentication and the normal Firefox save-dialog/download flow.

Synthetic fixtures can extend the adapters as new attachment formats are found.
The manifest records unsupported and inaccessible attachments.
