import { Check, Copy } from 'lucide-react';
import { memo, useState } from 'react';

interface InstructionsViewProps {
  onOpenLogs: () => void;
}

const CMD_RUN = `chmod +x ~/Downloads/koharu-low-vram-patcher.sh
~/Downloads/koharu-low-vram-patcher.sh`;

const CMD_RUNTIME = `RUST_LOG=koharu_pipeline=info koharu
KOHARU_LOW_VRAM=0 koharu`;

const CMD_CACHE = `du -sh ~/.cache/koharu-patcher
rm -rf ~/.cache/koharu-patcher`;

const CMD_REVERT = `sudo apt-get install -y --reinstall ./Koharu_*.deb`;

function CommandBlock({
  id,
  command,
  copiedId,
  onCopy,
}: {
  id: string;
  command: string;
  copiedId: string | null;
  onCopy: (id: string, text: string) => void;
}) {
  const isCopied = copiedId === id;
  return (
    <div className="mt-3 rounded-lg bg-slate-900 p-3">
      <div className="flex items-center justify-end pb-1.5 mb-1.5 border-b border-slate-800">
        <button
          type="button"
          onClick={() => onCopy(id, command)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          {isCopied ? (
            <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
          ) : (
            <Copy className="h-3 w-3 text-slate-400" aria-hidden="true" />
          )}
          <span>{isCopied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="font-mono text-xs text-slate-100 overflow-x-auto leading-relaxed">
        {command}
      </pre>
    </div>
  );
}

export const InstructionsView = memo(function InstructionsView({
  onOpenLogs,
}: InstructionsViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      // Clipboard restricted
    }
  };

  return (
    <section id="instructions" className="mx-auto max-w-5xl px-6 py-12">
      <div className="max-w-2xl">
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">
          Ubuntu installation &amp; usage instructions
        </h2>
        <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
          Step-by-step instructions for patching Koharu on Ubuntu 22.04, 24.04, and 26.04, verifying
          the build, managing the Cargo cache, and reverting to upstream anytime.
        </p>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="font-mono text-xs font-semibold text-orange-700">01</div>
          <h3 className="mt-1.5 text-base font-semibold text-slate-900">
            Pick a mode &amp; download the script
          </h3>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            On the <span className="font-medium text-slate-800">Patcher</span> tab, choose{' '}
            <span className="font-medium text-slate-800">Two-Phase (Recommended)</span> to run
            Detect, Recognize, and Inpaint together before unloading VRAM for Translate—or{' '}
            <span className="font-medium text-slate-800">Per-Stage (Ultra-Low)</span> to unload
            between every stage. Then click{' '}
            <span className="font-medium text-slate-800">Download Ubuntu Patcher (.sh)</span>.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="font-mono text-xs font-semibold text-orange-700">02</div>
          <h3 className="mt-1.5 text-base font-semibold text-slate-900">
            Run the patcher in Ubuntu Terminal
          </h3>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Make the downloaded script executable and run it. Enter your{' '}
            <code className="font-mono text-xs text-slate-800">sudo</code> password when prompted so
            Ubuntu can install missing build libraries and replace the Koharu package.
          </p>
          <CommandBlock id="run" command={CMD_RUN} copiedId={copiedId} onCopy={handleCopy} />
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="font-mono text-xs font-semibold text-orange-700">03</div>
          <h3 className="mt-1.5 text-base font-semibold text-slate-900">
            Wait for the completion banner
          </h3>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            The terminal displays a 6-step progress bar and 15-second compile updates while it
            shallow-clones Koharu into <code className="font-mono text-xs text-slate-800">/tmp</code>,
            applies the patch, runs scheduler tests, builds a local{' '}
            <code className="font-mono text-xs text-slate-800">.deb</code>, installs it, and deletes
            temporary files. The first build takes roughly 5–8 minutes; later updates reuse your
            Cargo cache and finish much faster.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="font-mono text-xs font-semibold text-orange-700">04</div>
          <h3 className="mt-1.5 text-base font-semibold text-slate-900">
            Launch Koharu &amp; confirm the patch
          </h3>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Open Koharu from Show Apps normally. When it opens, look for{' '}
            <span className="font-medium text-slate-800">Koharu (Poverty Build)</span> at the top of
            the window. Inside a project, you will see a live{' '}
            <span className="font-medium text-slate-800">GPU free VRAM</span> bar on the left side
            of the top editor bar and{' '}
            <span className="font-medium text-slate-800">Two-Phase Patch</span> beside the model
            selector.
          </p>
        </div>
      </div>

      <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900">Logs &amp; temporary bypass</h3>
          <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
            Watch live phase transitions and VRAM unloading in Terminal, or temporarily launch with
            upstream scheduling without rebuilding.
          </p>
          <CommandBlock
            id="runtime"
            command={CMD_RUNTIME}
            copiedId={copiedId}
            onCopy={handleCopy}
          />
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900">Cargo build cache (20 GB cap)</h3>
          <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
            Compiled Rust dependencies are cached in{' '}
            <code className="font-mono text-slate-800">~/.cache/koharu-patcher</code>, auto-trimmed
            after each build, and auto-cleared if it reaches 20 GB.
          </p>
          <CommandBlock id="cache" command={CMD_CACHE} copiedId={copiedId} onCopy={handleCopy} />
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900">Revert to official Koharu</h3>
          <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
            Download the official Ubuntu <code className="font-mono text-slate-800">.deb</code> from
            the{' '}
            <a
              href="https://github.com/koharu-rs/koharu"
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-orange-700 hover:text-orange-800 underline underline-offset-2"
            >
              koharu-rs/koharu
            </a>{' '}
            <a
              href="https://github.com/koharu-rs/koharu/releases"
              target="_blank"
              rel="noopener noreferrer"
              className="text-orange-700 hover:text-orange-800 underline underline-offset-2"
            >
              GitHub releases
            </a>{' '}
            page and reinstall it over the patched package.
          </p>
          <CommandBlock id="revert" command={CMD_REVERT} copiedId={copiedId} onCopy={handleCopy} />
        </div>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-6 py-4">
        <div className="text-xs text-slate-600 leading-relaxed">
          <span className="font-semibold text-slate-900">Hit an error during patching?</span> Every
          failed run writes full terminal output and system versions to{' '}
          <code className="font-mono text-slate-800">~/koharu-patcher-error.log</code>.
        </div>
        <button
          type="button"
          onClick={onOpenLogs}
          className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          Open Error Log Diagnostics
        </button>
      </div>
    </section>
  );
});
