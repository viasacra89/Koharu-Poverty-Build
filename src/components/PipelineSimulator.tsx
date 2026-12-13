import { Play, RotateCcw, SkipForward } from 'lucide-react';
import { memo, useEffect, useState } from 'react';
import type { LowVramMode } from '../lib/patchGenerator';

type SimMode = 'upstream' | LowVramMode;

interface SimStep {
  label: string;
  detail: string;
  activePage: string;
  loaded: {
    detect: boolean;
    recognize: boolean;
    inpaint: boolean;
    translate: boolean;
  };
  vramGb: number;
  note: string;
}

const MODEL_VRAM = {
  detect: 0.7,
  recognize: 1.1,
  inpaint: 2.4,
  translate: 6.4,
};

const SIM_STEPS: Record<SimMode, SimStep[]> = {
  upstream: [
    {
      label: 'Page 1 · Detect',
      detail: 'Loads comic-text-detector into VRAM.',
      activePage: 'Page 1',
      loaded: { detect: true, recognize: false, inpaint: false, translate: false },
      vramGb: 0.7,
      note: 'Model retained in Models::loaded HashMap',
    },
    {
      label: 'Page 1 · Recognize + Inpaint',
      detail: 'Loads OCR and LaMa/Inpaint while keeping Detect loaded.',
      activePage: 'Page 1',
      loaded: { detect: true, recognize: true, inpaint: true, translate: false },
      vramGb: 4.2,
      note: 'Vision stack resident simultaneously',
    },
    {
      label: 'Page 1 · Translate (LLM Load)',
      detail: 'Loads 9B GGUF translator without unloading Detect, Recognize, or Inpaint.',
      activePage: 'Page 1',
      loaded: { detect: true, recognize: true, inpaint: true, translate: true },
      vramGb: 10.6,
      note: 'Peak VRAM collision — OOM risk on 6-8 GB GPUs',
    },
    {
      label: 'Pages 2-3 · All Models Held',
      detail: 'Continues interleaved processing with all four models resident until 5m idle.',
      activePage: 'Pages 2-3',
      loaded: { detect: true, recognize: true, inpaint: true, translate: true },
      vramGb: 10.6,
      note: 'All 4 models pinned in VRAM',
    },
  ],
  'two-phase': [
    {
      label: 'Phase 1 · Load & Run Detect, Recognize, Inpaint',
      detail: 'Loads Detect, Recognize, and Inpaint models and runs them across Page 1.',
      activePage: 'Page 1',
      loaded: { detect: true, recognize: true, inpaint: true, translate: false },
      vramGb: 4.2,
      note: 'Translate blocked by DAG phase barrier',
    },
    {
      label: 'Phase 1 · Finish Vision on Pages 2-3',
      detail: 'Reuses already-loaded Detect, Recognize, and Inpaint models across remaining pages.',
      activePage: 'Pages 2-3',
      loaded: { detect: true, recognize: true, inpaint: true, translate: false },
      vramGb: 4.2,
      note: 'All vision jobs complete before Translate admits',
    },
    {
      label: 'Phase Transition · Unload & Purge Cache',
      detail: 'Models::unload_vision() drops Detect, Recognize, Inpaint and calls empty_cache().',
      activePage: 'Barrier',
      loaded: { detect: false, recognize: false, inpaint: false, translate: false },
      vramGb: 0.0,
      note: 'CUDA & libtorch cache reclaimed',
    },
    {
      label: 'Phase 2 · Load Translate & Run Sequentially',
      detail: 'Loads Translate LLM into clean VRAM and runs Page 1 → Page 2 → Page 3 in order.',
      activePage: 'Pages 1 → 3',
      loaded: { detect: false, recognize: false, inpaint: false, translate: true },
      vramGb: 6.4,
      note: 'Peak VRAM reduced from 10.6 GB to 6.4 GB',
    },
  ],
  'per-stage': [
    {
      label: 'Stage 1 · Detect (Pages 1-3)',
      detail: 'Loads only Detect, processes all pages, then prepares unload.',
      activePage: 'Pages 1-3',
      loaded: { detect: true, recognize: false, inpaint: false, translate: false },
      vramGb: 0.7,
      note: 'Single-model residency',
    },
    {
      label: 'Stage 2 · Unload Detect → Load Recognize',
      detail: 'Drops Detect, empties cache, loads OCR across all pages.',
      activePage: 'Pages 1-3',
      loaded: { detect: false, recognize: true, inpaint: false, translate: false },
      vramGb: 1.1,
      note: 'Only Recognize in VRAM',
    },
    {
      label: 'Stage 3 · Unload Recognize → Load Inpaint',
      detail: 'Drops OCR, empties cache, inpaints all pages.',
      activePage: 'Pages 1-3',
      loaded: { detect: false, recognize: false, inpaint: true, translate: false },
      vramGb: 2.4,
      note: 'Only Inpaint in VRAM',
    },
    {
      label: 'Stage 4 · Unload Inpaint → Sequential Translate',
      detail: 'Drops Inpaint, empties cache, loads Translate and runs Page 1 → 2 → 3.',
      activePage: 'Pages 1 → 3',
      loaded: { detect: false, recognize: false, inpaint: false, translate: true },
      vramGb: 6.4,
      note: 'Each stage isolated in VRAM',
    },
  ],
};

const MODELS = [
  { key: 'detect' as const, name: 'Detect', size: MODEL_VRAM.detect },
  { key: 'recognize' as const, name: 'Recognize', size: MODEL_VRAM.recognize },
  { key: 'inpaint' as const, name: 'Inpaint', size: MODEL_VRAM.inpaint },
  { key: 'translate' as const, name: 'Translate', size: MODEL_VRAM.translate },
];

const MAX_BAR_GB = 12;

interface PipelineSimulatorProps {
  selectedMode: LowVramMode;
}

export const PipelineSimulator = memo(function PipelineSimulator({
  selectedMode,
}: PipelineSimulatorProps) {
  const [simMode, setSimMode] = useState<SimMode>(selectedMode);
  const [stepIndex, setStepIndex] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setSimMode(selectedMode);
    setStepIndex(0);
    setPlaying(false);
  }, [selectedMode]);

  const steps = SIM_STEPS[simMode];
  const current = steps[stepIndex] ?? steps[0];

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setStepIndex((prev) => {
        if (prev + 1 >= steps.length) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 1300);
    return () => window.clearInterval(timer);
  }, [playing, steps.length]);

  const switchMode = (mode: SimMode) => {
    setSimMode(mode);
    setStepIndex(0);
    setPlaying(false);
  };

  const peakVram = Math.max(...steps.map((s) => s.vramGb));
  const vramScale = Math.min(1, current.vramGb / MAX_BAR_GB);

  return (
    <section id="timeline" className="mx-auto max-w-5xl px-6 py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            VRAM residency &amp; execution sequence
          </h2>
          <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
            Step through a 3-page translation run to compare how upstream Koharu holds all four
            models at once versus unloading before Translate.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              ['upstream', 'Upstream Koharu'],
              ['two-phase', 'Patched Two-Phase'],
              ['per-stage', 'Patched Per-Stage'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => switchMode(mode)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                simMode === mode
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (stepIndex >= steps.length - 1) setStepIndex(0);
                setPlaying((p) => !p);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{playing ? 'Pause Simulation' : 'Run Simulation'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setStepIndex((i) => (i + 1) % steps.length);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Next Step</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setStepIndex(0);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>

          <div className="flex items-center gap-6 text-xs text-slate-600 font-mono tabular-nums">
            <span>
              Step {stepIndex + 1}/{steps.length}
            </span>
            <span>Active VRAM: {current.vramGb.toFixed(1)} GB</span>
            <span>Peak Run VRAM: {peakVram.toFixed(1)} GB</span>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-4">
          {steps.map((step, idx) => {
            const active = idx === stepIndex;
            const past = idx < stepIndex;
            return (
              <button
                key={step.label}
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setStepIndex(idx);
                }}
                className={`rounded-lg border p-3.5 text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-orange-600 bg-orange-50/50'
                    : past
                      ? 'border-slate-200 bg-slate-50/70'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500 font-mono tabular-nums">
                  <span>0{idx + 1}</span>
                  <span>{step.vramGb.toFixed(1)} GB</span>
                </div>
                <div className="mt-1.5 text-xs font-semibold text-slate-900">
                  {step.label}
                </div>
                <div className="mt-1 text-xs text-slate-600 leading-snug">
                  {step.note}
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12 pt-5 border-t border-slate-100">
          <div className="lg:col-span-5 space-y-2">
            <div className="text-xs font-medium text-slate-500">
              Current state · {current.activePage}
            </div>
            <div className="text-base font-semibold text-slate-900">{current.label}</div>
            <p className="text-sm text-slate-600 leading-relaxed">{current.detail}</p>
            <div className="pt-2">
              <div className="flex items-center justify-between text-xs text-slate-600 mb-1.5 font-mono tabular-nums">
                <span>Estimated GPU Memory Footprint</span>
                <span>{current.vramGb.toFixed(1)} / {MAX_BAR_GB.toFixed(1)} GB</span>
              </div>
              <div className="h-3 w-full rounded-md bg-slate-100 overflow-hidden">
                <div
                  className={`h-full w-full origin-left transition-transform duration-200 ${
                    current.vramGb > 8.5
                      ? 'bg-red-600'
                      : current.vramGb > 0
                        ? 'bg-orange-600'
                        : 'bg-emerald-600'
                  }`}
                  style={{ transform: `scaleX(${vramScale})` }}
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-4 font-medium">Model Slot</th>
                  <th className="py-2 pr-4 font-medium">Stage</th>
                  <th className="py-2 pr-4 font-medium text-right">Est. Size</th>
                  <th className="py-2 font-medium text-right">Residency State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {MODELS.map((m) => {
                  const isLoaded = current.loaded[m.key];
                  return (
                    <tr key={m.key} className="h-10">
                      <td className="py-2 pr-4 font-medium text-slate-900">{m.name}</td>
                      <td className="py-2 pr-4 font-mono text-slate-600">
                        Stage::{m.name}
                      </td>
                      <td className="py-2 pr-4 font-mono tabular-nums text-right text-slate-700">
                        {m.size.toFixed(1)} GB
                      </td>
                      <td className="py-2 text-right font-medium">
                        {isLoaded ? (
                          <span className="text-orange-700">Loaded in VRAM</span>
                        ) : (
                          <span className="text-emerald-700">Unloaded / Free</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
});
