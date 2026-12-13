import { Check, ChevronDown, Copy, Download, ExternalLink, FileCode2, SlidersHorizontal } from 'lucide-react';
import { memo, useDeferredValue, useMemo, useState } from 'react';
import {
  generateUbuntuScript,
  UPSTREAM_COMMIT,
  UPSTREAM_VERSION,
  type LowVramMode,
  type PatchOptions,
  type UbuntuBuildAction,
} from '../lib/patchGenerator';

interface PatcherWorkbenchProps {
  options: PatchOptions;
  onChange: (next: PatchOptions) => void;
  onDownloadScript: () => void;
  onDownloadPatch: () => void;
}

const RUN_COMMANDS = `chmod +x ~/Downloads/koharu-low-vram-patcher.sh
~/Downloads/koharu-low-vram-patcher.sh`;

const ScriptPreview = memo(function ScriptPreview({ options }: { options: PatchOptions }) {
  const [copiedScript, setCopiedScript] = useState(false);
  const deferredOptions = useDeferredValue(options);
  const scriptText = useMemo(() => generateUbuntuScript(deferredOptions), [deferredOptions]);

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(generateUbuntuScript(options));
      setCopiedScript(true);
      window.setTimeout(() => setCopiedScript(false), 1800);
    } catch {
      // Clipboard restricted
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-900 text-slate-100 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
        <span className="font-mono text-xs font-medium text-slate-200">
          koharu-low-vram-patcher.sh
        </span>

        <button
          type="button"
          onClick={handleCopyScript}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          {copiedScript ? (
            <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          )}
          <span>{copiedScript ? 'Copied' : 'Copy Script'}</span>
        </button>
      </div>

      <div className="code-scroll overflow-auto p-4 max-h-[420px]">
        <pre className="font-mono text-xs leading-relaxed text-slate-200 whitespace-pre">
          {scriptText}
        </pre>
      </div>
    </div>
  );
});

export const PatcherWorkbench = memo(function PatcherWorkbench({
  options,
  onChange,
  onDownloadScript,
  onDownloadPatch,
}: PatcherWorkbenchProps) {
  const [downloadedKey, setDownloadedKey] = useState<'script' | 'patch' | null>(null);
  const [copiedRun, setCopiedRun] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showScript, setShowScript] = useState(false);

  const triggerFeedback = (key: 'script' | 'patch', action: () => void) => {
    action();
    setDownloadedKey(key);
    window.setTimeout(() => setDownloadedKey((curr) => (curr === key ? null : curr)), 2200);
  };

  const handleCopyRun = async () => {
    try {
      await navigator.clipboard.writeText(RUN_COMMANDS);
      setCopiedRun(true);
      window.setTimeout(() => setCopiedRun(false), 1800);
    } catch {
      // Clipboard restricted
    }
  };

  const setMode = (mode: LowVramMode) => onChange({ ...options, mode });
  const setAction = (buildAction: UbuntuBuildAction) => onChange({ ...options, buildAction });

  return (
    <section id="patcher" className="mx-auto max-w-5xl px-6 py-12">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-between gap-8">
          <div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-slate-500">
              <a
                href="https://github.com/koharu-rs/koharu"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-orange-700 underline decoration-slate-300 underline-offset-2 hover:decoration-orange-600 transition-colors"
              >
                <span>koharu-rs/koharu</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
              <span aria-hidden="true">·</span>
              <span>Ubuntu 22.04 / 24.04 / 26.04</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">
                v{UPSTREAM_VERSION} ({UPSTREAM_COMMIT.slice(0, 7)})
              </span>
            </div>

            <h1 className="mt-3 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
              Low-VRAM patcher for Koharu
            </h1>

            <p className="mt-3 text-base leading-relaxed text-slate-600 max-w-xl">
              Runs Detect, Recognize, and Inpaint across all pages first, unloads GPU memory, and
              then loads Translate page-by-page so 6–8 GB GPUs stay under the VRAM limit.
            </p>
          </div>

          <div className="space-y-5">
            <div>
              <div className="text-xs font-semibold text-slate-700 mb-2">Execution mode</div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setMode('two-phase')}
                  className={`rounded-lg border px-4 py-3 text-left transition-colors cursor-pointer ${
                    options.mode === 'two-phase'
                      ? 'border-orange-600 bg-orange-50/70 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-xs font-semibold">Two-Phase (Recommended)</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    Vision stages → Unload → Translate
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('per-stage')}
                  className={`rounded-lg border px-4 py-3 text-left transition-colors cursor-pointer ${
                    options.mode === 'per-stage'
                      ? 'border-orange-600 bg-orange-50/70 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-xs font-semibold">Per-Stage (Ultra-Low)</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    Unload VRAM after every stage
                  </div>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => triggerFeedback('script', onDownloadScript)}
                className="inline-flex items-center gap-2.5 rounded-lg bg-orange-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 active:bg-orange-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600"
              >
                {downloadedKey === 'script' ? (
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {downloadedKey === 'script'
                    ? 'Downloaded Patcher (.sh)'
                    : 'Download Ubuntu Patcher (.sh)'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => triggerFeedback('patch', onDownloadPatch)}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600"
              >
                {downloadedKey === 'patch' ? (
                  <Check className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                ) : (
                  <FileCode2 className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                )}
                <span>{downloadedKey === 'patch' ? 'Downloaded .patch' : 'Download .patch'}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between gap-5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">How to apply on Ubuntu</h2>

            <ol className="mt-4 space-y-3.5 text-xs text-slate-600 leading-relaxed">
              <li className="flex gap-3">
                <span className="font-mono font-semibold text-orange-700 shrink-0">01</span>
                <span>
                  Download the script and run these two lines in Terminal to build and install over
                  your existing Koharu package:
                </span>
              </li>
            </ol>

            <div className="mt-3 rounded-lg bg-slate-900 p-3.5">
              <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-800">
                <span className="font-mono text-[11px] text-slate-400">Ubuntu Terminal</span>
                <button
                  type="button"
                  onClick={handleCopyRun}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedRun ? (
                    <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3 text-slate-400" aria-hidden="true" />
                  )}
                  <span>{copiedRun ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="font-mono text-xs text-slate-100 overflow-x-auto leading-relaxed">
                {RUN_COMMANDS}
              </pre>
            </div>

            <ol className="mt-4 space-y-3 text-xs text-slate-600 leading-relaxed">
              <li className="flex gap-3">
                <span className="font-mono font-semibold text-orange-700 shrink-0">02</span>
                <span>
                  Builds in <code className="font-mono text-slate-800">/tmp</code> with a 20 GB-capped
                  build cache in <code className="font-mono text-slate-800">~/.cache/koharu-patcher</code>,
                  cleans up temp files, and confirms when it is safe to launch.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="font-mono font-semibold text-orange-700 shrink-0">03</span>
                <span>
                  Open Koharu from Show Apps normally. In Two-Phase mode, the top toolbar shows{' '}
                  <span className="font-medium text-slate-800">Two-Phase Patch</span>. Reinstall the
                  official upstream <code className="font-mono text-slate-800">.deb</code> anytime
                  to revert.
                </span>
              </li>
            </ol>
          </div>
        </div>
      </div>

      <div className="mt-8 border-t border-slate-200 pt-6">
        <button
          type="button"
          onClick={() => setShowAdvanced((open) => !open)}
          aria-expanded={showAdvanced}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          <span>Advanced options &amp; script preview</span>
          <ChevronDown
            className={`h-4 w-4 text-slate-400 transition-transform duration-150 ${
              showAdvanced ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>

        {showAdvanced && (
          <div className="mt-5 space-y-5">
            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <div className="space-y-3">
                  <div className="text-xs font-semibold text-slate-900">Build &amp; runtime flags</div>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.installAptDeps}
                      onChange={(e) => onChange({ ...options, installAptDeps: e.target.checked })}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-orange-600"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      Auto-install missing Ubuntu GTK4 &amp; build packages via{' '}
                      <code className="font-mono">apt-get</code>
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.runTests}
                      onChange={(e) => onChange({ ...options, runTests: e.target.checked })}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-orange-600"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      Verify scheduler unit tests with{' '}
                      <code className="font-mono">cargo test -p koharu-pipeline</code>
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.unloadAfterRun}
                      onChange={(e) => onChange({ ...options, unloadAfterRun: e.target.checked })}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-orange-600"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      Unload Translate model immediately when a batch finishes
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.allowEnvOverride}
                      onChange={(e) => onChange({ ...options, allowEnvOverride: e.target.checked })}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-orange-600"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      Allow <code className="font-mono">KOHARU_LOW_VRAM=0</code> environment override
                    </span>
                  </label>
                </div>

                <div className="space-y-4">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">After patching</div>
                    <div className="mt-2 flex flex-wrap gap-1.5 rounded-lg bg-slate-100 p-1">
                      {(
                        [
                          ['build', 'Build Release'],
                          ['dev', 'Launch Dev'],
                          ['test-only', 'Patch & Test Only'],
                        ] as const
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setAction(value)}
                          className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                            options.buildAction === value
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {options.buildAction === 'build' && !options.keepRepoFolder && (
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={options.useBuildCache}
                        onChange={(e) => onChange({ ...options, useBuildCache: e.target.checked })}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-orange-600"
                      />
                      <span className="text-xs text-slate-700 leading-relaxed">
                        Reuse Cargo build cache in <code className="font-mono">~/.cache/koharu-patcher</code>{' '}
                        (auto-trimmed &amp; capped at 20 GB)
                      </span>
                    </label>
                  )}

                  {options.buildAction === 'build' && (
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={options.keepRepoFolder}
                        onChange={(e) => onChange({ ...options, keepRepoFolder: e.target.checked })}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-orange-600"
                      />
                      <span className="text-xs text-slate-700 leading-relaxed">
                        Keep source folder (<code className="font-mono">~/koharu</code>) instead of
                        building in <code className="font-mono">/tmp</code>
                      </span>
                    </label>
                  )}

                  {(options.keepRepoFolder || options.buildAction !== 'build') && (
                    <div>
                      <label
                        htmlFor="repo-dir-input"
                        className="block text-xs font-semibold text-slate-900"
                      >
                        Ubuntu repository path
                      </label>
                      <input
                        id="repo-dir-input"
                        type="text"
                        value={options.repoDir}
                        onChange={(e) => onChange({ ...options, repoDir: e.target.value })}
                        placeholder="~/koharu"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-orange-600 focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setShowScript((v) => !v)}
                  className="text-xs font-medium text-orange-700 hover:text-orange-800 underline underline-offset-4 cursor-pointer"
                >
                  {showScript ? 'Hide generated shell script' : 'View generated shell script'}
                </button>
              </div>
            </div>

            {showScript && <ScriptPreview options={options} />}
          </div>
        )}
      </div>
    </section>
  );
});
