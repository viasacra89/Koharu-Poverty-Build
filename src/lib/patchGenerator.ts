export type LowVramMode = 'two-phase' | 'per-stage';
export type UbuntuBuildAction = 'build' | 'dev' | 'test-only';

export interface PatchOptions {
  mode: LowVramMode;
  unloadAfterRun: boolean;
  allowEnvOverride: boolean;
  repoDir: string;
  keepRepoFolder: boolean;
  useBuildCache: boolean;
  runTests: boolean;
  buildAction: UbuntuBuildAction;
  installAptDeps: boolean;
}

export const DEFAULT_PATCH_OPTIONS: PatchOptions = {
  mode: 'two-phase',
  unloadAfterRun: true,
  allowEnvOverride: true,
  repoDir: '~/koharu',
  keepRepoFolder: false,
  useBuildCache: true,
  runTests: true,
  buildAction: 'build',
  installAptDeps: true,
};

export const UPSTREAM_REPO_URL = 'https://github.com/koharu-rs/koharu.git';
export const UPSTREAM_VERSION = '0.128.0';
export const UPSTREAM_COMMIT = '0e268472c065150f095be83182b1c74c81e021f5';

export interface FilePatch {
  path: string;
  label: string;
  summary: string;
  diff: string;
}

export interface UpstreamFileCheck {
  path: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface UpstreamCheckReport {
  checkedAt: string;
  verifiedVersion: string;
  verifiedCommit: string;
  latestVersion: string;
  latestCommit: string;
  latestDate: string | null;
  isNewerRelease: boolean;
  compatible: boolean;
  files: UpstreamFileCheck[];
  summary: string;
}

function buildConfigPatch(options: PatchOptions): FilePatch {
  const helperBody = options.allowEnvOverride
    ? `/// Returns whether low-VRAM sequential phase execution is active.
/// Enabled by default; set \`KOHARU_LOW_VRAM=0\` or \`false\` to disable.
pub(crate) fn low_vram_enabled() -> bool {
    match std::env::var("KOHARU_LOW_VRAM") {
        Ok(value) => !matches!(
            value.trim().to_ascii_lowercase().as_str(),
            "0" | "false" | "off" | "no"
        ),
        Err(_) => true,
    }
}`
    : `/// Returns whether low-VRAM sequential phase execution is active.
pub(crate) const fn low_vram_enabled() -> bool {
    true
}`;

  const helperLines = helperBody
    .split('\n')
    .map((line) => `+${line}`)
    .join('\n');
  const addedLineCount = helperBody.split('\n').length + 1;
  const oldCount = 6;
  const newCount = oldCount + addedLineCount;

  const diff = `diff --git a/crates/koharu-pipeline/src/config.rs b/crates/koharu-pipeline/src/config.rs
--- a/crates/koharu-pipeline/src/config.rs
+++ b/crates/koharu-pipeline/src/config.rs
@@ -21,${oldCount} +21,${newCount} @@ impl koharu_config::Section for PipelineConfig {
     const NAME: &'static str = "pipeline";
 }
 
${helperLines}
+
 #[cfg(test)]
 mod tests {
     use super::*;`;

  return {
    path: 'crates/koharu-pipeline/src/config.rs',
    label: 'config.rs',
    summary: options.allowEnvOverride
      ? 'Adds low_vram_enabled() defaulting to true with KOHARU_LOW_VRAM=0 runtime opt-out.'
      : 'Adds compile-time low_vram_enabled() helper defaulting to true.',
    diff,
  };
}

function buildGpuPatch(options: PatchOptions): FilePatch {
  const getGuard =
    options.mode === 'per-stage'
      ? `        if !self.loaded.contains_key(key) {
+            if crate::config::low_vram_enabled() {
+                self.unload_other_stages(key.stage);
+            }`
      : `        if !self.loaded.contains_key(key) {
+            if crate::config::low_vram_enabled() {
+                match key.stage {
+                    Stage::Translate => self.unload_vision(),
+                    Stage::Detect | Stage::Recognize | Stage::Inpaint => {
+                        self.unload_stage(Stage::Translate);
+                    }
+                }
+            }`;

  const getGuardAddedLines = options.mode === 'per-stage' ? 3 : 8;

  const extraMethods =
    options.mode === 'per-stage'
      ? `    /// Unloads Detect, Recognize, and Inpaint models before loading Translate,
    /// freeing libtorch's cache so llama.cpp sees the freed memory.
    pub(crate) fn unload_vision(&mut self) {
        let loaded = self.loaded.len();
        self.loaded.retain(|key, _| key.stage == Stage::Translate);
        if self.loaded.len() < loaded {
            tracing::info!(
                unloaded = loaded - self.loaded.len(),
                "unloaded vision models before translation"
            );
            self.empty_cache();
        }
    }

    /// Unloads every loaded model belonging to \`stage\`, then empties libtorch's cache.
    pub(crate) fn unload_stage(&mut self, stage: Stage) {
        let loaded = self.loaded.len();
        self.loaded.retain(|key, _| key.stage != stage);
        if self.loaded.len() < loaded {
            if stage == Stage::Translate {
                // koharu-llm drops its llama.cpp context on a worker thread once the
                // last DynModel handle drops; wait briefly so CUDA frees VRAM.
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
            self.empty_cache();
        }
    }

    /// Unloads every loaded model not belonging to \`keep\`, then empties libtorch's cache.
    pub(crate) fn unload_other_stages(&mut self, keep: Stage) {
        let loaded = self.loaded.len();
        let mut unloaded_translate = false;
        self.loaded.retain(|key, _| {
            let retain = key.stage == keep;
            if !retain && key.stage == Stage::Translate {
                unloaded_translate = true;
            }
            retain
        });
        if self.loaded.len() < loaded {
            tracing::info!(
                %keep,
                unloaded = loaded - self.loaded.len(),
                "unloaded other stage models"
            );
            if unloaded_translate {
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
            self.empty_cache();
        }
    }`
      : `    /// Unloads Detect, Recognize, and Inpaint models before loading Translate,
    /// freeing libtorch's cache so llama.cpp sees the freed memory.
    pub(crate) fn unload_vision(&mut self) {
        let loaded = self.loaded.len();
        self.loaded.retain(|key, _| key.stage == Stage::Translate);
        if self.loaded.len() < loaded {
            tracing::info!(
                unloaded = loaded - self.loaded.len(),
                "unloaded vision models before translation"
            );
            self.empty_cache();
        }
    }

    /// Unloads every loaded model belonging to \`stage\`, then empties libtorch's cache.
    pub(crate) fn unload_stage(&mut self, stage: Stage) {
        let loaded = self.loaded.len();
        self.loaded.retain(|key, _| key.stage != stage);
        if self.loaded.len() < loaded {
            if stage == Stage::Translate {
                // koharu-llm drops its llama.cpp context on a worker thread once the
                // last DynModel handle drops; wait briefly so CUDA frees VRAM.
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
            self.empty_cache();
        }
    }`;

  const extraLines = extraMethods
    .split('\n')
    .map((line) => (line.length ? `+${line}` : '+'))
    .join('\n');
  const extraCount = extraMethods.split('\n').length + 1;

  const diff = `diff --git a/crates/koharu-pipeline/src/gpu.rs b/crates/koharu-pipeline/src/gpu.rs
--- a/crates/koharu-pipeline/src/gpu.rs
+++ b/crates/koharu-pipeline/src/gpu.rs
@@ -176,7 +176,${7 + getGuardAddedLines} @@ impl Models {
         M: Send + 'static,
         F: Future<Output = anyhow::Result<M>>,
     {
-        if !self.loaded.contains_key(key) {
+${getGuard}
             let _span = tracing::info_span!("load", model = %key.name).entered();
             // This thread isn't the runtime's, so a load here would outlive
             // its shutdown, and Tokio panics on a timer polled after, as a
@@ -225,6 +${225 + getGuardAddedLines},${6 + extraCount} @@ impl Models {
         }
     }
 
${extraLines}
+
     /// Empties libtorch's cache. It's left until a model has loaded on the
     /// device: before, the runtime hasn't loaded libtorch, as a project
     /// opening stops what isn't running.`;

  return {
    path: 'crates/koharu-pipeline/src/gpu.rs',
    label: 'gpu.rs',
    summary:
      options.mode === 'per-stage'
        ? 'Adds unload_vision(), unload_stage(), and unload_other_stages() with automatic libtorch cache release before loading any new stage.'
        : 'Adds unload_vision() and unload_stage(Stage::Translate) with libtorch cache release before loading Translate or Vision models.',
    diff,
  };
}

function buildRunPatch(options: PatchOptions): FilePatch {
  const newGraphBody =
    options.mode === 'per-stage'
      ? `        let mut graph = StableDiGraph::new();
        let mut translated = None;
        let mut first_translate = None;
        let mut detect_jobs = Vec::new();
        let mut recognize_jobs = Vec::new();
        let mut inpaint_jobs = Vec::new();
        for (index, (page, blocks)) in plan.pages.into_iter().enumerate() {
            let jobs: BTreeMap<Stage, NodeIndex> = stages
                .iter()
                .map(|&stage| {
                    let job = Job {
                        page,
                        index,
                        stage,
                        blocks: blocks.clone(),
                        running: false,
                    };
                    (stage, graph.add_node(job))
                })
                .collect();
            if let Some(&detect) = jobs.get(&Stage::Detect) {
                detect_jobs.push(detect);
                for (_, &job) in jobs.range(Stage::Recognize..) {
                    graph.add_edge(detect, job, ());
                }
            }
            if let Some(&recognize) = jobs.get(&Stage::Recognize) {
                recognize_jobs.push(recognize);
            }
            if let Some(&inpaint) = jobs.get(&Stage::Inpaint) {
                inpaint_jobs.push(inpaint);
            }
            if let Some(&translate) = jobs.get(&Stage::Translate) {
                first_translate.get_or_insert(translate);
                if let Some(&recognize) = jobs.get(&Stage::Recognize) {
                    graph.add_edge(recognize, translate, ());
                }
                if let Some(before) = translated.replace(translate) {
                    graph.add_edge(before, translate, ());
                }
            }
        }
        if crate::config::low_vram_enabled() {
            // Ultra-low-VRAM barriers: finish each stage across all pages
            // before loading the next stage's model.
            let mut phases: Vec<Vec<NodeIndex>> = Vec::new();
            if !detect_jobs.is_empty() {
                phases.push(detect_jobs);
            }
            if !recognize_jobs.is_empty() {
                phases.push(recognize_jobs);
            }
            if !inpaint_jobs.is_empty() {
                phases.push(inpaint_jobs);
            }
            for pair in phases.windows(2) {
                for &prev in &pair[0] {
                    for &next in &pair[1] {
                        if !graph.contains_edge(prev, next) {
                            graph.add_edge(prev, next, ());
                        }
                    }
                }
            }
            if let (Some(last_phase), Some(translate)) = (phases.last(), first_translate) {
                for &prev in last_phase {
                    if !graph.contains_edge(prev, translate) {
                        graph.add_edge(prev, translate, ());
                    }
                }
            }
        }`
      : `        let mut graph = StableDiGraph::new();
        let mut translated = None;
        let mut first_translate = None;
        let mut vision_jobs = Vec::new();
        for (index, (page, blocks)) in plan.pages.into_iter().enumerate() {
            let jobs: BTreeMap<Stage, NodeIndex> = stages
                .iter()
                .map(|&stage| {
                    let job = Job {
                        page,
                        index,
                        stage,
                        blocks: blocks.clone(),
                        running: false,
                    };
                    (stage, graph.add_node(job))
                })
                .collect();
            for (&stage, &job) in &jobs {
                if stage != Stage::Translate {
                    vision_jobs.push(job);
                }
            }
            if let Some(&detect) = jobs.get(&Stage::Detect) {
                for (_, &job) in jobs.range(Stage::Recognize..) {
                    graph.add_edge(detect, job, ());
                }
            }
            if let Some(&translate) = jobs.get(&Stage::Translate) {
                first_translate.get_or_insert(translate);
                if let Some(&recognize) = jobs.get(&Stage::Recognize) {
                    graph.add_edge(recognize, translate, ());
                }
                if let Some(before) = translated.replace(translate) {
                    graph.add_edge(before, translate, ());
                }
            }
        }
        if crate::config::low_vram_enabled()
            && let Some(first_translate) = first_translate
        {
            // Low-VRAM phase barrier: complete Detect, Recognize, and Inpaint
            // across all pages so vision models can unload before Translate loads.
            for vision in vision_jobs {
                if !graph.contains_edge(vision, first_translate) {
                    graph.add_edge(vision, first_translate, ());
                }
            }
        }`;

  const oldBlockLines = 30;
  const newBlockLines = newGraphBody.split('\n').length;
  const delta1 = newBlockLines - oldBlockLines;

  const extraTest =
    options.mode === 'per-stage'
      ? `    #[test]
    fn low_vram_runs_each_stage_before_the_next_and_translate_last() -> anyhow::Result<()> {
        let (_dir, session, ..) = project()?;
        let project = session.project();
        let stages = stages(&[
            Stage::Detect,
            Stage::Recognize,
            Stage::Inpaint,
            Stage::Translate,
        ]);
        let plan = Plan::new(&project, &Target::Project, &stages)?;
        let mut run = Run::new(
            RunId(0),
            Arc::new(Mutex::new(session)),
            project.id(),
            PipelineConfig::default(),
            plan,
            &stages,
        );
        assert_eq!(ready(&run), [(0, Stage::Detect), (1, Stage::Detect)]);
        finish(&mut run, 0, Stage::Detect);
        assert_eq!(ready(&run), [(1, Stage::Detect)]);
        finish(&mut run, 1, Stage::Detect);
        assert_eq!(ready(&run), [(0, Stage::Recognize), (1, Stage::Recognize)]);
        finish(&mut run, 0, Stage::Recognize);
        finish(&mut run, 1, Stage::Recognize);
        assert_eq!(ready(&run), [(0, Stage::Inpaint), (1, Stage::Inpaint)]);
        finish(&mut run, 0, Stage::Inpaint);
        assert_eq!(ready(&run), [(1, Stage::Inpaint)]);
        finish(&mut run, 1, Stage::Inpaint);
        assert_eq!(ready(&run), [(0, Stage::Translate)]);
        finish(&mut run, 0, Stage::Translate);
        assert_eq!(ready(&run), [(1, Stage::Translate)]);
        Ok(())
    }`
      : `    #[test]
    fn low_vram_finishes_inpaint_across_all_pages_before_translate() -> anyhow::Result<()> {
        let (_dir, session, ..) = project()?;
        let project = session.project();
        let stages = stages(&[
            Stage::Detect,
            Stage::Recognize,
            Stage::Inpaint,
            Stage::Translate,
        ]);
        let plan = Plan::new(&project, &Target::Project, &stages)?;
        let mut run = Run::new(
            RunId(0),
            Arc::new(Mutex::new(session)),
            project.id(),
            PipelineConfig::default(),
            plan,
            &stages,
        );
        finish(&mut run, 0, Stage::Detect);
        finish(&mut run, 0, Stage::Recognize);
        finish(&mut run, 0, Stage::Inpaint);
        finish(&mut run, 1, Stage::Detect);
        finish(&mut run, 1, Stage::Recognize);
        assert_eq!(ready(&run), [(1, Stage::Inpaint)]);
        finish(&mut run, 1, Stage::Inpaint);
        assert_eq!(ready(&run), [(0, Stage::Translate)]);
        finish(&mut run, 0, Stage::Translate);
        assert_eq!(ready(&run), [(1, Stage::Translate)]);
        Ok(())
    }`;

  const oldTestBlock =
    options.mode === 'per-stage'
      ? `         assert_eq!(ready(&run), [(0, Stage::Detect), (1, Stage::Detect)]);
         finish(&mut run, 1, Stage::Detect);
-        finish(&mut run, 1, Stage::Recognize);
         assert_eq!(ready(&run), [(0, Stage::Detect)]);
         finish(&mut run, 0, Stage::Detect);
+        assert_eq!(ready(&run), [(0, Stage::Recognize), (1, Stage::Recognize)]);
+        finish(&mut run, 1, Stage::Recognize);
         finish(&mut run, 0, Stage::Recognize);
         assert_eq!(ready(&run), [(0, Stage::Translate)]);
         finish(&mut run, 0, Stage::Translate);
         assert_eq!(ready(&run), [(1, Stage::Translate)]);
         Ok(())
     }`
      : `         finish(&mut run, 0, Stage::Translate);
         assert_eq!(ready(&run), [(1, Stage::Translate)]);
         Ok(())
     }`;

  const graphLinesPlus = newGraphBody
    .split('\n')
    .map((line) => `+${line}`)
    .join('\n');
  const testLinesPlus = extraTest
    .split('\n')
    .map((line) => (line.length ? `+${line}` : '+'))
    .join('\n');

  const testOldLen = options.mode === 'per-stage' ? 12 : 5;
  const testNewLen =
    (options.mode === 'per-stage' ? 13 : 5) + 1 + extraTest.split('\n').length;

  const hunk2OldStart = options.mode === 'per-stage' ? 300 : 307;
  const hunk2NewStart = hunk2OldStart + delta1;

  const diff = `diff --git a/crates/koharu-pipeline/src/scheduler/run.rs b/crates/koharu-pipeline/src/scheduler/run.rs
--- a/crates/koharu-pipeline/src/scheduler/run.rs
+++ b/crates/koharu-pipeline/src/scheduler/run.rs
@@ -147,36 +147,${36 + delta1} @@ impl Run {
         plan: Plan,
         stages: &BTreeSet<Stage>,
     ) -> Self {
-        let mut graph = StableDiGraph::new();
-        let mut translated = None;
-        for (index, (page, blocks)) in plan.pages.into_iter().enumerate() {
-            let jobs: BTreeMap<Stage, NodeIndex> = stages
-                .iter()
-                .map(|&stage| {
-                    let job = Job {
-                        page,
-                        index,
-                        stage,
-                        blocks: blocks.clone(),
-                        running: false,
-                    };
-                    (stage, graph.add_node(job))
-                })
-                .collect();
-            if let Some(&detect) = jobs.get(&Stage::Detect) {
-                for (_, &job) in jobs.range(Stage::Recognize..) {
-                    graph.add_edge(detect, job, ());
-                }
-            }
-            if let Some(&translate) = jobs.get(&Stage::Translate) {
-                if let Some(&recognize) = jobs.get(&Stage::Recognize) {
-                    graph.add_edge(recognize, translate, ());
-                }
-                if let Some(before) = translated.replace(translate) {
-                    graph.add_edge(before, translate, ());
-                }
-            }
-        }
${graphLinesPlus}
         Self {
             id,
             mode: plan.mode,
@@ -${hunk2OldStart},${testOldLen} +${hunk2NewStart},${testNewLen} @@ mod tests {
${oldTestBlock}
+
${testLinesPlus}
 }`;

  return {
    path: 'crates/koharu-pipeline/src/scheduler/run.rs',
    label: 'scheduler/run.rs',
    summary:
      options.mode === 'per-stage'
        ? 'Adds DAG phase barriers across all pages (Detect -> Recognize -> Inpaint -> sequential Translate) with unit test coverage.'
        : 'Adds a DAG barrier from all Detect, Recognize, and Inpaint jobs across every page to Translate, keeping Translate strictly sequential after vision/inpaint complete.',
    diff,
  };
}

function buildSchedulerPatch(options: PatchOptions): FilePatch {
  const restBlock = `     fn rest(&mut self) {
         self.idle = Some(Instant::now() + KEEP);
         if self.runs.is_empty() {
-            self.gpu.empty_cache();
+            if crate::config::low_vram_enabled() && self.running.is_empty() {
+                self.gpu
+                    .run(Turn::Upkeep, |models| models.retain(&HashSet::new()));
+            } else {
+                self.gpu.empty_cache();
+            }
         }
     }`;

  const restDelta = options.unloadAfterRun ? 5 : 0;

  const admitBody =
    options.mode === 'per-stage'
      ? `    fn admit(&mut self) {
        loop {
            let ready = self.ready();
            let low_vram = crate::config::low_vram_enabled();
            // A stage with no model of Koharu's to load, a hosted
            // translation, doesn't wait for the GPU, so it isn't counted
            // among the pages in flight.
            let hosted = ready
                .iter()
                .filter(|candidate| {
                    stages::key(candidate.stage, &self.runs[candidate.run].config).is_none()
                })
                .min_by_key(|candidate| candidate.priority);
            if let Some(&hosted) = hosted {
                if low_vram
                    && self
                        .running
                        .values()
                        .any(|task| task.stage != hosted.stage)
                {
                    return;
                }
                if low_vram {
                    let stage = hosted.stage;
                    self.gpu
                        .run(Turn::Upkeep, move |models| models.unload_other_stages(stage));
                }
                self.start(vec![hosted], None);
                continue;
            }
            let Some(&first) = ready.iter().min_by_key(|candidate| candidate.priority) else {
                return;
            };
            if low_vram
                && self
                    .running
                    .values()
                    .any(|task| task.stage != first.stage)
            {
                return;
            }
            let Ok(permit) = Arc::clone(&self.ahead).try_acquire_owned() else {
                return;
            };
            if low_vram {
                let stage = first.stage;
                self.gpu
                    .run(Turn::Upkeep, move |models| models.unload_other_stages(stage));
            }
            let mut chosen = vec![first];
            if first.stage == Stage::Recognize {
                let model = stages::key(first.stage, &self.runs[first.run].config);
                let mut others: Vec<Candidate> = ready
                    .iter()
                    .filter(|other| {
                        other.stage == Stage::Recognize
                            && other.priority != first.priority
                            && stages::key(other.stage, &self.runs[other.run].config) == model
                    })
                    .copied()
                    .collect();
                others.sort_by_key(|other| other.priority);
                chosen.extend(others.into_iter().take(RECOGNIZE_PAGES - 1));
            }
            self.start(chosen, Some(permit));
        }
    }`
      : `    fn admit(&mut self) {
        loop {
            let ready = self.ready();
            let low_vram = crate::config::low_vram_enabled();
            // A stage with no model of Koharu's to load, a hosted
            // translation, doesn't wait for the GPU, so it isn't counted
            // among the pages in flight.
            let hosted = ready
                .iter()
                .filter(|candidate| {
                    stages::key(candidate.stage, &self.runs[candidate.run].config).is_none()
                })
                .min_by_key(|candidate| candidate.priority);
            if let Some(&hosted) = hosted {
                if low_vram
                    && self
                        .running
                        .values()
                        .any(|task| task.stage != Stage::Translate)
                {
                    return;
                }
                if low_vram {
                    self.gpu.run(Turn::Upkeep, |models| models.unload_vision());
                }
                self.start(vec![hosted], None);
                continue;
            }
            let Some(&first) = ready.iter().min_by_key(|candidate| candidate.priority) else {
                return;
            };
            if low_vram {
                let waiting_for_other_phase = match first.stage {
                    Stage::Translate => self
                        .running
                        .values()
                        .any(|task| task.stage != Stage::Translate),
                    Stage::Detect | Stage::Recognize | Stage::Inpaint => self
                        .running
                        .values()
                        .any(|task| task.stage == Stage::Translate),
                };
                if waiting_for_other_phase {
                    return;
                }
            }
            let Ok(permit) = Arc::clone(&self.ahead).try_acquire_owned() else {
                return;
            };
            if low_vram {
                match first.stage {
                    Stage::Translate => {
                        self.gpu.run(Turn::Upkeep, |models| models.unload_vision());
                    }
                    Stage::Detect | Stage::Recognize | Stage::Inpaint => {
                        self.gpu
                            .run(Turn::Upkeep, |models| models.unload_stage(Stage::Translate));
                    }
                }
            }
            let mut chosen = vec![first];
            if first.stage == Stage::Recognize {
                let model = stages::key(first.stage, &self.runs[first.run].config);
                let mut others: Vec<Candidate> = ready
                    .iter()
                    .filter(|other| {
                        other.stage == Stage::Recognize
                            && other.priority != first.priority
                            && stages::key(other.stage, &self.runs[other.run].config) == model
                    })
                    .copied()
                    .collect();
                others.sort_by_key(|other| other.priority);
                chosen.extend(others.into_iter().take(RECOGNIZE_PAGES - 1));
            }
            self.start(chosen, Some(permit));
        }
    }`;

  const oldAdmitBlock = `-    fn admit(&mut self) {
-        loop {
-            let ready = self.ready();
-            // A stage with no model of Koharu's to load, a hosted
-            // translation, doesn't wait for the GPU, so it isn't counted
-            // among the pages in flight.
-            let hosted = ready
-                .iter()
-                .filter(|candidate| {
-                    stages::key(candidate.stage, &self.runs[candidate.run].config).is_none()
-                })
-                .min_by_key(|candidate| candidate.priority);
-            if let Some(&hosted) = hosted {
-                self.start(vec![hosted], None);
-                continue;
-            }
-            let Some(&first) = ready.iter().min_by_key(|candidate| candidate.priority) else {
-                return;
-            };
-            let Ok(permit) = Arc::clone(&self.ahead).try_acquire_owned() else {
-                return;
-            };
-            let mut chosen = vec![first];
-            if first.stage == Stage::Recognize {
-                let model = stages::key(first.stage, &self.runs[first.run].config);
-                let mut others: Vec<Candidate> = ready
-                    .iter()
-                    .filter(|other| {
-                        other.stage == Stage::Recognize
-                            && other.priority != first.priority
-                            && stages::key(other.stage, &self.runs[other.run].config) == model
-                    })
-                    .copied()
-                    .collect();
-                others.sort_by_key(|other| other.priority);
-                chosen.extend(others.into_iter().take(RECOGNIZE_PAGES - 1));
-            }
-            self.start(chosen, Some(permit));
-        }
-    }`;

  const newAdmitLines = admitBody
    .split('\n')
    .map((line) => `+${line}`)
    .join('\n');
  const admitOldLen = 40;
  const admitNewLen = admitBody.split('\n').length;

  const hunks: string[] = [];
  if (options.unloadAfterRun) {
    hunks.push(`@@ -255,6 +255,11 @@ impl Scheduler {
${restBlock}`);
  }

  hunks.push(`@@ -301,${admitOldLen + 4} +${301 + restDelta},${admitNewLen + 4} @@ impl Scheduler {
     }
 
${oldAdmitBlock}
${newAdmitLines}
 
     fn start(&mut self, chosen: Vec<Candidate>, permit: Option<OwnedSemaphorePermit>) {`);

  const diff = `diff --git a/crates/koharu-pipeline/src/scheduler/mod.rs b/crates/koharu-pipeline/src/scheduler/mod.rs
--- a/crates/koharu-pipeline/src/scheduler/mod.rs
+++ b/crates/koharu-pipeline/src/scheduler/mod.rs
${hunks.join('\n')}`;

  return {
    path: 'crates/koharu-pipeline/src/scheduler/mod.rs',
    label: 'scheduler/mod.rs',
    summary:
      options.mode === 'per-stage'
        ? 'Gates admission so each stage finishes across in-flight tasks and unloads prior models via Turn::Upkeep before starting the next stage.'
        : 'Gates phase transitions between Vision (Detect/Recognize/Inpaint) and Translate, unloading vision models via Turn::Upkeep before Translate begins.',
    diff,
  };
}

function buildCanvasCommandBarPatch(options: PatchOptions): FilePatch {
  const twoPhaseBadge =
    options.mode === 'two-phase'
      ? `      <span className='shrink-0 select-none text-[10px] font-medium text-muted-foreground'>
        Two-Phase Patch
      </span>\n`
      : '';

  const addedHeaderBlock = `import { Gpu as GpuIcon } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { InferenceControl } from '@/components/editor/InferenceControl'
import { describeMemory } from '@/lib/hardware'
import { hardwareKey, refresh, send, useHardware, usePage } from '@/lib/queries'
import { pipelineStages, useKoharuStore, type PipelineScope } from '@/lib/store'
import { commands, type Stage, type Target } from '@koharu/ipc/protocol'

export function CanvasCommandBar() {
  const { t } = useTranslation()
  const page = usePage().data
  const gpus = useHardware().data
  const selectedPages = useKoharuStore((state) => state.selectedPages)
  const jobs = useKoharuStore((state) => state.jobs)
  const setSettingsOpen = useKoharuStore((state) => state.setSettingsOpen)
  const running = Object.values(jobs).find((job) => job.state === 'running')
  const isRunning = Boolean(running)
  const runningGpu = gpus?.find((gpu) => gpu.status.kind === 'running')
  const usedPercent =
    runningGpu && runningGpu.status.kind === 'running' && runningGpu.status.memory.total > 0
      ? Math.min(
          100,
          Math.max(0, (1 - runningGpu.status.memory.free / runningGpu.status.memory.total) * 100),
        )
      : 0

  useEffect(() => {
    void refresh(hardwareKey)
    const timer = window.setInterval(() => {
      void refresh(hardwareKey)
    }, 2000)
    return () => window.clearInterval(timer)
  }, [isRunning])

  const run = (selection: PipelineScope, stages: Stage[]) => {
    const target: Target = selection === 'project' ? 'project' : { pages: selectedPages }
    // A run takes its stages in the pipeline's order, whichever order they were picked in.
    const ordered = pipelineStages.filter((stage) => stages.includes(stage))
    send(commands.runPipeline, target, ordered)
  }

  return (
    <header className='flex h-10 shrink-0 items-center gap-2 border-b border-border/80 bg-[var(--surface-toolbar)] px-2.5'>
      {runningGpu && runningGpu.status.kind === 'running' && (
        <button
          type='button'
          onClick={() => setSettingsOpen(true, 'hardware')}
          title={runningGpu.device.description}
          className='flex shrink-0 items-center gap-2 rounded-md px-2 py-1 text-left transition-colors hover:bg-foreground/[0.06]'
        >
          <GpuIcon className='size-3.5 shrink-0 text-muted-foreground' aria-hidden='true' />
          <div className='grid w-36 gap-1'>
            <p className='truncate text-[10px] leading-none text-muted-foreground tabular-nums'>
              {describeMemory(runningGpu.status.memory, t)}
            </p>
            <div aria-hidden className='h-1 overflow-hidden rounded-full bg-muted'>
              <div
                className='h-full rounded-full bg-foreground/60 transition-[width] duration-300'
                style={{ width: \`\${usedPercent}%\` }}
              />
            </div>
          </div>
        </button>
      )}
      <div className='min-w-0 flex-1' />
${twoPhaseBadge}      <InferenceControl disabled={!page || isRunning} onRun={run} />
    </header>
  )
}`;

  const oldBody = `import { InferenceControl } from '@/components/editor/InferenceControl'
import { send, usePage } from '@/lib/queries'
import { pipelineStages, useKoharuStore, type PipelineScope } from '@/lib/store'
import { commands, type Stage, type Target } from '@koharu/ipc/protocol'

export function CanvasCommandBar() {
  const page = usePage().data
  const selectedPages = useKoharuStore((state) => state.selectedPages)
  const jobs = useKoharuStore((state) => state.jobs)
  const running = Object.values(jobs).find((job) => job.state === 'running')

  const run = (selection: PipelineScope, stages: Stage[]) => {
    const target: Target = selection === 'project' ? 'project' : { pages: selectedPages }
    // A run takes its stages in the pipeline's order, whichever order they were picked in.
    const ordered = pipelineStages.filter((stage) => stages.includes(stage))
    send(commands.runPipeline, target, ordered)
  }

  return (
    <header className='flex h-10 shrink-0 items-center gap-2 border-b border-border/80 bg-[var(--surface-toolbar)] px-2.5'>
      <div className='min-w-0 flex-1' />
      <InferenceControl disabled={!page || Boolean(running)} onRun={run} />
    </header>
  )
}`;

  const removedLines = oldBody
    .split('\n')
    .map((line) => `-${line}`)
    .join('\n');
  const addedLines = addedHeaderBlock
    .split('\n')
    .map((line) => `+${line}`)
    .join('\n');
  const oldCount = oldBody.split('\n').length + 2;
  const newCount = addedHeaderBlock.split('\n').length + 2;

  const diff = `diff --git a/packages/koharu/components/editor/CanvasCommandBar.tsx b/packages/koharu/components/editor/CanvasCommandBar.tsx
--- a/packages/koharu/components/editor/CanvasCommandBar.tsx
+++ b/packages/koharu/components/editor/CanvasCommandBar.tsx
@@ -1,${oldCount} +1,${newCount} @@
 'use client'
 
${removedLines}
${addedLines}`;

  return {
    path: 'packages/koharu/components/editor/CanvasCommandBar.tsx',
    label: 'CanvasCommandBar.tsx',
    summary:
      options.mode === 'two-phase'
        ? 'Adds a live GPU free-VRAM bar on the left side of the command bar and a "Two-Phase Patch" label beside the model selector.'
        : 'Adds a live GPU free-VRAM bar on the left side of the editor command bar.',
    diff,
  };
}

function buildStartupViewPatch(): FilePatch {
  const diff = `diff --git a/packages/koharu/components/app/StartupView.tsx b/packages/koharu/components/app/StartupView.tsx
--- a/packages/koharu/components/app/StartupView.tsx
+++ b/packages/koharu/components/app/StartupView.tsx
@@ -32,7 +32,7 @@ export function StartupView() {
           )}
         </div>
         <div className='grid h-full place-items-center text-[11px] text-muted-foreground select-none'>
-          Koharu
+          Koharu (Poverty Build)
         </div>
         {!macOS && <WindowControls />}
       </header>`;

  return {
    path: 'packages/koharu/components/app/StartupView.tsx',
    label: 'StartupView.tsx',
    summary: 'Shows "Koharu (Poverty Build)" in the top title bar on the startup screen.',
    diff,
  };
}

function buildTitleBarPatch(): FilePatch {
  const diff = `diff --git a/packages/koharu/components/app/TitleBar.tsx b/packages/koharu/components/app/TitleBar.tsx
--- a/packages/koharu/components/app/TitleBar.tsx
+++ b/packages/koharu/components/app/TitleBar.tsx
@@ -430,6 +430,6 @@ export function TitleBar() {
               )}
             </span>
           ) : (
-            <span>Koharu</span>
+            <span>Koharu (Poverty Build)</span>
           )}
         </div>`;

  return {
    path: 'packages/koharu/components/app/TitleBar.tsx',
    label: 'TitleBar.tsx',
    summary:
      'Shows "Koharu (Poverty Build)" in the top title bar when Koharu first opens on the start screen.',
    diff,
  };
}

export function generateFilePatches(options: PatchOptions): FilePatch[] {
  return [
    buildConfigPatch(options),
    buildGpuPatch(options),
    buildRunPatch(options),
    buildSchedulerPatch(options),
    buildStartupViewPatch(),
    buildTitleBarPatch(),
    buildCanvasCommandBarPatch(options),
  ];
}

export function generateUnifiedPatch(options: PatchOptions): string {
  return generateFilePatches(options)
    .map((patch) => patch.diff)
    .join('\n')
    .concat('\n');
}

export interface PatchingStepMeta {
  step: number;
  title: string;
  detail: string;
  skipped: boolean;
}

export function getPatchingSteps(options: PatchOptions): PatchingStepMeta[] {
  const useTempDir = options.buildAction === 'build' && !options.keepRepoFolder;
  const useCargoCache = useTempDir && options.useBuildCache;
  const buildDetail =
    options.buildAction === 'build'
      ? useTempDir
        ? useCargoCache
          ? 'Build .deb with 20 GB capped Cargo cache, install & clean /tmp'
          : 'Build .deb package, replace default Koharu, clean up temp files'
        : 'Install Bun dependencies & compile release executable'
      : options.buildAction === 'dev'
        ? 'Install Bun dependencies & launch Koharu dev mode'
        : 'Patch verified; ready for manual build';

  return [
    {
      step: 1,
      title: 'Ubuntu system libraries',
      detail: options.installAptDeps
        ? 'Verify GTK4, libclang, LLVM, unzip, git, file & curl via apt-get'
        : 'Skipped (disabled in options)',
      skipped: !options.installAptDeps,
    },
    {
      step: 2,
      title: 'Koharu source',
      detail: useTempDir
        ? 'Shallow-clone koharu-rs/koharu into temporary /tmp workspace'
        : `Locate or clone koharu-rs/koharu at ${options.repoDir.trim() || '~/koharu'}`,
      skipped: false,
    },
    {
      step: 3,
      title: 'Compatibility check',
      detail: 'Verify git apply and auto-clean stale pipeline edits',
      skipped: false,
    },
    {
      step: 4,
      title: 'Apply patch',
      detail:
        options.mode === 'per-stage'
          ? 'Patch config, gpu & scheduler for per-stage unloading'
          : 'Patch pipeline & top-middle toolbar note for two-phase mode',
      skipped: false,
    },
    {
      step: 5,
      title: 'Pipeline unit tests',
      detail: options.runTests
        ? 'Compile & verify scheduler tests (cargo test -p koharu-pipeline)'
        : 'Skipped (disabled in options)',
      skipped: !options.runTests,
    },
    {
      step: 6,
      title:
        options.buildAction === 'build'
          ? 'Release build'
          : options.buildAction === 'dev'
            ? 'Launch dev mode'
            : 'Wrap up',
      detail: buildDetail,
      skipped: false,
    },
  ];
}

export function generateUbuntuScript(options: PatchOptions): string {
  const patch = generateUnifiedPatch(options);
  const useTempDir = options.buildAction === 'build' && !options.keepRepoFolder;
  const useCargoCache = useTempDir && options.useBuildCache;
  const repoDir = options.repoDir.trim() || '~/koharu';
  const modeLabel =
    options.mode === 'per-stage'
      ? 'Ultra-Low VRAM (unload after each stage)'
      : 'Two-Phase Sequential (Detect+Recognize+Inpaint -> Unload -> Translate)';

  const aptStep = options.installAptDeps
    ? `step_start 1 "Checking Ubuntu system libraries"
if command -v apt-get >/dev/null 2>&1; then
  MISSING_PKGS=""
  for pkg in build-essential libgtk-4-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev clang libclang-dev llvm-dev unzip git curl file; do
    if ! dpkg-query -W -f='\${Status}' "$pkg" 2>/dev/null | grep -q "install ok installed"; then
      MISSING_PKGS="$MISSING_PKGS $pkg"
    fi
  done
  NEED_PKGCFG=0
  if ! command -v pkg-config >/dev/null 2>&1; then
    NEED_PKGCFG=1
  fi
  if [ -n "$MISSING_PKGS" ] || [ "$NEED_PKGCFG" -eq 1 ]; then
    sudo apt-get update
    if [ "$NEED_PKGCFG" -eq 1 ]; then
      if apt-cache show pkgconf >/dev/null 2>&1; then
        MISSING_PKGS="$MISSING_PKGS pkgconf"
      else
        MISSING_PKGS="$MISSING_PKGS pkg-config"
      fi
    fi
    echo "Installing missing Ubuntu packages:$MISSING_PKGS"
    sudo apt-get install -y $MISSING_PKGS
  else
    echo "All required Ubuntu build packages are already installed."
  fi
fi
step_done 1 "Ubuntu system libraries ready"`
    : `step_start 1 "Skipping Ubuntu apt package check (disabled in patcher options)"
step_done 1 "Ubuntu apt package check skipped"`;

  const testStep = options.runTests
    ? `step_start 5 "Running koharu-pipeline unit tests"
start_monitor "Compiling & running koharu-pipeline tests" 18 31 cargo-test
cargo test -p koharu-pipeline
stop_monitor
step_done 5 "koharu-pipeline unit tests passed"`
    : `step_start 5 "Skipping cargo test (disabled in patcher options)"
step_done 5 "Unit tests skipped"`;

  let buildStep = '';
  if (options.buildAction === 'build') {
    buildStep = useTempDir
      ? `step_start 6 "Building .deb package & replacing default Koharu"
export PATH="$HOME/.bun/bin:$PATH"
if ! command -v bun >/dev/null 2>&1; then
  status_update 33 "Installing Bun JavaScript runtime"
  curl -fsSL https://bun.sh/install | bash
  export PATH="$HOME/.bun/bin:$PATH"
fi
start_monitor "Installing frontend & Tauri dependencies (bun install)" 34 40 generic
bun install
stop_monitor
${useCargoCache ? 'rm -rf "$CACHE_TARGET_DIR/release/bundle"\n' : ''}start_monitor "Building Koharu web UI & .deb package" 40 94 tauri-build
cargo tauri build --bundles deb --no-sign --config '{"bundle":{"createUpdaterArtifacts":false}}'
stop_monitor
DEB_FILE=""
for deb_dir in "\${CARGO_TARGET_DIR:-$REPO_DIR/target}/release/bundle/deb" "$REPO_DIR/target/release/bundle/deb"; do
  if [ -d "$deb_dir" ]; then
    DEB_FILE=$(find "$deb_dir" -maxdepth 1 -name '*.deb' | head -n 1 || true)
    if [ -n "$DEB_FILE" ] && [ -f "$DEB_FILE" ]; then
      break
    fi
  fi
done
if [ -z "$DEB_FILE" ] || [ ! -f "$DEB_FILE" ]; then
  echo "Error: expected .deb bundle not found under release/bundle/deb"
  exit 1
fi
status_update 96 "Installing patched .deb into default system folders"
STAGED_DEB="/tmp/$(basename "$DEB_FILE")"
cp -f "$DEB_FILE" "$STAGED_DEB"
chmod 644 "$STAGED_DEB"
sudo apt-get install -y --reinstall "$STAGED_DEB"
rm -f "$STAGED_DEB"
rm -f "$HOME/.local/share/applications/Koharu.desktop" "$HOME/.local/share/applications/koharu.desktop"
if command -v update-desktop-database >/dev/null 2>&1; then
  sudo update-desktop-database /usr/share/applications 2>/dev/null || true
  update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
fi
${useCargoCache ? 'status_update 99 "Trimming Cargo build cache (20 GB cap)"\ntrim_cargo_cache post\n' : ''}cd "$HOME"
step_done 6 "Default system Koharu replaced"`
      : `step_start 6 "Installing frontend dependencies & building release binary"
export PATH="$HOME/.bun/bin:$PATH"
if ! command -v bun >/dev/null 2>&1; then
  status_update 33 "Installing Bun JavaScript runtime"
  curl -fsSL https://bun.sh/install | bash
  export PATH="$HOME/.bun/bin:$PATH"
fi
start_monitor "Installing frontend & Tauri dependencies (bun install)" 34 40 generic
bun install
stop_monitor
start_monitor "Building Koharu web UI & release binary" 40 96 tauri-build
bun run build
stop_monitor
echo "Release binary ready at: $REPO_DIR/target/release/koharu"
step_done 6 "Koharu release binary built"`;
  } else if (options.buildAction === 'dev') {
    buildStep = `step_start 6 "Installing dependencies & launching Koharu dev mode"
export PATH="$HOME/.bun/bin:$PATH"
if ! command -v bun >/dev/null 2>&1; then
  status_update 33 "Installing Bun JavaScript runtime"
  curl -fsSL https://bun.sh/install | bash
  export PATH="$HOME/.bun/bin:$PATH"
fi
start_monitor "Installing frontend & Tauri dependencies (bun install)" 34 90 generic
bun install
stop_monitor
step_done 6 "Dependencies ready; launching Koharu dev mode"
bun dev`;
  } else {
    buildStep = `step_start 6 "Finalizing patch verification"
echo "Patch applied and verified. Build whenever ready with:"
echo "  cd \\"$REPO_DIR\\" && bun install && bun run build"
step_done 6 "Patch verified"`;
  }

  return `#!/usr/bin/env bash
set -Eeuo pipefail

# Koharu Low-VRAM Sequential Pipeline Patcher for Ubuntu
# Mode: ${modeLabel}
# Target upstream commit: ${UPSTREAM_COMMIT}

${
  useTempDir
    ? `TEMP_BUILD_DIR="/tmp/koharu-patcher-build-\${USER:-\$(id -u)}"
rm -rf "$TEMP_BUILD_DIR"
REPO_DIR="$TEMP_BUILD_DIR"
LOG_FILE="/tmp/koharu-patcher.log"`
    : `RAW_DIR="${repoDir}"
REPO_DIR="\${RAW_DIR/#\\~/$HOME}"
TEMP_BUILD_DIR=""
LOG_FILE="$HOME/koharu-patcher.log"`
}
${
  useCargoCache
    ? `CACHE_DIR="$HOME/.cache/koharu-patcher"
CACHE_TARGET_DIR="$CACHE_DIR/target"
CACHE_MAX_MB=20480`
    : `CACHE_DIR=""
CACHE_TARGET_DIR=""
CACHE_MAX_MB=0`
}
REPO_URL="${UPSTREAM_REPO_URL}"
ERR_LOG="$HOME/koharu-patcher-error.log"
PATCH_FILE=""

TOTAL_STEPS=6
CURRENT_STEP=0
CURRENT_LABEL="Initializing"
START_EPOCH=$(date +%s)
STEP_EPOCH=$START_EPOCH
MONITOR_PID=""
TTY_OUT=""

if [ -t 1 ] && [ -w /dev/tty ] 2>/dev/null; then
  TTY_OUT="/dev/tty"
fi

: > "$LOG_FILE"
exec > >(tee -a "$LOG_FILE") 2>&1

format_duration() {
  local secs="$1"
  if [ "$secs" -lt 0 ]; then secs=0; fi
  printf '%02dm %02ds' $((secs / 60)) $((secs % 60))
}

render_bar() {
  local pct="$1"
  local width=24
  local filled=$(( (pct * width + 50) / 100 ))
  if [ "$filled" -gt "$width" ]; then filled="$width"; fi
  if [ "$filled" -lt 0 ]; then filled=0; fi
  local empty=$((width - filled))
  local bar_fill=""
  local bar_empty=""
  if [ "$filled" -gt 0 ]; then
    bar_fill=$(printf '%*s' "$filled" '' | tr ' ' '#')
  fi
  if [ "$empty" -gt 0 ]; then
    bar_empty=$(printf '%*s' "$empty" '' | tr ' ' '-')
  fi
  printf '[%s%s]' "$bar_fill" "$bar_empty"
}

step_start_pct() {
  case "$1" in
    1) echo 0 ;;
    2) echo 6 ;;
    3) echo 12 ;;
    4) echo 15 ;;
    5) echo 18 ;;
    6) echo 32 ;;
    *) echo 0 ;;
  esac
}

step_done_pct() {
  case "$1" in
    1) echo 6 ;;
    2) echo 12 ;;
    3) echo 15 ;;
    4) echo 18 ;;
    5) echo 32 ;;
    6) echo 100 ;;
    *) echo 100 ;;
  esac
}

status_update() {
  local pct="$1"
  local label="$2"
  local now
  now=$(date +%s)
  local step_elapsed=$((now - STEP_EPOCH))
  local total_elapsed=$((now - START_EPOCH))
  local bar
  bar=$(render_bar "$pct")
  printf '[STATUS %d/%d | %3d%%] %s %s (step %s | total %s)\\n' \\
    "$CURRENT_STEP" "$TOTAL_STEPS" "$pct" "$bar" "$label" \\
    "$(format_duration "$step_elapsed")" "$(format_duration "$total_elapsed")"
  if [ -n "$TTY_OUT" ]; then
    printf '\\033]0;[%d/%d %d%%] %s\\007' "$CURRENT_STEP" "$TOTAL_STEPS" "$pct" "$label" > "$TTY_OUT" 2>/dev/null || true
  fi
}

stop_monitor() {
  if [ -n "\${MONITOR_PID:-}" ]; then
    kill "$MONITOR_PID" 2>/dev/null || true
    wait "$MONITOR_PID" 2>/dev/null || true
    MONITOR_PID=""
  fi
}

start_monitor() {
  local base_label="$1"
  local min_pct="\${2:-$(step_start_pct "$CURRENT_STEP")}"
  local max_pct="\${3:-$(step_done_pct "$CURRENT_STEP")}"
  local mode="\${4:-generic}"
  stop_monitor
  local step_start_epoch
  step_start_epoch=$(date +%s)
  local log_start_line
  log_start_line=$(wc -l < "$LOG_FILE" 2>/dev/null || echo 0)
  (
    trap - ERR EXIT INT TERM
    local tick=0
    local spin='|/-\\'
    local last_phase=""
    while true; do
      local now
      now=$(date +%s)
      local step_elapsed=$((now - step_start_epoch))
      local total_elapsed=$((now - START_EPOCH))
      local pct="$min_pct"
      local live_label="$base_label"
      local phase_key="$mode"

      if [ "$mode" = "cargo-test" ]; then
        local recent
        recent=$(tail -n +"$((log_start_line + 1))" "$LOG_FILE" 2>/dev/null || true)
        if printf '%s\\n' "$recent" | grep -q 'Running unittests\\|test result:'; then
          pct=$((max_pct - 1))
          live_label="Executing koharu-pipeline unit tests"
          phase_key="test-exec"
        else
          local compiled
          compiled=$(printf '%s\\n' "$recent" | grep -c '^[[:space:]]*Compiling ' || true)
          if [ "\${compiled:-0}" -gt 0 ]; then
            local latest
            latest=$(printf '%s\\n' "$recent" | grep '^[[:space:]]*Compiling ' | tail -n 1 | awk '{print $2}' || true)
            local span=$((max_pct - min_pct - 2))
            if [ "$span" -lt 1 ]; then span=1; fi
            local bump=$((compiled * span / 140))
            if [ "$bump" -gt "$span" ]; then bump="$span"; fi
            pct=$((min_pct + 1 + bump))
            live_label="Compiling test crates (\${compiled} compiled\${latest:+ · latest: $latest})"
            phase_key="test-compile"
          else
            pct=$((min_pct + 1))
            live_label="Resolving Rust dependencies for unit tests"
            phase_key="test-resolve"
          fi
        fi
      elif [ "$mode" = "tauri-build" ]; then
        local recent
        recent=$(tail -n +"$((log_start_line + 1))" "$LOG_FILE" 2>/dev/null || true)
        if printf '%s\\n' "$recent" | grep -q 'Finished [0-9]* bundle'; then
          pct="$max_pct"
          live_label="Finished packing Koharu .deb installer"
          phase_key="deb-done"
        elif printf '%s\\n' "$recent" | grep -q 'Creating .deb archive\\|Bundling Koharu_'; then
          pct=92
          live_label="Packing Koharu .deb installer archive"
          phase_key="deb-pack"
        elif printf '%s\\n' "$recent" | grep -q 'Finished \`release\` profile\\|Built application at:'; then
          pct=88
          live_label="Rust binary compiled; preparing .deb bundle"
          phase_key="rust-done"
        else
          local compiled
          compiled=$(printf '%s\\n' "$recent" | grep -c '^[[:space:]]*Compiling ' || true)
          if [ "\${compiled:-0}" -gt 0 ]; then
            local latest
            latest=$(printf '%s\\n' "$recent" | grep '^[[:space:]]*Compiling ' | tail -n 1 | awk '{print $2}' || true)
            local bump=$((compiled * 35 / 420))
            if [ "$bump" -gt 35 ]; then bump=35; fi
            pct=$((50 + bump))
            live_label="Compiling Rust crates (\${compiled} compiled\${latest:+ · latest: $latest})"
            phase_key="rust-compile"
          elif printf '%s\\n' "$recent" | grep -qi 'Creating an optimized production build\\|Generating static pages\\|next build\\|@koharu/app'; then
            pct=45
            live_label="Building Koharu web frontend"
            phase_key="web-build"
          else
            pct=42
            live_label="Preparing frontend & Rust build"
            phase_key="build-prep"
          fi
        fi
      else
        local span=$((max_pct - min_pct))
        if [ "$span" -gt 1 ]; then
          local bump=$((step_elapsed * span / 45))
          if [ "$bump" -ge "$span" ]; then bump=$((span - 1)); fi
          pct=$((min_pct + bump))
        fi
      fi

      local bar
      bar=$(render_bar "$pct")
      local ch="\${spin:$((tick % 4)):1}"
      if [ -n "$TTY_OUT" ]; then
        printf '\\033]0;[%s %d/%d %d%% | %s] %s\\007' \\
          "$ch" "$CURRENT_STEP" "$TOTAL_STEPS" "$pct" "$(format_duration "$total_elapsed")" "$live_label" \\
          > "$TTY_OUT" 2>/dev/null || true
      fi
      if [ "$phase_key" != "$last_phase" ] || { [ "$tick" -gt 0 ] && [ $((tick % 10)) -eq 0 ]; }; then
        printf '[STATUS %d/%d | %3d%%] %s %s (step %s | total %s)\\n' \\
          "$CURRENT_STEP" "$TOTAL_STEPS" "$pct" "$bar" "$live_label" \\
          "$(format_duration "$step_elapsed")" "$(format_duration "$total_elapsed")"
        last_phase="$phase_key"
      fi
      tick=$((tick + 1))
      sleep 1
    done
  ) &
  MONITOR_PID=$!
}

step_start() {
  local step="$1"
  local label="$2"
  stop_monitor
  CURRENT_STEP="$step"
  CURRENT_LABEL="$label"
  STEP_EPOCH=$(date +%s)
  local pct
  pct=$(step_start_pct "$step")
  local total_elapsed=$((STEP_EPOCH - START_EPOCH))
  local bar
  bar=$(render_bar "$pct")
  echo ""
  echo "========================================================================"
  printf '[STEP %d/%d | %3d%%] %s %s\\n' "$step" "$TOTAL_STEPS" "$pct" "$bar" "$label"
  printf 'Elapsed: %s\\n' "$(format_duration "$total_elapsed")"
  echo "========================================================================"
  if [ -n "$TTY_OUT" ]; then
    printf '\\033]0;[%d/%d %d%%] Koharu Patcher: %s\\007' "$step" "$TOTAL_STEPS" "$pct" "$label" > "$TTY_OUT" 2>/dev/null || true
  fi
}

step_done() {
  local step="$1"
  local label="$2"
  stop_monitor
  local now
  now=$(date +%s)
  local step_elapsed=$((now - STEP_EPOCH))
  local total_elapsed=$((now - START_EPOCH))
  local pct
  pct=$(step_done_pct "$step")
  local bar
  bar=$(render_bar "$pct")
  printf '[DONE %d/%d | %3d%%] %s %s (step %s | total %s)\\n' \\
    "$step" "$TOTAL_STEPS" "$pct" "$bar" "$label" \\
    "$(format_duration "$step_elapsed")" "$(format_duration "$total_elapsed")"
  if [ -n "$TTY_OUT" ]; then
    printf '\\033]0;[%d/%d %d%%] Koharu Patcher: %s\\007' "$step" "$TOTAL_STEPS" "$pct" "$label" > "$TTY_OUT" 2>/dev/null || true
  fi
}

trim_cargo_cache() {
  local phase="\${1:-post}"
  if [ -z "\${CACHE_TARGET_DIR:-}" ] || [ ! -d "$CACHE_TARGET_DIR" ]; then
    return 0
  fi
  rm -rf "$CACHE_TARGET_DIR/release/bundle" "$CACHE_TARGET_DIR/debug" "$CACHE_TARGET_DIR/release/koharu" "$CACHE_TARGET_DIR/release/incremental"
  local size_mb
  size_mb=$(du -sm "$CACHE_DIR" 2>/dev/null | awk '{print $1}' || echo "0")
  if [ "\${size_mb:-0}" -ge "$CACHE_MAX_MB" ]; then
    echo "Cargo build cache reached \${size_mb} MB (20 GB cap). Clearing cache to stay under limit..."
    rm -rf "$CACHE_TARGET_DIR"
    if [ "$phase" = "pre" ]; then
      mkdir -p "$CACHE_TARGET_DIR"
    fi
    echo "Cargo build cache cleared."
  elif [ "$phase" = "post" ]; then
    echo "Cargo build cache trimmed to \${size_mb} MB / \${CACHE_MAX_MB} MB (20 GB cap) in $CACHE_DIR"
  fi
}

cleanup() {
  stop_monitor
  if [ -n "\${PATCH_FILE:-}" ] && [ -f "$PATCH_FILE" ]; then
    rm -f "$PATCH_FILE"
  fi
  if [ -n "\${TEMP_BUILD_DIR:-}" ] && [ -d "$TEMP_BUILD_DIR" ]; then
    cd "$HOME" 2>/dev/null || cd /
    rm -rf "$TEMP_BUILD_DIR"
  fi
}

on_error() {
  local exit_code="$1"
  local line_no="$2"
  local failed_cmd="$3"
  set +e
  stop_monitor
  local now
  now=$(date +%s)
  local total_elapsed=$((now - START_EPOCH))
  if [ -n "$TTY_OUT" ]; then
    printf '\\033]0;[FAILED at %d/%d] Koharu Patcher\\007' "$CURRENT_STEP" "$TOTAL_STEPS" > "$TTY_OUT" 2>/dev/null || true
  fi
  echo ""
  echo "================ KOHARU PATCHER ERROR ================"
  echo "Timestamp: $(date -Is)"
  echo "Failed at step: $CURRENT_STEP/$TOTAL_STEPS ($CURRENT_LABEL)"
  echo "Elapsed before failure: $(format_duration "$total_elapsed")"
  echo "Exit code: $exit_code"
  echo "Line: $line_no"
  echo "Command: $failed_cmd"
  echo "Directory: $(pwd)"
  if [ -f /etc/os-release ]; then
    grep -E '^(PRETTY_NAME|VERSION_ID)=' /etc/os-release || true
  fi
  echo "git: $(git --version 2>/dev/null || echo 'missing')"
  echo "rustc: $(rustc --version 2>/dev/null || echo 'missing')"
  echo "cargo: $(cargo --version 2>/dev/null || echo 'missing')"
  echo "bun: $(bun --version 2>/dev/null || echo 'missing')"
  echo "clang: $(clang --version 2>/dev/null | head -n 1 || echo 'missing')"
  echo "BINDGEN_EXTRA_CLANG_ARGS: \${BINDGEN_EXTRA_CLANG_ARGS:-unset}"
  echo "LIBCLANG_PATH: \${LIBCLANG_PATH:-unset}"
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo "HEAD: $(git rev-parse HEAD 2>/dev/null || echo 'unknown')"
    echo "git status:"
    git status --short || true
  fi
  echo "======================================================"
  sleep 0.2
  cp -f "$LOG_FILE" "$ERR_LOG" 2>/dev/null || true
  echo "Saved error log to: $ERR_LOG"
  echo "Upload ~/koharu-patcher-error.log in the Koharu Patcher app to inspect and fix."
  exit "$exit_code"
}

trap cleanup EXIT
trap 'on_error $? $LINENO "$BASH_COMMAND"' ERR

echo "=== Koharu Low-VRAM Patcher (Ubuntu) ==="
echo "Started: $(date -Is)"
echo "Target directory: $REPO_DIR"
echo "Mode: ${modeLabel}"
echo "Log file: $LOG_FILE"
if [ -f /etc/os-release ]; then
  grep -E '^PRETTY_NAME=' /etc/os-release || true
fi

${aptStep}

if ! command -v git >/dev/null 2>&1; then
  echo "Error: 'git' is not installed. Run: sudo apt update && sudo apt install -y git"
  exit 1
fi

export PATH="$HOME/.cargo/bin:$PATH"
if ! command -v cargo >/dev/null 2>&1; then
  echo "Rust (cargo) not found. Installing via rustup..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  export PATH="$HOME/.cargo/bin:$PATH"
elif command -v rustup >/dev/null 2>&1; then
  RUST_MINOR=$(rustc --version | sed -E 's/rustc [0-9]+\\.([0-9]+).*/\\1/' || echo "0")
  if [ "\${RUST_MINOR:-0}" -lt 85 ]; then
    echo "Updating Rust toolchain via rustup (2024 edition requires >= 1.85)..."
    rustup update stable
    rustup default stable
  fi
fi

# Ensure bindgen (koharu-bindgen / koharu-torch-sys) locates stddef.h and matching libclang on Ubuntu 22.04 / 24.04 / 26.04
CLANG_RES_DIR=""
if command -v clang >/dev/null 2>&1; then
  CLANG_RES_DIR="$(clang -print-resource-dir 2>/dev/null || true)"
  if [ -n "$CLANG_RES_DIR" ] && [ -f "$CLANG_RES_DIR/include/stddef.h" ]; then
    export BINDGEN_EXTRA_CLANG_ARGS="-resource-dir=$CLANG_RES_DIR -isystem $CLANG_RES_DIR/include \${BINDGEN_EXTRA_CLANG_ARGS:-}"
    echo "Configured BINDGEN_EXTRA_CLANG_ARGS with Clang headers at $CLANG_RES_DIR/include"
  fi
fi
if [ -z "\${LIBCLANG_PATH:-}" ]; then
  CANDIDATE_LLVM_LIB=""
  if command -v llvm-config >/dev/null 2>&1; then
    CANDIDATE_LLVM_LIB="$(llvm-config --libdir 2>/dev/null || true)"
  elif [ -n "$CLANG_RES_DIR" ]; then
    CANDIDATE_LLVM_LIB="$(dirname "$(dirname "$CLANG_RES_DIR")")"
  fi
  if [ -n "$CANDIDATE_LLVM_LIB" ] && compgen -G "$CANDIDATE_LLVM_LIB/libclang.so*" >/dev/null 2>&1; then
    export LIBCLANG_PATH="$CANDIDATE_LLVM_LIB"
  elif [ -n "$CANDIDATE_LLVM_LIB" ] && compgen -G "$CANDIDATE_LLVM_LIB/libclang-[0-9]*.so*" >/dev/null 2>&1; then
    export LIBCLANG_PATH="$CANDIDATE_LLVM_LIB"
  else
    FOUND_LIBCLANG="$(find /usr/lib/llvm-* /usr/lib -maxdepth 4 \\( -name 'libclang.so*' -o -name 'libclang-[0-9]*.so*' \\) 2>/dev/null | sort -Vr | head -n 1 || true)"
    if [ -n "$FOUND_LIBCLANG" ]; then
      export LIBCLANG_PATH="$(dirname "$FOUND_LIBCLANG")"
    fi
  fi
  if [ -n "\${LIBCLANG_PATH:-}" ]; then
    echo "Configured LIBCLANG_PATH=$LIBCLANG_PATH"
  fi
fi

${
  useCargoCache
    ? `mkdir -p "$CACHE_TARGET_DIR"
trim_cargo_cache pre
export CARGO_TARGET_DIR="$CACHE_TARGET_DIR"
echo "Using persistent Cargo build cache at $CACHE_TARGET_DIR (20 GB cap)"
`
    : ''
}step_start 2 "Preparing koharu-rs/koharu repository"
if [ ! -d "$REPO_DIR/.git" ]; then
  echo "Cloning koharu-rs/koharu into $REPO_DIR..."
  mkdir -p "$(dirname "$REPO_DIR")"
  start_monitor "Cloning koharu-rs/koharu"
  git clone ${useTempDir ? '--depth 1 ' : ''}--progress "$REPO_URL" "$REPO_DIR"
  stop_monitor
else
  echo "Found existing repository at $REPO_DIR"
fi
step_done 2 "Repository ready at $REPO_DIR"

cd "$REPO_DIR"

PATCH_FILE="$(mktemp /tmp/koharu-low-vram.XXXXXX.patch)"

cat << 'KOHARU_LOW_VRAM_PATCH_EOF' > "$PATCH_FILE"
${patch.trimEnd()}
KOHARU_LOW_VRAM_PATCH_EOF

step_start 3 "Checking patch compatibility"
ALREADY_APPLIED=0
if git apply --reverse --check "$PATCH_FILE" >/dev/null 2>&1; then
  ALREADY_APPLIED=1
  echo "Low-VRAM sequential pipeline patch is already applied in $REPO_DIR."
else
  if ! git diff --quiet -- crates/koharu-pipeline packages/koharu/components/app/StartupView.tsx packages/koharu/components/app/TitleBar.tsx packages/koharu/components/editor/CanvasCommandBar.tsx; then
    echo "Resetting previous local edits in patched Koharu files before applying updated patch..."
    git checkout -- crates/koharu-pipeline packages/koharu/components/app/StartupView.tsx packages/koharu/components/app/TitleBar.tsx packages/koharu/components/editor/CanvasCommandBar.tsx
  fi
  echo "Compatibility check passed."
fi
step_done 3 "Compatibility check complete"

step_start 4 "Applying low-VRAM sequential pipeline patch"
if [ "$ALREADY_APPLIED" -eq 1 ]; then
  echo "Skipping patch write (already applied)."
elif git apply --check "$PATCH_FILE" >/dev/null 2>&1; then
  git apply --whitespace=nowarn "$PATCH_FILE"
  echo "Patch applied cleanly."
else
  echo "Direct apply did not match current HEAD; attempting 3-way merge..."
  git apply --3way --whitespace=nowarn "$PATCH_FILE"
  echo "Patch applied via 3-way merge."
fi
step_done 4 "Sequential low-VRAM patch applied"

${testStep}

${buildStep}

TOTAL_DURATION=$(($(date +%s) - START_EPOCH))
if [ -n "$TTY_OUT" ]; then
  printf '\\033]0;[DONE 100%%] Koharu Patcher: Safe to start Koharu\\007' > "$TTY_OUT" 2>/dev/null || true
fi
echo ""
echo "========================================================================"
printf '[DONE 6/6 | 100%%] %s Koharu patching finished in %s\\n' "$(render_bar 100)" "$(format_duration "$TOTAL_DURATION")"
${
  options.buildAction === 'build'
    ? useTempDir
      ? 'echo "ALL DONE! Patching is finished and temporary build files are cleaned up."\necho "It is now safe to start up Koharu from Show Apps (or run: koharu)."'
      : 'echo "ALL DONE! Patching is finished."\necho "It is now safe to start up Koharu: $REPO_DIR/target/release/koharu"'
    : options.buildAction === 'test-only'
      ? 'echo "ALL DONE! Source patch and tests are finished."\necho "Build Koharu before starting the app: cd \\"$REPO_DIR\\" && bun install && bun run build"'
      : 'echo "ALL DONE! Koharu session finished cleanly."'
}
echo "========================================================================"
echo "Koharu will now run Detect, Recognize, and Inpaint, unload those models,"
echo "empty the libtorch cache, and then load and run Translate sequentially."
${useTempDir ? '' : 'echo "Full run log saved to: $LOG_FILE"\n'}${options.allowEnvOverride ? 'echo "Tip: Set KOHARU_LOW_VRAM=0 in your environment if you ever want to bypass sequential unloading."' : ''}
`;
}
