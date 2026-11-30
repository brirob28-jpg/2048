"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const crypto = require("node:crypto"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const sim = require("../js/board_simulator"), training = require("../js/training");
const { Session } = require("../js/browser_training"), model = require("../js/browser_model");
const source = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");

test("browser session uses identical TD trajectory to Node and retains an unfinished game", () => {
  const session = new Session({ rng: sim.seededRandom(873) }), node = training.createTraining({ seed: 873 });
  assert.equal(session.agent.alpha, 0.05); assert.ok(session.copyWeights().every(w => w === 0));
  const expected = training.trainEpisode(node);
  for (let i = 0; i < 5; i++) session.step();
  const partial = session.current;
  while (session.games < 1) session.step();
  assert.ok(partial.moves > 5); assert.equal(session.average(), expected.score);
  assert.deepEqual(session.copyWeights(), node.agent.weights);
});

test("explicit browser export round-trips exact trained weights", async () => {
  const session = new Session({ rng: sim.seededRandom(999) });
  while (session.games < 1) session.step();
  const data = await model.encode(session.copyWeights(), { crypto: crypto.webcrypto });
  const restored = await model.load(data, { crypto: crypto.webcrypto });
  assert.deepEqual(restored.copyWeights(), session.copyWeights());
});

function element(value = "") {
  return { value, disabled: false, textContent: "", files: [], listeners: {},
    click() { this.clicked = (this.clicked || 0) + 1; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    fire(name, event = {}) { return this.listeners[name] && this.listeners[name]({ preventDefault() {}, stopPropagation() {}, ...event }); } };
}
function setup(WorkerType) {
  const items = Object.fromEntries(["#model-status", ".ai-toggle-button", "#train-ai", "#save-model", "#training-stats", "#load-model", "#training-size", "#train-dialog", "#model-dialog", "#train-begin", "#train-cancel", "#model-settings", "#model-close", "#upload-model", "#apply-model", "#model-selection", "#model-info"].map(k => [k, element()]));
  items["#training-size"].value = "1000";
  let downloads = 0, lastBlob;
  const document = { querySelector: s => items[s], createElement: () => ({ click() { downloads++; } }) };
  const controller = { aiAgent: null, starts: 0, resets: 0, gameManager: { score: 55, restarts: 0, restart() { this.score = 0; this.restarts++; } }, start() { this.starts++; }, resetAutoplay() { this.resets++; } };
  const workers = [];
  class FakeWorker {
    constructor(url) { this.url = url; this.messages = []; workers.push(this); }
    postMessage(data) { this.messages.push(data); }
    terminate() { this.terminated = true; }
    send(data) { this.onmessage({ data }); }
  }
  const context = vm.createContext({ document, Blob });
  context.BrowserTraining = { Session };
  context.BrowserModel = { load: data => model.load(data, { crypto: crypto.webcrypto }), encode: (weights, options) => model.encode(weights, { ...options, crypto: crypto.webcrypto }) };
  context.Worker = WorkerType || FakeWorker;
  context.URL = { createObjectURL: blob => { lastBlob = blob; return "blob:test"; }, revokeObjectURL() {} };
  context.setTimeout = fn => { fn(); return 1; };
  vm.runInContext(source("browser_controls.js"), context);
  const controls = new context.BrowserAgentControls(controller, document);
  return { items, workers, controller, controls, downloads: () => downloads, saved: () => lastBlob };
}
function snapshot(worker, type, games, value = 1) {
  const start = worker.messages[0], weights = new Float64Array(start.weights.byteLength / 8);
  weights.fill(value);
  worker.send({ type, games, weights: weights.buffer, rngState: 42, recentScores: games ? [100] : [] });
}

test("batch choices preserve weights, counts, stop safety, playback, errors and stale messages", () => {
  const { items, workers, controller } = setup();
  const session = controller.aiAgent;
  assert.ok(session.copyWeights().every(w => w === 0));
  controller.start(); assert.equal(controller.starts, 1);
  let total = 0;
  for (const count of [100, 500, 1000, 5000, 10000]) {
    items["#training-size"].value = String(count); items["#train-ai"].fire("click"); items["#train-begin"].fire("click");
    const worker = workers.at(-1), start = worker.messages[0];
    assert.equal(worker.url, "js/training_worker.js"); assert.equal(start.batchSize, count); assert.equal(start.games, total);
    controller.start(); assert.equal(controller.starts, 1);
    total += count; snapshot(worker, "complete", total, total);
    assert.equal(session.games, total); assert.equal(session.agent.weights[0], total);
    assert.equal(worker.terminated, true);
  }
  assert.match(items["#training-stats"].textContent, /Model: Trained/);
  items["#train-ai"].fire("click"); items["#train-begin"].fire("click"); const stopped = workers.at(-1);
  items["#train-ai"].fire("click"); assert.equal(stopped.messages.at(-1).type, "stop");
  snapshot(stopped, "stopped", total + 1, 33);
  assert.equal(session.games, total + 1); assert.equal(session.agent.weights[0], 33);
  items["#train-ai"].fire("click"); const failed = workers.at(-1);
  snapshot(stopped, "progress", total + 2, 99); assert.equal(session.agent.weights[0], 33);
  snapshot(failed, "progress", total + 11, 44);
  failed.onerror({ message: "failure" }); assert.match(items["#model-status"].textContent, /failure/);
  assert.equal(session.agent.weights[0], 44); assert.equal(session.games, total + 11);
  assert.ok(controller.resets >= 7);
});

test("load and save preserve weights; training continues loaded model and reload starts fresh", async () => {
  const { items, workers, controller, controls, downloads, saved } = setup(), session = controller.aiAgent;
  await items["#save-model"].fire("click"); assert.equal(downloads(), 1);
  let savedModel = await model.load(JSON.parse(await saved().text()), { crypto: crypto.webcrypto });
  assert.ok(savedModel.copyWeights().every(weight => weight === 0));
  const trained = new Session({ rng: sim.seededRandom(641) }); while (trained.games < 1) trained.step();
  const data = await model.encode(trained.copyWeights(), { crypto: crypto.webcrypto });
  await assert.rejects(controls.loadModel({}), /malformed/); assert.ok(session.copyWeights().every(w => w === 0));
  await controls.loadModel(data);
  assert.deepEqual(session.copyWeights(), trained.copyWeights());
  assert.match(items["#training-stats"].textContent, /Training history unknown/);
  items["#training-size"].value = "100"; items["#train-ai"].fire("click"); items["#train-begin"].fire("click");
  const worker = workers.at(-1);
  assert.deepEqual(new Float64Array(worker.messages[0].weights), trained.copyWeights());
  await assert.rejects(controls.loadModel(data), /Stop training/);
  snapshot(worker, "complete", 100, 4); assert.equal(session.agent.weights[0], 4);
  await items["#save-model"].fire("click"); assert.equal(downloads(), 2);
  savedModel = await model.load(JSON.parse(await saved().text()), { crypto: crypto.webcrypto });
  assert.deepEqual(savedModel.copyWeights(), session.copyWeights());
  const fresh = setup(); assert.ok(fresh.controller.aiAgent.copyWeights().every(w => w === 0));
});

test("file loading ignores stale reads and invalid files without changing weights", async () => {
  const { items, controller } = setup(), original = controller.aiAgent.copyWeights();
  items["#model-settings"].fire("click");
  let resolveFirst;
  items["#load-model"].files = [{ text: () => new Promise(resolve => { resolveFirst = resolve; }) }];
  const first = items["#load-model"].fire("change");
  items["#load-model"].files = [{ text: async () => "{}" }];
  await items["#load-model"].fire("change");
  resolveFirst("{}"); await first;
  assert.match(items["#model-selection"].textContent, /failed/);
  assert.deepEqual(controller.aiAgent.copyWeights(), original);
});

test("dialogs cancel safely and paused batches resume only their remaining games", () => {
  const { items, workers, controller } = setup(), session = controller.aiAgent;
  items["#train-ai"].fire("click");
  assert.equal(items["#train-dialog"].hidden, false); assert.equal(workers.length, 0);
  items["#train-cancel"].fire("click");
  assert.equal(items["#train-dialog"].hidden, true); assert.equal(session.games, 0);
  assert.ok(session.copyWeights().every(w => w === 0));
  items["#model-settings"].fire("click"); assert.equal(items["#model-dialog"].hidden, false);
  items["#model-dialog"].fire("keydown", { key: "Escape" }); assert.equal(items["#model-dialog"].hidden, true);
  items["#model-settings"].fire("click"); items["#model-close"].fire("click"); assert.equal(items["#model-dialog"].hidden, true);
  items["#training-size"].value = "500"; items["#train-ai"].fire("click"); items["#train-begin"].fire("click");
  const first = workers.at(-1); assert.equal(first.messages[0].batchSize, 500);
  snapshot(first, "progress", 200, 3);
  items["#train-ai"].fire("click"); assert.equal(items["#train-ai"].textContent, "Stopping…");
  snapshot(first, "stopped", 201, 4);
  assert.equal(items["#train-ai"].textContent, "Resume Training");
  assert.match(items["#training-stats"].textContent, /299 games remaining/);
  controller.start(); assert.equal(controller.starts, 1);
  items["#train-ai"].fire("click"); const second = workers.at(-1);
  assert.equal(second.messages[0].batchSize, 299); assert.equal(second.messages[0].games, 201);
  assert.equal(second.messages[0].rngState, 42); assert.equal(new Float64Array(second.messages[0].weights)[0], 4);
  snapshot(second, "complete", 500, 5);
  assert.equal(session.games, 500); assert.equal(items["#train-ai"].textContent, "Train AI");
});

test("browser controls and real worker protocol train and safely stop a small batch", () => {
  const instances = [];
  class IsolatedWorker {
    constructor() {
      this.tasks = []; instances.push(this);
      const inner = vm.createContext({ console }); inner.self = inner;
      inner.setTimeout = fn => this.tasks.push(fn);
      inner.postMessage = data => this.onmessage({ data });
      inner.importScripts = (...names) => names.forEach(name => vm.runInContext(source(name), inner));
      vm.runInContext(source("training_worker.js"), inner); this.inner = inner;
    }
    postMessage(data) { this.inner.onmessage({ data }); }
    terminate() { this.tasks.length = 0; }
  }
  const { items, controller } = setup(IsolatedWorker);
  items["#training-size"].value = "100"; items["#train-ai"].fire("click"); items["#train-begin"].fire("click");
  const actual = instances[0]; actual.tasks.shift()();
  items["#train-ai"].fire("click");
  let budget = 10000;
  while (actual.tasks.length && budget--) actual.tasks.shift()();
  assert.ok(budget > 0); assert.ok(controller.aiAgent.games > 0 && controller.aiAgent.games < 100);
  assert.ok(controller.aiAgent.copyWeights().some(weight => weight !== 0));
  assert.equal(items["#train-ai"].textContent, "Resume Training");
});

test("model metadata round trips known and unknown histories and loading clears a paused batch", async () => {
  const { items, workers, controller, controls, saved } = setup(), weights = controller.aiAgent.copyWeights();
  weights[0] = 42;
  const info = { totalGames: 3000, alpha: 0.03, gamma: 1, epsilon: 0.1, recentAverageScore: 1234 };
  const known = await model.encode(weights, { crypto: crypto.webcrypto, metadata: info });
  await controls.loadModel(known);
  assert.match(items["#training-stats"].textContent, /3,000 games/);
  items["#training-size"].value = "100"; items["#train-ai"].fire("click"); items["#train-begin"].fire("click");
  items["#train-ai"].fire("click"); snapshot(workers.at(-1), "stopped", 1, 9);
  await items["#save-model"].fire("click");
  let exported = JSON.parse(await saved().text());
  assert.equal(exported.training.totalGames, 3001); assert.equal(exported.training.alpha, 0.05);
  assert.equal((await model.load(exported, { crypto: crypto.webcrypto })).copyWeights()[0], 9);
  const legacy = await model.encode(weights, { crypto: crypto.webcrypto });
  await controls.loadModel(legacy);
  assert.equal(items["#train-ai"].textContent, "Train AI");
  assert.match(items["#training-stats"].textContent, /Training history unknown/);
  items["#train-ai"].fire("click"); items["#train-begin"].fire("click");
  snapshot(workers.at(-1), "complete", 101, 7);
  await items["#save-model"].fire("click"); exported = JSON.parse(await saved().text());
  assert.equal(exported.training.totalGames, null);
  assert.match(items["#training-stats"].textContent, /100 games trained this session/);
  await assert.rejects(model.load({ ...known, training: { totalGames: -1 } }, { crypto: crypto.webcrypto }), /metadata/);
  await assert.rejects(model.load({ ...known, weightsSha256: "0".repeat(64) }, { crypto: crypto.webcrypto }), /checksum/);
});

test("new training resets only the board; resuming keeps it and retains progress", () => {
  const { items, workers, controller } = setup(), game = controller.gameManager, session = controller.aiAgent;
  session.agent.weights[0] = 7;
  items["#train-ai"].fire("click");
  assert.equal(game.score, 55); assert.equal(game.restarts, 0);
  items["#train-cancel"].fire("click"); assert.equal(game.restarts, 0);
  items["#training-size"].value = "100"; items["#train-ai"].fire("click"); items["#train-begin"].fire("click");
  assert.equal(game.score, 0); assert.equal(game.restarts, 1);
  assert.equal(new Float64Array(workers[0].messages[0].weights)[0], 7);
  snapshot(workers[0], "progress", 20, 8); items["#train-ai"].fire("click"); snapshot(workers[0], "stopped", 21, 9);
  game.score = 60; items["#train-ai"].fire("click");
  assert.equal(game.score, 60); assert.equal(game.restarts, 1);
  assert.equal(workers[1].messages[0].batchSize, 79); assert.equal(workers[1].messages[0].games, 21);
  assert.equal(new Float64Array(workers[1].messages[0].weights)[0], 9);
});

test("upload requires explicit apply, displays metadata, and closing discards selections", async () => {
  const { items, workers, controller } = setup(), session = controller.aiAgent;
  items["#training-size"].value = "100"; items["#train-ai"].fire("click"); items["#train-begin"].fire("click");
  items["#train-ai"].fire("click"); snapshot(workers[0], "stopped", 5, 3);
  const weights = session.copyWeights(); weights.fill(9);
  const data = await model.encode(weights, { crypto: crypto.webcrypto,
    metadata: { totalGames: 300, alpha: 0.03, gamma: 1, epsilon: 0.1, recentAverageScore: 400 } });
  async function select() {
    items["#load-model"].files = [{ name: "selected.json", text: async () => JSON.stringify(data) }];
    await items["#load-model"].fire("change");
  }
  items["#model-settings"].fire("click");
  assert.match(items["#model-info"].textContent, /Browser Trained/);
  items["#upload-model"].fire("click"); assert.equal(items["#load-model"].clicked, 1);
  await select(); assert.equal(session.agent.weights[0], 3);
  assert.match(items["#model-selection"].textContent, /selected.json.*ready/);
  assert.equal(items["#apply-model"].disabled, false);
  items["#model-dialog"].fire("click", { target: items["#model-dialog"] });
  assert.equal(items["#model-dialog"].hidden, true); assert.equal(items["#apply-model"].disabled, true);
  items["#model-settings"].fire("click"); await select(); items["#model-close"].fire("click");
  assert.equal(session.agent.weights[0], 3); assert.equal(items["#model-selection"].textContent, "");
  items["#model-settings"].fire("click"); await select(); items["#model-dialog"].fire("keydown", { key: "Escape" });
  assert.equal(items["#apply-model"].disabled, true);
  items["#model-settings"].fire("click"); await select(); items["#apply-model"].fire("click");
  assert.equal(session.agent.weights[0], 9); assert.equal(items["#model-dialog"].hidden, true);
  assert.equal(items["#train-ai"].textContent, "Train AI");
  assert.match(items["#model-info"].textContent, /Status: Loaded[\s\S]*300[\s\S]*session: 0[\s\S]*0.03[\s\S]*400[\s\S]*0.05/);
  assert.match(items["#model-status"].textContent, /loaded/);
  items["#model-settings"].fire("click");
  items["#load-model"].files = [{ name: "bad.json", text: async () => "{}" }];
  await items["#load-model"].fire("change");
  assert.match(items["#model-selection"].textContent, /failed/);
  assert.equal(items["#apply-model"].disabled, true); assert.equal(session.agent.weights[0], 9);
});
