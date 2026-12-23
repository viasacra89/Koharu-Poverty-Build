import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { DiffInspector } from './components/DiffInspector';
import { Header, type AppTab, type LastCheckedMain } from './components/Header';
import { InstructionsView } from './components/InstructionsView';
import { LogUploader } from './components/LogUploader';
import { PatcherWorkbench } from './components/PatcherWorkbench';
import { PipelineSimulator } from './components/PipelineSimulator';
import {
  DEFAULT_PATCH_OPTIONS,
  generateUbuntuScript,
  generateUnifiedPatch,
  UPSTREAM_COMMIT,
  UPSTREAM_VERSION,
  type PatchOptions,
  type UpstreamCheckReport,
} from './lib/patchGenerator';
import { checkLatestKoharuClient } from './lib/upstreamClientCheck';

const LAST_CHECKED_STORAGE_KEY = 'koharu-patcher:last-checked-main';

function loadInitialLastChecked(): LastCheckedMain {
  const baseline: LastCheckedMain = {
    version: UPSTREAM_VERSION,
    commit: UPSTREAM_COMMIT,
    compatible: true,
  };
  try {
    const raw = window.localStorage.getItem(LAST_CHECKED_STORAGE_KEY);
    if (!raw) return baseline;
    const parsed = JSON.parse(raw) as Partial<LastCheckedMain> & { baselineCommit?: string };
    if (
      parsed.baselineCommit === UPSTREAM_COMMIT &&
      typeof parsed.version === 'string' &&
      typeof parsed.commit === 'string' &&
      typeof parsed.compatible === 'boolean'
    ) {
      return {
        version: parsed.version,
        commit: parsed.commit,
        compatible: parsed.compatible,
        checkedAt: typeof parsed.checkedAt === 'string' ? parsed.checkedAt : undefined,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return baseline;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('patcher');
  const [options, setOptions] = useState<PatchOptions>(DEFAULT_PATCH_OPTIONS);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [checkingUpstream, setCheckingUpstream] = useState(false);
  const checkingUpstreamRef = useRef(false);
  const [lastChecked, setLastChecked] = useState<LastCheckedMain>(loadInitialLastChecked);
  const [upstreamReport, setUpstreamReport] = useState<UpstreamCheckReport | null>(null);
  const [upstreamError, setUpstreamError] = useState<string | null>(null);

  const handleDownloadScript = useCallback(() => {
    const script = generateUbuntuScript(optionsRef.current);
    triggerDownload(
      'koharu-low-vram-patcher.sh',
      script,
      'text/x-shellscript;charset=utf-8',
    );
  }, []);

  const handleDownloadPatch = useCallback(() => {
    const patch = generateUnifiedPatch(optionsRef.current);
    triggerDownload(
      'koharu-low-vram.patch',
      patch,
      'text/x-diff;charset=utf-8',
    );
  }, []);

  const handleOpenLogs = useCallback(() => {
    setActiveTab('logs');
  }, []);

  const handleCheckUpstream = useCallback(async () => {
    if (checkingUpstreamRef.current) return;
    checkingUpstreamRef.current = true;
    setCheckingUpstream(true);
    setUpstreamError(null);
    try {
      const report = await checkLatestKoharuClient(optionsRef.current);
      setUpstreamReport(report);
      const nextChecked: LastCheckedMain = {
        version: report.latestVersion,
        commit: report.latestCommit,
        compatible: report.compatible,
        checkedAt: report.checkedAt,
      };
      setLastChecked(nextChecked);
      try {
        window.localStorage.setItem(
          LAST_CHECKED_STORAGE_KEY,
          JSON.stringify({ ...nextChecked, baselineCommit: UPSTREAM_COMMIT }),
        );
      } catch {
        // Ignore storage errors
      }
    } catch (err) {
      setUpstreamReport(null);
      setUpstreamError(
        err instanceof Error ? err.message : 'Unable to check latest Koharu release',
      );
    } finally {
      checkingUpstreamRef.current = false;
      setCheckingUpstream(false);
    }
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Header
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onDownloadScript={handleDownloadScript}
        onCheckUpstream={handleCheckUpstream}
        checkingUpstream={checkingUpstream}
        lastChecked={lastChecked}
      />

      {(upstreamReport || upstreamError) && (
        <div className="mx-auto w-full max-w-5xl px-6 pt-5">
          <div
            role="status"
            className={`rounded-lg border p-3.5 text-xs ${
              upstreamError
                ? 'border-red-200 bg-red-50/70 text-red-900'
                : upstreamReport?.compatible
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                  : 'border-amber-200 bg-amber-50/70 text-amber-950'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                {upstreamError || !upstreamReport?.compatible ? (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700"
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-0">
                  <div className="font-semibold">
                    {upstreamError
                      ? 'Upstream check failed'
                      : upstreamReport?.compatible
                        ? upstreamReport.isNewerRelease
                          ? `Compatible with newer Koharu v${upstreamReport.latestVersion}`
                          : `Up to date with Koharu v${upstreamReport.latestVersion}`
                        : `Patch conflict on Koharu v${upstreamReport?.latestVersion}`}
                  </div>
                  <p className="mt-0.5 leading-relaxed opacity-90">
                    {upstreamError ?? upstreamReport?.summary}
                  </p>
                  {upstreamReport && !upstreamReport.compatible && (
                    <ul className="mt-2 space-y-1 font-mono text-[11px]">
                      {upstreamReport.files
                        .filter((file) => !file.ok)
                        .map((file) => (
                          <li key={file.path}>
                            {file.path}: {file.detail}
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setUpstreamReport(null);
                  setUpstreamError(null);
                }}
                aria-label="Dismiss compatibility check"
                className="rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer shrink-0"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="flex-1">
        {activeTab === 'patcher' && (
          <PatcherWorkbench
            options={options}
            onChange={setOptions}
            onDownloadScript={handleDownloadScript}
            onDownloadPatch={handleDownloadPatch}
          />
        )}

        {activeTab === 'instructions' && (
          <InstructionsView onOpenLogs={handleOpenLogs} />
        )}

        {activeTab === 'timeline' && (
          <PipelineSimulator selectedMode={options.mode} />
        )}

        {activeTab === 'diff' && (
          <DiffInspector
            mode={options.mode}
            unloadAfterRun={options.unloadAfterRun}
            allowEnvOverride={options.allowEnvOverride}
          />
        )}

        {activeTab === 'logs' && <LogUploader />}
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-5 text-xs text-slate-500">
          <span>
            Koharu Low-VRAM Patcher · Targets{' '}
            <a
              href="https://github.com/koharu-rs/koharu"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-orange-700 underline decoration-slate-300 underline-offset-2 hover:decoration-orange-600 transition-colors"
            >
              koharu-rs/koharu
            </a>
          </span>
          <span>Sequential VRAM execution patch for Ubuntu</span>
        </div>
      </footer>
    </div>
  );
}
