# Koharu (Poverty Build)

A low-VRAM sequential execution patcher for [koharu-rs/koharu](https://github.com/koharu-rs/koharu) on Ubuntu (22.04 / 24.04 / 26.04), verified against upstream **v0.128.0** (`0e26847`).

Upstream Koharu keeps Detect, Recognize, Inpaint, and Translate models loaded in GPU memory simultaneously (~10.6 GB peak VRAM). **Koharu (Poverty Build)** patches `crates/koharu-pipeline` so vision models finish across all pages first, unload from VRAM with a libtorch cache purge, and then run Translate sequentially page-by-page (~6.4 GB peak VRAM)—making local translation viable on 6–8 GB GPUs.

## What the patch changes

- **Two-Phase mode (default)**: Runs `Detect + Recognize + Inpaint` across all queued pages, unloads those models and calls `empty_cache()`, then loads and runs `Translate` sequentially page-by-page.
- **Per-Stage mode (optional)**: Unloads VRAM after every individual stage for ultra-low VRAM GPUs.
- **UI indicators**:
  - Displays **Koharu (Poverty Build)** in the top title bar on the startup and initial Projects screens.
  - Displays a live **GPU free VRAM** bar on the left side of the editor command bar (matching `File → Settings → Hardware` and clickable to open Hardware settings).
  - Displays **Two-Phase Patch** in the top-middle editor command bar beside the model selector and Run/Stop button (when Two-Phase mode is enabled).
- **Runtime override**: Set `KOHARU_LOW_VRAM=0` when launching Koharu to temporarily revert to upstream scheduling without rebuilding.

## Quick Start (Ubuntu — Patch & Install Directly)

If you just want to patch and install Koharu on Ubuntu right away, run the pre-generated Two-Phase script included in this repository:

```bash
chmod +x scripts/koharu-low-vram-patcher.sh
./scripts/koharu-low-vram-patcher.sh
```

What the script does:
1. Checks and installs required Ubuntu GTK4 / Clang / LLVM build libraries via `apt-get`.
2. Shallow-clones `koharu-rs/koharu` into a temporary `/tmp` workspace.
3. Applies the low-VRAM patch and runs `cargo test -p koharu-pipeline`.
4. Builds a local `.deb` package (`--no-sign`, updater signing disabled) using an auto-trimmed Cargo cache in `~/.cache/koharu-patcher` capped at 20 GB.
5. Reinstalls over your default system Koharu package (`/usr/bin/koharu` + Show Apps shortcut) and cleans up `/tmp`.

If a build fails, the script saves full diagnostic output to `~/koharu-patcher-error.log`.

## Running the Web Patcher UI

This repository also includes the interactive web interface to customize patch options, inspect source diffs, simulate VRAM timelines, and diagnose error logs.

### Prerequisites
- Node.js 20+ (or Bun 1.2+)

### Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

### Production Build

```bash
npm run build
NODE_ENV=production npm start
```

### GitHub Pages Deployment

This web app is fully static—including script/patch generation, VRAM timeline simulation, log diagnostics, and the live **Check latest Koharu** compatibility checker (which queries GitHub's public API directly from the browser).

A GitHub Actions workflow is included at `.github/workflows/deploy-pages.yml`:
1. Push this repository to GitHub (`main` branch).
2. Open **Settings → Pages** in your GitHub repository.
3. Under **Build and deployment**, set **Source** to **GitHub Actions**.
4. Push to `main` (or trigger the **Deploy to GitHub Pages** workflow manually) to publish the built site.

### Regenerating Standalone Scripts & Patches

After editing `src/lib/patchGenerator.ts`, regenerate `scripts/koharu-low-vram-patcher.sh` and `patches/koharu-low-vram.patch`:

```bash
npm run generate
```

## Runtime Commands & Reverting

- **Watch sequential unloading logs**:
  ```bash
  RUST_LOG=koharu_pipeline=info koharu
  ```
- **Temporarily disable low-VRAM mode**:
  ```bash
  KOHARU_LOW_VRAM=0 koharu
  ```
- **Revert to official upstream Koharu**:
  Reinstall the official `.deb` from the [koharu-rs/koharu releases](https://github.com/koharu-rs/koharu/releases) page:
  ```bash
  sudo apt-get install -y --reinstall ./Koharu_*.deb
  ```

## Credits & License

This is an unofficial community patcher for [koharu-rs/koharu](https://github.com/koharu-rs/koharu). All credit for Koharu belongs to its upstream authors.

Licensed under the [MIT License](LICENSE).
