import { AlertTriangle, Check, Copy, FileText, Trash2, Upload } from 'lucide-react';
import { memo, useDeferredValue, useMemo, useRef, useState } from 'react';

interface Finding {
  title: string;
  cause: string;
  action: string;
}

interface ParsedLog {
  fileName: string;
  lineCount: number;
  exitCode: string | null;
  failedLine: string | null;
  failedCommand: string | null;
  failedStep: string | null;
  elapsedTime: string | null;
  lastStep: number;
  completedSteps: number;
  osName: string | null;
  rustc: string | null;
  cargo: string | null;
  bun: string | null;
  head: string | null;
  findings: Finding[];
  errorLines: string[];
}

const STEP_REGEX = /^\[(?:STEP|PROGRESS|STATUS)\s+(\d+)\/6\b/i;
const LEGACY_STEP_REGEX = /^\[(\d+)\/6\]/;
const DONE_STEP_REGEX = /^\[DONE\s+(\d+)\/6\b/i;
const ERROR_LINE_REGEX =
  /(^error(\[E\d+\])?:|^fatal:|panicked at|FAILED$|Command failed|Permission denied|No such file or directory|cannot find -l|linker `cc` failed|patch does not apply|Exit code:\s*[1-9])/i;

function analyzeLog(raw: string, fileName: string): ParsedLog {
  const lines = raw.split(/\r?\n/);

  let exitCode: string | null = null;
  let failedLine: string | null = null;
  let failedCommand: string | null = null;
  let failedStep: string | null = null;
  let elapsedTime: string | null = null;
  let osName: string | null = null;
  let rustc: string | null = null;
  let cargo: string | null = null;
  let bun: string | null = null;
  let head: string | null = null;
  let lastStep = 0;
  let completedSteps = 0;
  const errorLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (osName === null && line.startsWith('PRETTY_NAME=')) {
      osName = line.slice('PRETTY_NAME='.length).replace(/^"|"$/g, '').trim();
    } else if (exitCode === null && line.startsWith('Exit code:')) {
      exitCode = line.slice('Exit code:'.length).trim();
    } else if (failedLine === null && line.startsWith('Line:')) {
      failedLine = line.slice('Line:'.length).trim();
    } else if (failedCommand === null && line.startsWith('Command:')) {
      failedCommand = line.slice('Command:'.length).trim();
    } else if (failedStep === null && line.startsWith('Failed at step:')) {
      failedStep = line.slice('Failed at step:'.length).trim();
    } else if (elapsedTime === null && line.startsWith('Elapsed before failure:')) {
      elapsedTime = line.slice('Elapsed before failure:'.length).trim();
    } else if (rustc === null && line.startsWith('rustc:')) {
      rustc = line.slice('rustc:'.length).trim();
    } else if (cargo === null && line.startsWith('cargo:')) {
      cargo = line.slice('cargo:'.length).trim();
    } else if (bun === null && line.startsWith('bun:')) {
      bun = line.slice('bun:'.length).trim();
    } else if (head === null && line.startsWith('HEAD:')) {
      head = line.slice('HEAD:'.length).trim();
    }

    if (line.charCodeAt(0) === 91 /* '[' */) {
      const stepMatch = STEP_REGEX.exec(line) || LEGACY_STEP_REGEX.exec(line);
      if (stepMatch) {
        const n = Number(stepMatch[1]);
        if (n > lastStep) lastStep = n;
      }
      const doneMatch = DONE_STEP_REGEX.exec(line);
      if (doneMatch) {
        const n = Number(doneMatch[1]);
        if (n > completedSteps) completedSteps = n;
        if (n > lastStep) lastStep = n;
      }
    }

    if (errorLines.length < 40 && ERROR_LINE_REGEX.test(line.trim())) {
      errorLines.push(line);
    }
  }

  if (failedStep) {
    const n = Number(failedStep.split('/')[0]);
    if (Number.isFinite(n) && n > lastStep) lastStep = n;
  }

  const findings: Finding[] = [];
  const lower = raw.toLowerCase();

  if (lower.includes("'stddef.h' file not found") || lower.includes('stddef.h: no such file')) {
    findings.push({
      title: 'Clang resource headers (stddef.h) not found by bindgen',
      cause: 'libclang loaded from cargo build.rs could not locate Clang built-in headers such as stddef.h.',
      action:
        'Run: sudo apt-get install -y clang libclang-dev llvm-dev && export BINDGEN_EXTRA_CLANG_ARGS="-resource-dir=$(clang -print-resource-dir) -isystem $(clang -print-resource-dir)/include"',
    });
  }

  if (lower.includes('libclang') || lower.includes('unable to find libclang') || lower.includes('clang')) {
    if (lower.includes('error') || lower.includes('unable to find')) {
      findings.push({
        title: 'Missing libclang / LLVM headers',
        cause: 'bindgen crates (such as koharu-torch-sys) require libclang-dev on Ubuntu.',
        action: 'Run: sudo apt-get update && sudo apt-get install -y clang libclang-dev llvm-dev',
      });
    }
  }

  if (lower.includes('gtk-4') || lower.includes('gdk-4') || lower.includes('ayatana') || lower.includes('pkg-config')) {
    if (lower.includes('not found') || lower.includes('pkg_config_fail') || lower.includes('error')) {
      findings.push({
        title: 'Missing GTK4 or desktop native dev library',
        cause: 'Tauri/GTK4 system headers were not found by pkg-config.',
        action:
          'Run: sudo apt-get install -y build-essential libgtk-4-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev pkgconf',
      });
    }
  }

  if (lower.includes('edition2024') || lower.includes('edition 2024') || lower.includes('requires rustc')) {
    findings.push({
      title: 'Rust toolchain too old for Rust 2024 edition',
      cause: 'Koharu requires Rust >= 1.85 (developed on 1.97.1).',
      action: 'Run: rustup update stable && rustup default stable (remove apt rustc if installed)',
    });
  }

  if (lower.includes('unzip') && lower.includes('bun')) {
    findings.push({
      title: 'Missing unzip for Bun installer',
      cause: 'The Bun install script requires unzip on Ubuntu.',
      action: 'Run: sudo apt-get install -y unzip && curl -fsSL https://bun.sh/install | bash',
    });
  }

  if (lower.includes('patch does not apply') || lower.includes('git apply') && lower.includes('error:')) {
    findings.push({
      title: 'Git patch conflict against local checkout',
      cause: 'Upstream koharu files changed or local edits conflict with the patch hunks.',
      action: 'Run git status in ~/koharu and share this log here so the patch can be updated for your commit.',
    });
  }

  if (lower.includes('tauri_signing_private_key') || lower.includes('a public key has been found, but no private key')) {
    findings.push({
      title: 'Tauri updater signing skipped for local build',
      cause: 'Koharu bundles enable updater signing in tauri.conf.json, which requires the maintainer private key unless disabled.',
      action:
        'Re-download the updated patcher (passes --no-sign), or install the already-built package: sudo apt-get install -y --reinstall ~/.cache/koharu-patcher/target/release/bundle/deb/Koharu_*.deb',
    });
  }

  if (lower.includes('cef_path') || lower.includes('cef-dll-sys')) {
    findings.push({
      title: 'CEF runtime path or build error',
      cause: 'Koharu links CEF via Tauri CLI (bun run build) rather than plain cargo build.',
      action: 'Use bun install && bun run build inside ~/koharu so Tauri sets CEF_PATH automatically.',
    });
  }

  if (lower.includes('could not find `cargo.toml`') || lower.includes('could not find cargo.toml')) {
    findings.push({
      title: 'Command run outside the Koharu repository folder',
      cause: 'cargo must be executed inside ~/koharu where Cargo.toml is located.',
      action: 'Run: cd ~/koharu && cargo test -p koharu-pipeline',
    });
  }

  if (lower.includes('no space left on device')) {
    findings.push({
      title: 'Insufficient disk space',
      cause: 'Rust target/, CEF, and model caches require several gigabytes of free space.',
      action: 'Free disk space or run cargo clean before retrying.',
    });
  }

  if (findings.length === 0 && (errorLines.length > 0 || exitCode !== null)) {
    findings.push({
      title: 'Captured build or runtime failure',
      cause: 'An error occurred during patching, testing, or compiling Koharu.',
      action: 'Click "Copy Error Summary" below and paste it into chat so I can generate a targeted fix.',
    });
  }

  return {
    fileName,
    lineCount: lines.length,
    exitCode,
    failedLine,
    failedCommand,
    failedStep,
    elapsedTime,
    lastStep,
    completedSteps,
    osName,
    rustc,
    cargo,
    bun,
    head,
    findings,
    errorLines,
  };
}

export const LogUploader = memo(function LogUploader() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [rawLog, setRawLog] = useState('');
  const [fileName, setFileName] = useState('pasted-log.log');
  const [isDragging, setIsDragging] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const deferredRawLog = useDeferredValue(rawLog);
  const parsed = useMemo(
    () => (deferredRawLog.trim().length > 0 ? analyzeLog(deferredRawLog, fileName) : null),
    [deferredRawLog, fileName],
  );

  const loadFile = async (file: File) => {
    const text = await file.text();
    setFileName(file.name);
    setRawLog(text);
  };

  const handleCopySummary = async () => {
    if (!parsed) return;
    const tail = rawLog.split(/\r?\n/).slice(-60).join('\n');
    const report = [
      `File: ${parsed.fileName}`,
      parsed.osName ? `OS: ${parsed.osName}` : null,
      parsed.failedStep ? `Failed at step: ${parsed.failedStep}` : null,
      parsed.elapsedTime ? `Elapsed: ${parsed.elapsedTime}` : null,
      parsed.exitCode ? `Exit code: ${parsed.exitCode}` : null,
      parsed.failedLine ? `Line: ${parsed.failedLine}` : null,
      parsed.failedCommand ? `Command: ${parsed.failedCommand}` : null,
      parsed.rustc ? `rustc: ${parsed.rustc}` : null,
      parsed.bun ? `bun: ${parsed.bun}` : null,
      parsed.head ? `HEAD: ${parsed.head}` : null,
      '',
      '--- Last 60 lines of log ---',
      tail,
    ]
      .filter((line): line is string => line !== null)
      .join('\n');

    try {
      await navigator.clipboard.writeText(report);
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 1800);
    } catch {
      // Clipboard restricted
    }
  };

  return (
    <section id="logs" className="mx-auto max-w-5xl px-6 py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Error log upload &amp; diagnostics
          </h2>
          <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
            If a patch run hits an error, it saves full terminal output and system versions to{' '}
            <code className="font-mono">~/koharu-patcher-error.log</code>. Upload or paste that log
            here to inspect what failed.
          </p>
        </div>

        {parsed && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopySummary}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedSummary ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedSummary ? 'Copied Error Summary' : 'Copy Error Summary'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setRawLog('');
                setFileName('pasted-log.log');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <span>Clear</span>
            </button>
          </div>
        )}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-5 flex flex-col gap-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void loadFile(file);
            }}
            className={`rounded-xl border border-dashed p-6 text-center transition-colors ${
              isDragging
                ? 'border-orange-600 bg-orange-50/60'
                : 'border-slate-300 bg-white'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".log,.txt,text/plain"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void loadFile(file);
                e.target.value = '';
              }}
            />

            <Upload className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
            <div className="mt-3 text-sm font-semibold text-slate-900">
              Upload ~/koharu-patcher-error.log
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Drag and drop a .log or .txt file here, or select it from your Ubuntu home folder.
            </p>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <span>Choose Log File</span>
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 flex-1 flex flex-col">
            <label htmlFor="paste-log-input" className="text-xs font-semibold text-slate-900">
              Or paste terminal / log output directly
            </label>
            <textarea
              id="paste-log-input"
              value={rawLog}
              onChange={(e) => {
                setFileName('pasted-log.log');
                setRawLog(e.target.value);
              }}
              placeholder="Paste contents of ~/koharu-patcher-error.log here..."
              rows={7}
              className="mt-2 w-full flex-1 rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 focus:border-orange-600 focus:bg-white focus:outline-none resize-y"
            />
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 flex flex-col">
          {!parsed ? (
            <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
              <FileText className="h-7 w-7 text-slate-300" aria-hidden="true" />
              <div className="mt-3 text-sm font-semibold text-slate-900">
                No log file uploaded yet
              </div>
              <p className="mt-1 max-w-md text-xs text-slate-500 leading-relaxed">
                When the Ubuntu patcher hits an error, it saves full terminal output and system
                versions to <code className="font-mono">~/koharu-patcher-error.log</code>. Upload
                that file on the left to inspect the exact failure and copy a compact report.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="text-sm font-semibold text-slate-900 font-mono">
                  {parsed.fileName}
                </div>
                <div className="text-xs text-slate-500 font-mono tabular-nums">
                  {parsed.lineCount} lines
                  {parsed.exitCode ? ` · exit ${parsed.exitCode}` : ''}
                </div>
              </div>

              {parsed.lastStep > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900">
                      {parsed.failedStep
                        ? `Reached step ${parsed.failedStep}`
                        : `Completed ${parsed.completedSteps}/6 steps (last seen: step ${parsed.lastStep}/6)`}
                    </span>
                    <span className="font-mono text-slate-500 tabular-nums">
                      {Math.round((parsed.lastStep / 6) * 100)}%
                      {parsed.elapsedTime ? ` · ${parsed.elapsedTime}` : ''}
                    </span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-6 gap-1.5" aria-hidden="true">
                    {[1, 2, 3, 4, 5, 6].map((stepNum) => {
                      let tone = 'bg-slate-200';
                      if (stepNum <= parsed.completedSteps) {
                        tone = 'bg-emerald-600';
                      } else if (stepNum === parsed.lastStep) {
                        tone = parsed.exitCode ? 'bg-red-600' : 'bg-orange-600';
                      } else if (stepNum < parsed.lastStep) {
                        tone = 'bg-emerald-600';
                      }
                      return <div key={stepNum} className={`h-2 rounded-sm ${tone}`} />;
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-3">
                <div>
                  <div className="text-slate-500">Ubuntu OS</div>
                  <div className="mt-0.5 font-mono text-slate-900 truncate">
                    {parsed.osName || 'Not captured'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Rustc</div>
                  <div className="mt-0.5 font-mono text-slate-900 truncate">
                    {parsed.rustc || 'Not captured'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Bun</div>
                  <div className="mt-0.5 font-mono text-slate-900 truncate">
                    {parsed.bun || 'Not captured'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Repo HEAD</div>
                  <div className="mt-0.5 font-mono text-slate-900 truncate">
                    {parsed.head ? parsed.head.slice(0, 10) : 'Not captured'}
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-slate-500">Failing command</div>
                  <div className="mt-0.5 font-mono text-slate-900 truncate">
                    {parsed.failedCommand
                      ? `Line ${parsed.failedLine ?? '?'}: ${parsed.failedCommand}`
                      : 'No failing command trap line found'}
                  </div>
                </div>
              </div>

              {parsed.findings.length > 0 && (
                <div className="space-y-2.5 border-t border-slate-100 pt-4">
                  <div className="text-xs font-semibold text-slate-900">Detected diagnostics</div>
                  {parsed.findings.map((finding) => (
                    <div
                      key={finding.title}
                      className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5"
                    >
                      <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{finding.title}</span>
                      </div>
                      <p className="mt-1 text-xs text-amber-900/90">{finding.cause}</p>
                      <div className="mt-2 rounded bg-white/80 px-2.5 py-1.5 font-mono text-xs text-slate-900 border border-amber-200/80">
                        {finding.action}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="border-t border-slate-100 pt-4">
                <div className="text-xs font-semibold text-slate-900 mb-2">
                  Matched error lines ({parsed.errorLines.length})
                </div>
                <div className="max-h-52 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-red-300 space-y-1">
                  {parsed.errorLines.length > 0 ? (
                    parsed.errorLines.map((line, i) => (
                      <div key={i} className="whitespace-pre-wrap break-words">
                        {line}
                      </div>
                    ))
                  ) : (
                    <div className="text-slate-400">
                      No explicit compiler/git error prefix matched — check the pasted raw log or
                      copy the summary for review.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
});
