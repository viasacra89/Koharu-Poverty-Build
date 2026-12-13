import {
  generateFilePatches,
  UPSTREAM_COMMIT,
  UPSTREAM_VERSION,
  type PatchOptions,
  type UpstreamCheckReport,
  type UpstreamFileCheck,
} from './patchGenerator';

interface ParsedHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  expectedOld: string[];
  replacementNew: string[];
}

function normalizeLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n');
  if (normalized.length === 0) return [];
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  return trimmed.split('\n');
}

function parseUnifiedDiffHunks(diffText: string): ParsedHunk[] {
  const lines = diffText.replace(/\r\n/g, '\n').split('\n');
  const hunks: ParsedHunk[] = [];
  let current: ParsedHunk | null = null;
  let seenOld = 0;
  let seenNew = 0;

  for (const line of lines) {
    const headerMatch = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (headerMatch) {
      if (current) {
        hunks.push(current);
      }
      current = {
        oldStart: Number.parseInt(headerMatch[1], 10),
        oldCount: headerMatch[2] !== undefined ? Number.parseInt(headerMatch[2], 10) : 1,
        newStart: Number.parseInt(headerMatch[3], 10),
        newCount: headerMatch[4] !== undefined ? Number.parseInt(headerMatch[4], 10) : 1,
        expectedOld: [],
        replacementNew: [],
      };
      seenOld = 0;
      seenNew = 0;
      continue;
    }

    if (!current) continue;
    if (seenOld >= current.oldCount && seenNew >= current.newCount) {
      continue;
    }

    if (line.startsWith(' ')) {
      const content = line.slice(1);
      current.expectedOld.push(content);
      current.replacementNew.push(content);
      seenOld += 1;
      seenNew += 1;
    } else if (line.startsWith('-')) {
      current.expectedOld.push(line.slice(1));
      seenOld += 1;
    } else if (line.startsWith('+')) {
      current.replacementNew.push(line.slice(1));
      seenNew += 1;
    } else if (line.startsWith('\\')) {
      // "\ No newline at end of file" metadata line
      continue;
    } else if (line === '' && seenOld < current.oldCount && seenNew < current.newCount) {
      current.expectedOld.push('');
      current.replacementNew.push('');
      seenOld += 1;
      seenNew += 1;
    }
  }

  if (current) {
    hunks.push(current);
  }

  return hunks;
}

function matchesAt(lines: string[], startIndex: number, expected: string[]): boolean {
  if (startIndex < 0 || startIndex + expected.length > lines.length) {
    return false;
  }
  for (let i = 0; i < expected.length; i += 1) {
    if (lines[startIndex + i] !== expected[i]) {
      return false;
    }
  }
  return true;
}

export function verifyUnifiedDiff(
  sourceText: string,
  unifiedDiff: string,
): { ok: boolean; detail: string } {
  const hunks = parseUnifiedDiffHunks(unifiedDiff);
  if (hunks.length === 0) {
    return { ok: false, detail: 'No patch hunks found' };
  }

  const currentLines = normalizeLines(sourceText);
  let cumulativeDelta = 0;

  for (let hunkIdx = 0; hunkIdx < hunks.length; hunkIdx += 1) {
    const hunk = hunks[hunkIdx];

    if (hunk.expectedOld.length === 0) {
      if (hunk.oldStart === 0) {
        currentLines.splice(0, 0, ...hunk.replacementNew);
        cumulativeDelta += hunk.replacementNew.length;
        continue;
      }
      return { ok: false, detail: `Hunk #${hunkIdx + 1} has no context lines` };
    }

    const baseIndex = Math.max(0, hunk.oldStart - 1 + cumulativeDelta);
    const maxOffset = Math.max(120, currentLines.length);
    let matchedIndex = -1;

    if (matchesAt(currentLines, baseIndex, hunk.expectedOld)) {
      matchedIndex = baseIndex;
    } else {
      for (let offset = 1; offset <= maxOffset; offset += 1) {
        const forward = baseIndex + offset;
        if (forward <= currentLines.length - hunk.expectedOld.length && matchesAt(currentLines, forward, hunk.expectedOld)) {
          matchedIndex = forward;
          break;
        }
        const backward = baseIndex - offset;
        if (backward >= 0 && matchesAt(currentLines, backward, hunk.expectedOld)) {
          matchedIndex = backward;
          break;
        }
        if (forward > currentLines.length && backward < 0) {
          break;
        }
      }
    }

    if (matchedIndex === -1) {
      return {
        ok: false,
        detail: `Hunk #${hunkIdx + 1} failed near line ${hunk.oldStart}`,
      };
    }

    currentLines.splice(matchedIndex, hunk.expectedOld.length, ...hunk.replacementNew);
    cumulativeDelta =
      matchedIndex - (hunk.oldStart - 1) + (hunk.replacementNew.length - hunk.expectedOld.length);
  }

  return { ok: true, detail: 'Applies cleanly' };
}

async function fetchGitHubJson(url: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(12000),
  });
  if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
    throw new Error('GitHub API rate limit reached — please try again in a few minutes.');
  }
  if (!response.ok) {
    throw new Error(`GitHub returned HTTP ${response.status}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

export async function checkLatestKoharuClient(
  options: PatchOptions,
): Promise<UpstreamCheckReport> {
  const [commitData, releaseData] = await Promise.all([
    fetchGitHubJson('https://api.github.com/repos/koharu-rs/koharu/commits/main').catch(() =>
      fetchGitHubJson('https://api.github.com/repos/koharu-rs/koharu/commits/HEAD'),
    ),
    fetchGitHubJson('https://api.github.com/repos/koharu-rs/koharu/releases/latest').catch(
      () => null,
    ),
  ]);

  const latestCommit =
    typeof commitData.sha === 'string' && /^[0-9a-f]{7,40}$/i.test(commitData.sha)
      ? commitData.sha
      : UPSTREAM_COMMIT;

  const commitMeta = commitData.commit as
    | { committer?: { date?: string }; author?: { date?: string } }
    | undefined;
  const latestDate = commitMeta?.committer?.date ?? commitMeta?.author?.date ?? null;

  const rawTag =
    releaseData && typeof releaseData.tag_name === 'string'
      ? releaseData.tag_name.replace(/^v/, '')
      : UPSTREAM_VERSION;

  const patches = generateFilePatches(options);

  const orderedChecks: UpstreamFileCheck[] = await Promise.all(
    patches.map(async (filePatch): Promise<UpstreamFileCheck> => {
      const rawUrl = `https://raw.githubusercontent.com/koharu-rs/koharu/${latestCommit}/${filePatch.path}`;
      const res = await fetch(rawUrl, {
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        return {
          path: filePatch.path,
          label: filePatch.label,
          ok: false,
          detail: `File missing or moved upstream (HTTP ${res.status})`,
        };
      }
      const sourceText = await res.text();
      const result = verifyUnifiedDiff(sourceText, filePatch.diff);
      return {
        path: filePatch.path,
        label: filePatch.label,
        ok: result.ok,
        detail: result.detail,
      };
    }),
  );

  const compatible = orderedChecks.every((c) => c.ok);
  const isNewerRelease = latestCommit !== UPSTREAM_COMMIT || rawTag !== UPSTREAM_VERSION;
  const failedCount = orderedChecks.filter((c) => !c.ok).length;

  let summary: string;
  if (!isNewerRelease && compatible) {
    summary = `Up to date with latest Koharu v${rawTag} (${latestCommit.slice(0, 7)}) — all ${orderedChecks.length} patched files apply cleanly.`;
  } else if (isNewerRelease && compatible) {
    summary = `New upstream Koharu commits found (v${rawTag}, ${latestCommit.slice(0, 7)}), and all ${orderedChecks.length} patched files still apply cleanly.`;
  } else {
    summary = `Upstream Koharu (v${rawTag}, ${latestCommit.slice(0, 7)}) has ${failedCount} conflicting file${failedCount === 1 ? '' : 's'} — patch needs updating before running.`;
  }

  return {
    checkedAt: new Date().toISOString(),
    verifiedVersion: UPSTREAM_VERSION,
    verifiedCommit: UPSTREAM_COMMIT,
    latestVersion: rawTag,
    latestCommit,
    latestDate,
    isNewerRelease,
    compatible,
    files: orderedChecks,
    summary,
  };
}
