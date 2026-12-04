// Worker pool for lab pages: splits jobs into batches across all CPU cores.
var Lab = (globalThis.Lab = globalThis.Lab || {});

Lab.Pool = class {
  constructor(size = Math.max(2, (navigator.hardwareConcurrency || 4) - 1)) {
    this.workers = Array.from({ length: size }, () => new Worker("worker.js"));
  }

  // Run all jobs; onProgress(done, total) after each batch. Resolves to results in job order.
  // (On the public site the first run waits for a click: see Lab.gate.)
  run(jobs, batchSize = 8, onProgress) {
    return Lab.gate().then(() => new Promise((resolve) => {
      const results = new Array(jobs.length);
      let next = 0, done = 0;
      const feed = (w) => {
        if (next >= jobs.length) return;
        const start = next;
        next = Math.min(jobs.length, next + batchSize);
        w.onmessage = (e) => {
          e.data.results.forEach((r, k) => (results[start + k] = r));
          done += e.data.results.length;
          onProgress && onProgress(done, jobs.length);
          if (done === jobs.length) resolve(results);
          else feed(w);
        };
        w.postMessage({ batch: start, jobs: jobs.slice(start, next) });
      };
      if (!jobs.length) resolve(results);
      this.workers.forEach(feed);
    }));
  }
};

// Run locally (tools/serve.ps1 or lab/serve.ps1), a study saves its results into lab/results/. On the public site
// (GitHub Pages) there is nowhere to save: a study only starts when asked (it can keep every CPU core busy for
// minutes), and its results are offered as a file to download instead. The stored results are on results.html.
Lab.local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
let gated = null;
Lab.gate = () => {
  if (Lab.local || (navigator.userActivation && navigator.userActivation.hasBeenActive)) return Promise.resolve();
  if (gated) return gated;
  return (gated = new Promise((resolve) => {
    const box = document.createElement("div");
    box.style.cssText = "max-width:560px;margin:12px 0;padding:12px 14px;border:1px solid #39435a;border-radius:8px;background:#1a1f29;line-height:1.5";
    box.innerHTML = `<b>This page runs a whole study in your browser.</b> It uses all your CPU cores and can take
      several minutes. Its stored results are already on the <a href="../results.html" style="color:#5fb3f0">Results page</a>;
      here you can run it again yourself and download what you get.<br>
      <button style="margin-top:8px;padding:6px 14px;font:inherit;cursor:pointer">Run it</button>`;
    document.body.insertBefore(box, document.body.querySelector("script") || null);
    box.querySelector("button").addEventListener("click", () => { box.remove(); resolve(); });
  }));
};
Lab.save = (name, data) => {
  if (Lab.local) return fetch(`/save/${name}.json`, { method: "POST", body: JSON.stringify(data) }).then((r) => r.ok);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  a.download = `${name}.json`;
  a.textContent = `Download the results (${name}.json)`;
  a.style.cssText = "display:inline-block;margin:10px 0;color:#5fb3f0";
  document.body.appendChild(a);
  return Promise.resolve(false);
};
// What a finished run says about its results file.
Lab.savedNote = (name) => (Lab.local ? `Saved lab/results/${name}.json` : `Results not saved on the public site: download them below`);
