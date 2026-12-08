/** Archive contents and completion status derived from the same export results. */
const ArchiverReport = (() => {
  interface ReportInput {
    project: Project;
    projectName: string;
    projectUrl: string;
    startedAt: string;
    stoppedEarly: boolean;
    listingComplete: boolean;
    expectedConversations: number;
    entries: ArchiveEntry[];
    failures: ExportFailure[];
    options: ExportOptions;
    media: MediaManifestEntry[];
    projectFiles: ExportResult['projectFiles'];
  }

  function singleLine(value: unknown): string {
    return String(value ?? '').replace(/[\r\n]+/g, ' ').slice(0, 200);
  }

  function create(input: ReportInput) {
    const {
      project, projectName, projectUrl, startedAt, stoppedEarly, listingComplete,
      expectedConversations, entries, failures, options, media, projectFiles,
    } = input;
    const exportedConversations = entries.length;
    const failedConversations = failures.length;
    const notAttempted = expectedConversations - exportedConversations - failedConversations;
    const allMedia = [...media, ...(projectFiles?.entries ?? [])];
    const missingFiles = allMedia.filter(entry => !entry.file);
    const missingMedia = missingFiles.length;
    // Transcripts can all succeed while Project Sources or individual originals are missing.
    const incompleteMedia = missingMedia > 0 || projectFiles?.listingComplete === false;
    const partial = stoppedEarly || !listingComplete || failedConversations > 0 || incompleteMedia;
    const conversationTitles = new Map(entries.map(row => [row.id, row.title]));
    const issueLabel = (entry: MediaManifestEntry) => {
      const title = entry.conversationId ? conversationTitles.get(entry.conversationId) || 'Conversation' : 'Project Sources';
      return singleLine(`${title} · ${ArchiverMedia.mediaName(entry)}`);
    };

    const manifest: ExportResult = {
      version: '1.2.0',
      projectId: project.id,
      projectName,
      projectUrl,
      startedAt,
      completedAt: new Date().toISOString(),
      listingComplete,
      expectedConversations,
      exportedConversations,
      failedConversations,
      stoppedEarly,
      entries,
      failures,
      note: 'Markdown includes visible user and assistant messages only; attached binaries are not included.',
    };
    if (options.includeMedia) {
      manifest.version = '1.4.0';
      manifest.options = options;
      manifest.media = media;
      manifest.projectFiles = projectFiles;
      manifest.mediaSummary = {
        total: allMedia.length,
        downloaded: allMedia.filter(entry => entry.status === 'downloaded').length,
        reused: allMedia.filter(entry => entry.status === 'reused').length,
        unavailable: missingMedia,
      };
      manifest.note = 'Original media bytes are included where accessible. See media records for unavailable files and failures. No thumbnails are substituted.';
    }

    const index = [
      `# ${projectName}`, '', `**Project:** ${projectUrl}`, '',
      `**Conversations located:** ${expectedConversations}`, '',
      `**Successfully exported:** ${exportedConversations}`, '', `**Failed:** ${failedConversations}`, '',
      `**Exported:** ${new Date().toISOString()}`, '',
      options.includeMedia
        ? `Original media archived where accessible. ${missingMedia} unavailable, failed or skipped attachment references; see manifest.json.`
        : 'This archive contains user and visible assistant text. Media files are not downloaded.',
      '', '---', '',
    ];
    if (stoppedEarly || !listingComplete) index.push('**Warning:** Export is incomplete; this is a partial archive.', '');
    if (options.includeMedia && incompleteMedia) index.push('**Warning:** Media archive is incomplete.', '');
    for (const row of entries) {
      const label = row.title.replace(/([\\\[\]])/g, '\\$1').replace(/[\r\n]+/g, ' ');
      const link = encodeURI(row.file).replace(/\(/g, '%28').replace(/\)/g, '%29');
      index.push(`- [${label}](${link})${row.updated ? ' — updated ' + row.updated : ''}`);
    }
    if (projectFiles) {
      index.push('', '## Project source files', '');
      if (projectFiles.error) index.push(`Could not list Project source files. ${singleLine(projectFiles.error)}`);
      else if (!projectFiles.entries.length) index.push('No Project source files found.');
      else index.push(...ArchiverMedia.projectFileLinks(projectFiles.entries));
    }
    const missingChatMedia = media.filter(entry => !entry.file);
    if (missingChatMedia.length) {
      index.push('', '## Missing chat attachments', '');
      for (const entry of missingChatMedia) index.push(`- ${issueLabel(entry)}: ${singleLine(entry.error || 'Unavailable')}`);
    }
    if (failures.length) {
      index.push('', '## Failed conversations', '');
      for (const failure of failures) index.push(`- ${singleLine(failure.title)} (${failure.id}): ${singleLine(failure.error)}`);
    }

    const reasons: string[] = [];
    if (!listingComplete) reasons.push('The conversation list is incomplete.');
    if (failedConversations) reasons.push(`${failedConversations} conversation${failedConversations === 1 ? '' : 's'} failed.`);
    if (notAttempted) reasons.push(`${notAttempted} conversation${notAttempted === 1 ? ' was' : 's were'} not attempted.`);
    if (stoppedEarly && !reasons.length && !incompleteMedia) reasons.push('The export was stopped early.');
    if (projectFiles?.listingComplete === false) reasons.push('Could not list Project source files.');
    if (missingMedia) reasons.push(`${missingMedia} attachment reference${missingMedia === 1 ? ' was' : 's were'} unavailable, failed, or skipped.`);
    const missingByReason = new Map<string, number>();
    for (const entry of missingFiles) {
      const reason = singleLine(entry.error || 'Unavailable');
      missingByReason.set(reason, (missingByReason.get(reason) ?? 0) + 1);
    }
    const issues = [
      ...failures.map(row => `${singleLine(row.title)}: ${singleLine(row.error)}`),
      ...missingFiles.map(entry => `${issueLabel(entry)}: ${singleLine(entry.error || 'Unavailable')}`),
    ];

    return {
      manifest,
      indexMarkdown: index.join('\n').trim() + '\n',
      partial,
      issueDetails: [
        ...reasons,
        ...(projectFiles?.error ? [singleLine(projectFiles.error)] : []),
        ...[...missingByReason].map(([reason, count]) => `${count} × ${reason}`),
        ...issues.slice(0, 8),
        ...(issues.length > 8 ? [`Plus ${issues.length - 8} more. See the Project Index and manifest.json in the ZIP.`] : []),
      ].join('\n'),
      notAttempted,
      totalMedia: allMedia.length,
      savedMedia: allMedia.length - missingMedia,
      missingMedia,
    };
  }

  return { create, singleLine };
})();
