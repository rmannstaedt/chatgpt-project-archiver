# ChatGPT Project Archiver user guide

Firefox add-on · Version 1.4.6

The archiver saves a ChatGPT Project as a local ZIP. It writes conversations as Markdown and includes original chat attachments and Project source files when ChatGPT makes them available. It uses the Firefox tab where you’re already signed in.

[Open the PDF guide](chatgpt-project-archiver-user-guide.pdf). Use the download button in GitHub’s PDF view to save a copy.

- [Install the add-on](#install-the-add-on)
- [Export a project](#export-a-project)
- [Understand a PARTIAL archive](#understand-a-partial-archive)
- [Use and clear the media cache](#use-and-clear-the-media-cache)

## Install the add-on

You need Firefox 115 or newer. This version uses Firefox’s **temporary add-on** installer. If you already have the built extension ZIP, extract it and start at step 2.

1. **Get the extension files.** On the [GitHub repository](https://github.com/rmannstaedt/chatgpt-project-archiver), select **Code**, then **Download ZIP**. Extract the source ZIP. With Node.js 22 or newer and npm installed, open a terminal in the folder containing `package.json` and run these commands.

   ```text
   npm ci
   npm run build
   ```

2. **Open Firefox’s add-on testing page.** Paste `about:debugging#/runtime/this-firefox` into the address bar and press Enter. Under **Temporary Extensions**, select **Load Temporary Add-on**.
3. **Choose the manifest.** Select `dist/manifest.json` in the source build, or `manifest.json` inside the extracted, prebuilt extension folder. The archiver appears under **Temporary Extensions**.
4. **Find the archiver.** Open a signed-in ChatGPT tab, refresh it, and open a Project. Open Firefox’s **Extensions** menu and select **ChatGPT Project Archiver (Local)**. You can pin it to the toolbar from the same menu.

![Firefox This Firefox page showing the Load Temporary Add-on button](images/firefox-install.png)

*Firefox’s This Firefox page. Select Load Temporary Add-on to open the file picker.*

**After a Firefox restart.** Repeat steps 2 and 3 to load the existing build again. Keep its folder in place while you use the add-on. Permanent installation requires a Mozilla-signed add-on.

[Mozilla’s temporary installation instructions](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)

## Export a project

1. **Start in your Project.** Open the Project in your signed-in Firefox tab, then open the archiver from the toolbar. Check the **Project URL**. If it’s empty, paste the URL of the Project or of a chat inside it.
2. **Check the options.** Leave **Include chat attachments and Project source files** checked to include originals where available. Leave **Ask where to save the ZIP** checked if you want to choose a folder. You can edit either speaker name. Firefox remembers your edits.
3. **Select Export Project.** A separate exporter tab opens. Keep it and the original ChatGPT tab open until the ZIP download starts. Large files and retries may take time. Watch the exporter’s status, elapsed time, attachment progress, and log.
4. **Save and extract the ZIP.** Extract the whole archive into one folder and open `00 - Project Index.md` in a Markdown viewer. Keep the folder structure together so the transcript links can find the archived files.

![ChatGPT Project Archiver popup with the Project URL, export settings, Export Project button, and cache controls](images/export-popup.png)

*The toolbar popup with the example Project URL filled in. The version is shown at the bottom.*

**Saving what’s ready.** Select **Stop and save partial ZIP** in the exporter if you need to stop early. Let the current work finish and wait for Firefox to start the partial ZIP download.

## Understand a PARTIAL archive

A filename ending in ` - PARTIAL.zip` means the export stopped early or some requested content could not be collected. All conversations can be saved and the archive can still be partial if an attachment is missing or the Project Sources list could not be read.

![Exporter showing Partial archive ready, one expired attachment, and two of two conversations saved](images/partial-export.png)

*Example export in Firefox using sample data. Both conversations were saved. The original planting-chart.pdf had expired.*

1. **Read the exporter’s explanation.** Open **Why this archive is partial** to see whether conversations failed, Project Sources could not be listed, or attachments were missing or skipped.
2. **Check the saved results.** Open `00 - Project Index.md` for the list of conversations and files. Open `manifest.json` for individual attachment status, errors, and attempted download routes when available. `downloaded` and `reused` indicate saved files. `unavailable`, `failed`, and `skipped` indicate missing files.
3. **Retry what you still need.** Check that you can open the Project in the correct ChatGPT account and workspace. Refresh the ChatGPT tab and run another export. If ChatGPT still offers an original through its interface, you can save that file manually. A visible preview may outlast the original or its download access.

**Original quality.** The archiver saves the original bytes it can retrieve. A thumbnail or video poster is never substituted for an original. Expired or deleted originals can remain unavailable.

## Use and clear the media cache

The media cache keeps copies of successfully downloaded originals in Firefox on this device. When **Reuse previously downloaded media on this device** is checked, the archiver can reuse those copies for the same ChatGPT user and workspace.

![The popup’s Reuse previously downloaded media checkbox and Clear cached copies button](images/media-cache.png)

| What you want to do | What to select |
| --- | --- |
| Export the same Project again and reuse originals | Leave **Reuse previously downloaded media on this device** checked. |
| Fetch fresh originals for one export | Uncheck **Reuse previously downloaded media on this device** for that run. Existing cached copies stay on the device. |
| Free storage used by cached copies | Select **Clear cached copies** and wait for confirmation. The next export will request originals again. |

**For routine exports, leave the cache in place.** A cached copy can still be useful if ChatGPT stops making the original available. Clear it when you want to free local storage or deliberately discard the saved copies.

Each export reads the current conversations and creates a new ZIP containing the files it could save or reuse. The cache is optional. Clearing it leaves saved ZIPs, files in ChatGPT, and your speaker names intact.

### Find your files after extraction

- **`00 - Project Index.md`** links to saved transcripts and Project source files and lists reported problems.
- **`manifest.json`** records what was saved or missed, including details about failed attachments.
- **`conversations/`** contains the Markdown transcripts. Their attachments live under **`conversations/assets/`**.
- **`project-files/`** contains originals archived from Project Sources.

The media folders appear when the archive contains files for them. If you export without media, you still get your text, index, and manifest.
