(function (root) {
  "use strict";
  function BrowserAgentControls(controller, doc) {
    const q = s => doc.querySelector(s);
    const status = q("#model-status"), button = q(".ai-toggle-button"), train = q("#train-ai");
    const save = q("#save-model"), load = q("#load-model"), size = q("#training-size"), stats = q("#training-stats");
    const trainDialog = q("#train-dialog"), modelDialog = q("#model-dialog");
    const begin = q("#train-begin"), cancel = q("#train-cancel"), settings = q("#model-settings"), close = q("#model-close");
    const upload = q("#upload-model"), apply = q("#apply-model"), selection = q("#model-selection");
    const session = new root.BrowserTraining.Session(), sizes = [100, 500, 1000, 5000, 10000];
    let worker = null, generation = 0, loadGeneration = 0, state = "idle", pendingModel = null;
    let batchStart = 0, batchSize = 0, baseGames = 0, baseSession = 0, modelSource = "Untrained";
    let metadata = { alpha: null, gamma: null, epsilon: null, recentAverageScore: null };
    let rngState = Math.floor(Math.random() * 4294967296), lastFocus = null, activeDialog = null;
    const originalStart = controller.start.bind(controller);
    const busy = () => state === "running" || state === "stopping";
    const remaining = () => Math.max(0, batchStart + batchSize - session.games);
    const total = () => {
      const count = baseGames === null ? null : baseGames + session.games - baseSession;
      return Number.isSafeInteger(count) ? count : null;
    };
    const fmt = n => Number(n).toLocaleString("en-US");
    controller.aiAgent = session;
    button.disabled = false;
    status.textContent = "";
    controller.onError = error => { status.textContent = "AI stopped: " + error.message; };
    controller.start = function () { if (!busy()) originalStart(); };
    function openDialog(dialog, focus) {
      lastFocus = doc.activeElement; activeDialog = dialog; dialog.hidden = false;
      if (focus.focus) focus.focus();
    }
    function closeDialog() {
      if (!activeDialog) return;
      if (activeDialog === modelDialog) clearSelection();
      activeDialog.hidden = true; activeDialog = null;
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    function handleDialogKey(event) {
      if (!activeDialog) return;
      if (event.key === "Escape") { event.preventDefault(); closeDialog(); return; }
      if (event.key !== "Tab" || !activeDialog.querySelectorAll) return;
      const controls = Array.from(activeDialog.querySelectorAll("button:not(:disabled), select:not(:disabled), input:not(:disabled)")).filter(item => !item.hidden);
      if (!controls.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    if (doc.addEventListener) doc.addEventListener("keydown", handleDialogKey);
    for (const dialog of [trainDialog, modelDialog]) dialog.addEventListener("keydown", event => {
      handleDialogKey(event);
      event.stopPropagation();
    });
    function showStats() {
      const lifetime = total();
      let first = "Model: " + (busy() ? "Training" : modelSource) + " · " +
        (lifetime === null ? "Training history unknown" : fmt(lifetime) + " games");
      if (busy()) first = "Model: Training · " + fmt(session.games - batchStart) + " / " + fmt(batchSize) + " games";
      let second;
      if (state === "stopping") second = "Stopping…";
      else if (state === "paused") second = "Paused · " + fmt(remaining()) + " games remaining";
      else if (busy()) second = "Recent training avg: " + (session.recentScores.length ? fmt(Math.round(session.average())) : "—");
      else if (modelSource === "Untrained") second = "Ready to train";
      else second = "Ready · " + fmt(session.games - baseSession) + " games trained this session";
      if (!busy() && session.recentScores && session.recentScores.length) second += " · Recent training avg: " + fmt(Math.round(session.average()));
      stats.textContent = first + "\n" + second;
      stats.title = "Last recorded training settings: alpha " + (metadata.alpha ?? "unknown") +
        ", gamma " + (metadata.gamma ?? "unknown") + ", epsilon " + (metadata.epsilon ?? "unknown");
      const info = q("#model-info");
      if (info) info.textContent = "Status: " + (modelSource === "Trained" ? "Browser Trained" : modelSource) +
        "\nTotal training games: " + (lifetime === null ? "Unknown" : fmt(lifetime)) +
        "\nGames this session: " + fmt(session.games - baseSession) +
        "\nRecorded learning rate: " + (metadata.alpha ?? "Unknown") +
        "\nRecent training average: " + (metadata.recentAverageScore === null ? "Unknown" : fmt(Math.round(metadata.recentAverageScore))) +
        "\nBrowser training rate: 0.05";
    }
    function finish(message) {
      if (worker) worker.terminate();
      worker = null; generation++;
      state = remaining() ? "paused" : "idle";
      train.textContent = state === "paused" ? "Resume Training" : "Train AI";
      train.disabled = false; button.disabled = false; save.disabled = false; load.disabled = false; upload.disabled = false;
      status.textContent = message || ""; showStats();
    }
    function activateModel(model) {
      if (busy()) throw new Error("Stop training before loading a model");
      const weights = model.copyWeights();
      controller.resetAutoplay();
      session.agent.weights.set(weights); controller.aiAgent = session;
      const info = model.metadata;
      baseGames = info ? info.totalGames : null; baseSession = session.games;
      metadata = info || { alpha: null, gamma: null, epsilon: null, recentAverageScore: null };
      session.recentScores = [];
      batchStart = session.games; batchSize = 0; state = "idle"; train.textContent = "Train AI";
      modelSource = "Loaded"; status.textContent = "Model loaded."; showStats();
    }
    this.loadModel = async data => {
      const token = ++loadGeneration;
      if (busy()) throw new Error("Stop training before loading a model");
      const model = await root.BrowserModel.load(data);
      if (busy() || token !== loadGeneration) throw new Error("Model load was superseded");
      activateModel(model);
    };
    function clearSelection() {
      loadGeneration++; pendingModel = null; selection.textContent = "";
      apply.hidden = true; apply.disabled = true; load.value = "";
    }
    load.addEventListener("change", async function () {
      const selected = load.files && load.files[0];
      clearSelection();
      if (!selected || busy()) return;
      const token = loadGeneration;
      try {
        const data = JSON.parse(await selected.text());
        const model = await root.BrowserModel.load(data);
        if (token !== loadGeneration || busy() || activeDialog !== modelDialog) return;
        pendingModel = model; selection.textContent = selected.name + " is ready to apply.";
        apply.hidden = false; apply.disabled = false;
      } catch (error) { if (!busy() && token === loadGeneration && activeDialog === modelDialog) selection.textContent = "Model load failed: " + error.message; }
    });
    upload.addEventListener("click", () => { if (!busy()) { clearSelection(); load.click(); } });
    apply.addEventListener("click", () => {
      if (busy() || !pendingModel) return;
      activateModel(pendingModel); closeDialog();
    });
    function startWorker() {
      loadGeneration++; controller.resetAutoplay(); controller.aiAgent = session; state = "running";
      button.disabled = true; save.disabled = true; load.disabled = true; upload.disabled = true; clearSelection();
      train.textContent = "Stop Training"; status.textContent = "";
      const token = ++generation; showStats();
      try {
        worker = new root.Worker("js/training_worker.js");
        const currentWorker = worker;
        currentWorker.onmessage = function (event) {
          if (token !== generation || currentWorker !== worker || !busy()) return;
          const data = event.data;
          if (data.type === "error") { finish("Training error: " + data.message); return; }
          if (!["progress", "stopped", "complete"].includes(data.type)) return;
          let weights;
          try { weights = new Float64Array(data.weights); }
          catch (_) { finish("Training error: invalid worker snapshot."); return; }
          if (!Number.isSafeInteger(data.games) || data.games < session.games || data.games > batchStart + batchSize ||
              !Array.isArray(data.recentScores) || data.recentScores.length > 20 ||
              data.recentScores.some(score => !Number.isFinite(score) || score < 0) ||
              !Number.isInteger(data.rngState) || data.rngState < 0 || data.rngState > 0xffffffff ||
              weights.length !== session.agent.weights.length || !weights.every(Number.isFinite) ||
              (data.type === "complete" && data.games !== batchStart + batchSize)) {
            finish("Training error: invalid worker snapshot."); return;
          }
          const advanced = data.games > session.games;
          session.agent.weights.set(weights); session.games = data.games;
          session.recentScores = data.recentScores.slice(); rngState = data.rngState;
          if (advanced) {
            modelSource = "Trained";
            metadata = { alpha: 0.05, gamma: 1, epsilon: 0.1,
              recentAverageScore: session.recentScores.length ? session.average() : null };
          }
          showStats();
          if (data.type !== "progress") finish();
        };
        currentWorker.onerror = event => {
          if (token === generation && currentWorker === worker) finish("Training error: " + (event.message || "worker failed"));
        };
        currentWorker.onmessageerror = () => {
          if (token === generation && currentWorker === worker) finish("Training error: invalid worker message.");
        };
        const weights = session.copyWeights();
        currentWorker.postMessage({ type: "start", batchSize: remaining(), games: session.games,
          recentScores: session.recentScores.slice(), rngState, weights: weights.buffer }, [weights.buffer]);
      } catch (error) { finish("Training error: " + error.message); }
    }
    train.addEventListener("click", function () {
      if (state === "stopping") return;
      if (state === "running") {
        state = "stopping"; train.disabled = true; train.textContent = "Stopping…";
        if (worker) worker.postMessage({ type: "stop" });
        showStats();
      } else if (state === "paused") startWorker();
      else openDialog(trainDialog, size);
    });
    begin.addEventListener("click", function () {
      const count = Number(size.value);
      if (!sizes.includes(count)) { status.textContent = "Choose a valid training size."; return; }
      closeDialog();
      controller.resetAutoplay(); controller.gameManager.restart();
      batchStart = session.games; batchSize = count; startWorker();
    });
    cancel.addEventListener("click", closeDialog);
    settings.addEventListener("click", () => openDialog(modelDialog, close));
    close.addEventListener("click", closeDialog);
    modelDialog.addEventListener("click", event => { if (event.target === modelDialog) closeDialog(); });
    save.addEventListener("click", async function () {
      if (busy()) return;
      save.disabled = true;
      try {
        const info = { totalGames: total(), alpha: metadata.alpha, gamma: metadata.gamma,
          epsilon: metadata.epsilon, recentAverageScore: metadata.recentAverageScore };
        const data = await root.BrowserModel.encode(session.copyWeights(), { metadata: info });
        const url = root.URL.createObjectURL(new root.Blob([JSON.stringify(data)], { type: "application/json" }));
        const link = doc.createElement("a");
        link.href = url; link.download = "2048-learning-model.json"; link.click();
        root.setTimeout(() => root.URL.revokeObjectURL(url), 0);
        status.textContent = "Model download started.";
        selection.textContent = "Model download started.";
      } catch (error) { selection.textContent = "Model save failed: " + error.message; }
      finally { save.disabled = busy(); }
    });
    showStats();
  }
  root.BrowserAgentControls = BrowserAgentControls;
})(typeof globalThis !== "undefined" ? globalThis : this);

