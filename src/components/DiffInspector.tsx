import { Check, Copy } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import {
  DEFAULT_PATCH_OPTIONS,
  generateFilePatches,
  generateUnifiedPatch,
  type LowVramMode,
} from '../lib/patchGenerator';

interface DiffInspectorProps {
  mode: LowVramMode;
  unloadAfterRun: boolean;
  allowEnvOverride: boolean;
}

interface ParsedDiffLine {
  text: string;
  cls: string;
}

function parseDiffLines(diff: string): {
  lines: ParsedDiffLine[];
  added: number;
  removed: number;
} {
  const rawLines = diff.split('\n');
  let added = 0;
  let removed = 0;
  const lines = rawLines.map((line) => {
    let cls = 'text-slate-300';
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')) {
      cls = 'text-slate-400 font-semibold';
    } else if (line.startsWith('@@')) {
      cls = 'text-sky-400';
    } else if (line.startsWith('+')) {
      cls = 'bg-emerald-950/70 text-emerald-300';
      added += 1;
    } else if (line.startsWith('-')) {
      cls = 'bg-red-950/70 text-red-300';
      removed += 1;
    }
    return { text: line || ' ', cls };
  });
  return { lines, added, removed };
}

export const DiffInspector = memo(function DiffInspector({
  mode,
  unloadAfterRun,
  allowEnvOverride,
}: DiffInspectorProps) {
  const diffOptions = useMemo(
    () => ({
      ...DEFAULT_PATCH_OPTIONS,
      mode,
      unloadAfterRun,
      allowEnvOverride,
    }),
    [mode, unloadAfterRun, allowEnvOverride],
  );

  const parsedFiles = useMemo(
    () =>
      generateFilePatches(diffOptions).map((file) => ({
        ...file,
        ...parseDiffLines(file.diff),
      })),
    [diffOptions],
  );

  const [selectedIndex, setSelectedIndex] = useState(1);
  const [copied, setCopied] = useState<'file' | 'all' | null>(null);

  const safeIndex = selectedIndex < parsedFiles.length ? selectedIndex : 0;
  const activeFile = parsedFiles[safeIndex] ?? parsedFiles[0];

  const copyText = async (text: string, which: 'file' | 'all') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      window.setTimeout(() => setCopied((c) => (c === which ? null : c)), 1800);
    } catch {
      // Clipboard restricted
    }
  };

  return (
    <section id="diff" className="mx-auto max-w-5xl px-6 py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Patch diff inspector
          </h2>
          <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
            Every hunk below is verified with <code className="font-mono">git apply --check</code>{' '}
            against <code className="font-mono">crates/koharu-pipeline</code>,{' '}
            <code className="font-mono">TitleBar.tsx</code>,{' '}
            <code className="font-mono">StartupView.tsx</code>, and{' '}
            <code className="font-mono">CanvasCommandBar.tsx</code>.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => copyText(activeFile.diff, 'file')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {copied === 'file' ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            )}
            <span>{copied === 'file' ? 'Copied File Diff' : 'Copy File Diff'}</span>
          </button>

          <button
            type="button"
            onClick={() => copyText(generateUnifiedPatch(diffOptions), 'all')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {copied === 'all' ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            )}
            <span>{copied === 'all' ? 'Copied Full Patch' : 'Copy Full .patch'}</span>
          </button>
        </div>
      </div>

      <div className="mt-6 rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50 px-3 py-2">
          {parsedFiles.map((file, idx) => (
            <button
              key={file.path}
              type="button"
              onClick={() => setSelectedIndex(idx)}
              className={`rounded-md px-3 py-1.5 text-xs font-mono transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                safeIndex === idx
                  ? 'bg-white text-slate-900 border border-slate-200 font-medium'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>{file.label}</span>
              <span className="ml-2 text-emerald-700">+{file.added}</span>
              <span className="ml-1 text-red-700">-{file.removed}</span>
            </button>
          ))}
        </div>

        <div className="border-b border-slate-100 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-mono font-medium text-slate-800">{activeFile.path}</span>
          <span className="text-slate-600">{activeFile.summary}</span>
        </div>

        <div className="code-scroll overflow-x-auto bg-slate-950 p-4 max-h-[460px]">
          <pre className="font-mono text-xs leading-5">
            {activeFile.lines.map((line, i) => (
              <div key={i} className={`px-2 ${line.cls}`}>
                {line.text}
              </div>
            ))}
          </pre>
        </div>
      </div>
    </section>
  );
});
