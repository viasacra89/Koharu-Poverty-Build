import { Download, RefreshCw } from 'lucide-react';
import { memo } from 'react';

export type AppTab = 'patcher' | 'instructions' | 'timeline' | 'diff' | 'logs';

export interface LastCheckedMain {
  version: string;
  commit: string;
  compatible: boolean;
  checkedAt?: string;
}

interface HeaderProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onDownloadScript: () => void;
  onCheckUpstream: () => void;
  checkingUpstream: boolean;
  lastChecked: LastCheckedMain;
}

const NAV_ITEMS: readonly { id: AppTab; label: string }[] = [
  { id: 'patcher', label: 'Patcher' },
  { id: 'instructions', label: 'Instructions' },
  { id: 'timeline', label: 'VRAM Timeline' },
  { id: 'diff', label: 'Source Diff' },
  { id: 'logs', label: 'Error Log' },
];

export const Header = memo(function Header({
  activeTab,
  onSelectTab,
  onDownloadScript,
  onCheckUpstream,
  checkingUpstream,
  lastChecked,
}: HeaderProps) {
  const shortCommit = lastChecked.commit.slice(0, 7);
  const checkedTitle = `Last checked compatibility against koharu-rs/koharu main v${lastChecked.version} (${lastChecked.commit}) — ${
    lastChecked.compatible ? 'compatible' : 'patch conflict detected'
  }`;

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-3.5">
        <div className="flex flex-col shrink-0">
          <button
            type="button"
            onClick={() => onSelectTab('patcher')}
            className="text-left font-display text-lg font-bold leading-tight tracking-tight text-slate-900 whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-orange-600"
          >
            Koharu Patcher
          </button>
          <span
            title={checkedTitle}
            className={`mt-0.5 font-mono text-[11px] leading-none whitespace-nowrap ${
              lastChecked.compatible ? 'text-slate-500' : 'text-amber-700 font-medium'
            }`}
          >
            {lastChecked.compatible ? 'Checked main' : 'Conflict main'} v{lastChecked.version} (
            {shortCommit})
          </span>
        </div>

        <nav
          aria-label="Primary"
          className="hidden lg:flex items-center gap-5 text-sm font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-orange-600 ${
                  active
                    ? 'text-slate-900 underline decoration-orange-600 decoration-2'
                    : 'text-slate-600 hover:text-slate-900 hover:underline'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onCheckUpstream}
            disabled={checkingUpstream}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 shrink-0 text-slate-500 ${checkingUpstream ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{checkingUpstream ? 'Checking…' : 'Check latest Koharu'}</span>
          </button>

          <button
            type="button"
            onClick={onDownloadScript}
            className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-sm font-medium text-white hover:bg-orange-700 active:bg-orange-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600"
          >
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Download Patcher</span>
          </button>
        </div>
      </div>

      <nav
        aria-label="Mobile"
        className="flex lg:hidden items-center gap-5 overflow-x-auto border-t border-slate-100 px-6 py-2.5 text-xs font-medium"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors underline-offset-4 ${
                active
                  ? 'text-slate-900 underline decoration-orange-600 decoration-2'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          );
        })}
        <button
          type="button"
          onClick={onCheckUpstream}
          disabled={checkingUpstream}
          className="sm:hidden inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-orange-700 hover:text-orange-800 disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw
            className={`h-3 w-3 shrink-0 ${checkingUpstream ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{checkingUpstream ? 'Checking…' : 'Check latest Koharu'}</span>
        </button>
      </nav>
    </header>
  );
});
