import { execFileSync } from 'child_process';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  DEFAULT_PATCH_OPTIONS,
  generateFilePatches,
  generateUbuntuScript,
  generateUnifiedPatch,
  UPSTREAM_COMMIT,
  UPSTREAM_VERSION,
  type LowVramMode,
  type PatchOptions,
  type UbuntuBuildAction,
  type UpstreamCheckReport,
  type UpstreamFileCheck,
} from './src/lib/patchGenerator.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const GITHUB_HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'koharu-poverty-build',
};

function parseOptions(query: express.Request['query']): PatchOptions {
  const mode: LowVramMode =
    query.mode === 'per-stage' ? 'per-stage' : 'two-phase';
  const buildAction: UbuntuBuildAction =
    query.action === 'dev' || query.action === 'test-only'
      ? query.action
      : 'build';
  const repoDir =
    typeof query.dir === 'string' && query.dir.trim().length > 0
      ? query.dir.trim().replace(/[^a-zA-Z0-9_./~-]/g, '') || '~/koharu'
      : DEFAULT_PATCH_OPTIONS.repoDir;

  return {
    mode,
    unloadAfterRun: query.unloadAfterRun !== '0',
    allowEnvOverride: query.allowEnv !== '0',
    repoDir,
    keepRepoFolder: query.keep === '1',
    useBuildCache: query.cache !== '0',
    runTests: query.tests !== '0',
    buildAction,
    installAptDeps: query.apt !== '0',
  };
}

async function fetchJson(url: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    headers: GITHUB_HEADERS,
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    throw new Error(`GitHub returned HTTP ${response.status}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

async function checkLatestKoharu(options: PatchOptions): Promise<UpstreamCheckReport> {
  const [commitData, releaseData] = await Promise.all([
    fetchJson('https://api.github.com/repos/koharu-rs/koharu/commits/main').catch(() =>
      fetchJson('https://api.github.com/repos/koharu-rs/koharu/commits/HEAD'),
    ),
    fetchJson('https://api.github.com/repos/koharu-rs/koharu/releases/latest').catch(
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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koharu-compat-'));

  try {
    const fileChecks: UpstreamFileCheck[] = [];

    await Promise.all(
      patches.map(async (filePatch) => {
        const rawUrl = `https://raw.githubusercontent.com/koharu-rs/koharu/${latestCommit}/${filePatch.path}`;
        const res = await fetch(rawUrl, {
          headers: { 'User-Agent': 'koharu-poverty-build' },
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) {
          fileChecks.push({
            path: filePatch.path,
            label: filePatch.label,
            ok: false,
            detail: `File missing or moved upstream (HTTP ${res.status})`,
          });
          return;
        }
        const content = await res.text();
        const dest = path.join(tmpDir, filePatch.path);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, content, 'utf8');
      }),
    );

    const missingPaths = new Set(fileChecks.map((f) => f.path));

    for (let idx = 0; idx < patches.length; idx += 1) {
      const filePatch = patches[idx];
      if (missingPaths.has(filePatch.path)) continue;
      const patchFile = path.join(tmpDir, `check-${idx}.patch`);
      fs.writeFileSync(patchFile, `${filePatch.diff}\n`, 'utf8');
      try {
        execFileSync('git', ['apply', '--check', patchFile], {
          cwd: tmpDir,
          stdio: 'pipe',
        });
        fileChecks.push({
          path: filePatch.path,
          label: filePatch.label,
          ok: true,
          detail: 'Applies cleanly',
        });
      } catch (err) {
        const stderr =
          err instanceof Error && 'stderr' in err && Buffer.isBuffer(err.stderr)
            ? err.stderr.toString('utf8').trim().split('\n')[0]
            : 'Patch hunk conflict';
        fileChecks.push({
          path: filePatch.path,
          label: filePatch.label,
          ok: false,
          detail: stderr || 'Patch hunk conflict',
        });
      }
    }

    const orderedChecks = patches.map(
      (p) =>
        fileChecks.find((c) => c.path === p.path) ?? {
          path: p.path,
          label: p.label,
          ok: false,
          detail: 'Check did not complete',
        },
    );

    const compatible = orderedChecks.every((c) => c.ok);
    const isNewerRelease =
      latestCommit !== UPSTREAM_COMMIT || rawTag !== UPSTREAM_VERSION;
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
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/check-upstream', async (req, res) => {
    try {
      const options = parseOptions(req.query);
      const report = await checkLatestKoharu(options);
      res.json(report);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to reach GitHub';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/patcher.sh', (req, res) => {
    const options = parseOptions(req.query);
    const script = generateUbuntuScript(options);
    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="koharu-low-vram-patcher.sh"',
    );
    res.send(script);
  });

  app.get('/api/koharu-low-vram.patch', (req, res) => {
    const options = parseOptions(req.query);
    const patch = generateUnifiedPatch(options);
    res.setHeader('Content-Type', 'text/x-diff; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="koharu-low-vram.patch"',
    );
    res.send(patch);
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Koharu Low-VRAM Patcher running at http://localhost:${PORT}`);
  });
}

startServer();
