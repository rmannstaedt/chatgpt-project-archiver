# Project Archiver privacy notice

Project Archiver is an independent Firefox add-on by Franz Ruben Mannstaedt. It
exports ChatGPT Projects to a ZIP that you save on your device.

## What goes over the network

When you start an export, the add-on contacts ChatGPT to read your existing
sign-in session and request the selected Project, its conversations, and any
original attachments you choose to include. Those requests can include ChatGPT
session cookies, a temporary access token, account or workspace identifiers,
and references to the Project, its conversations, or its files. The add-on
sends ChatGPT credentials only to ChatGPT. Downloads from supported file hosts
can use signed download links issued by ChatGPT.

The add-on does not upload conversations, archived files, or ZIPs to the
developer, and it has no analytics or telemetry service. It does not create
public share links.

## What stays on the device

Firefox stores your chosen speaker names locally. If you enable media reuse,
the add-on can also store downloaded originals and their metadata in Firefox’s
local database, scoped to your ChatGPT user and workspace. The cache does not
store session tokens or signed download URLs. In private Firefox tabs, the
add-on disables persistent media reuse and uses speaker-name edits only for
the current export.

Use **Clear cached copies** to remove cached media from Firefox. To export
without reading or saving cached media for a run, uncheck **Reuse previously
downloaded media on this device**. ZIPs that you have saved remain in the
folders you chose.

If you have a question about this notice, use the [project’s GitHub issues page](https://github.com/rmannstaedt/chatgpt-project-archiver/issues).
