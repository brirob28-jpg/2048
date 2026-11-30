"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const sim = require("../js/board_simulator");
const training = require("../js/training");
const { exportModel } = require("../export_model");
const script = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");

test("browser globals load exported weights exactly and select the same legal move as Node", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-model-"));
  try {
    const state = training.createTraining({ seed: 17 });
    training.trainEpisode(state);
    const checkpoint = path.join(dir, "checkpoint.json"), output = path.join(dir, "model.json");
    training.saveCheckpoint(state, checkpoint);
    exportModel(checkpoint, output);
    const data = JSON.parse(fs.readFileSync(output, "utf8"));
    assert.equal(data.episodes, undefined);
    assert.deepEqual(data.training, { totalGames: 1, alpha: state.config.alpha, gamma: state.config.gamma,
      epsilon: state.config.epsilon, recentAverageScore: state.episodes[0].score });
    const context = vm.createContext({ atob, btoa, crypto: crypto.webcrypto });
    for (const name of ["board_simulator.js", "learning_agent.js", "browser_model.js"]) vm.runInContext(script(name), context);
    const model = await context.BrowserModel.load(data, { rng: () => 0 });
    assert.deepEqual(Array.from(model.copyWeights()), Array.from(state.agent.weights));
    const copy = model.copyWeights(); copy.fill(0);
    assert.deepEqual(Array.from(model.copyWeights()), Array.from(state.agent.weights));
    const board = sim.createGame(4, sim.seededRandom(33));
    state.agent.rng = () => 0;
    const grid = { cells: board.map(c => c.map(v => v ? { value: v } : null)) };
    const direction = model.getBestMove(grid);
    assert.equal(direction, state.agent.selectAction(board, { epsilon: 0 }).direction);
    assert.ok(sim.legalMoves(board).includes(direction));
    for (let i = 0; i < 5; i++) model.getBestMove(grid);
    assert.deepEqual(Array.from(model.copyWeights()), Array.from(state.agent.weights));
    for (const change of [{ format: "wrong" }, { version: 2 }, { model: "wrong" }, { weightCount: 3 }, { weights: "broken" }, { weightsSha256: "0".repeat(64) }]) {
      await assert.rejects(context.BrowserModel.load({ ...data, ...change }, { rng: () => 0 }));
    }
    const bytes = Buffer.from(data.weights, "base64");
    bytes.writeDoubleLE(NaN, 0);
    await assert.rejects(context.BrowserModel.load({ ...data, weights: bytes.toString("base64"),
      weightsSha256: crypto.createHash("sha256").update(bytes).digest("hex") }), /non-finite/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("CLI export excludes truncated episodes from completed-game metadata", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-metadata-"));
  try {
    const state = training.createTraining({ alpha: 0.03 });
    state.episodes.push({ episode: 1, score: 20, maxTile: 4, moves: 3, truncated: false },
      { episode: 2, score: 100, maxTile: 8, moves: 8, truncated: true });
    const checkpoint = path.join(dir, "checkpoint.json"), output = path.join(dir, "model.json");
    training.saveCheckpoint(state, checkpoint); exportModel(checkpoint, output);
    const exported = JSON.parse(fs.readFileSync(output, "utf8"));
    assert.equal(exported.completedEpisodes, 2);
    assert.equal(exported.training.totalGames, 1);
    assert.equal(exported.training.recentAverageScore, 20);
    assert.equal(exported.training.alpha, 0.03);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

function element(value = "") {
  return { value, style: {}, textContent: "", files: [], listeners: {}, classList: { toggle() {} },
    addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); },
    fire(name) { for (const fn of this.listeners[name] || []) fn({ preventDefault() {}, stopImmediatePropagation() {} }); } };
}

test("fresh-agent autoplay starts, stops and rejects stale restart callbacks", async () => {
  const selectors = [".ai-toggle-button", ".restart-button", ".retry-button", ".keep-playing-button", ".game-container", "#model-status", "#train-ai", "#save-model", "#training-stats", "#load-model", "#training-size", "#train-dialog", "#model-dialog", "#train-begin", "#train-cancel", "#model-settings", "#model-close", "#upload-model", "#apply-model", "#model-selection"];
  const elements = Object.fromEntries(selectors.map(s => [s, element()]));
  const docListeners = {};
  const document = { querySelector: s => elements[s], addEventListener(name, fn) {
    const previous = docListeners[name];
    docListeners[name] = event => { if (previous) previous(event); fn(event); };
  } };
  const timers = new Map(), allCallbacks = new Map(); let timerId = 0;
  const context = vm.createContext({ document, console });
  context.window = context;
  context.setTimeout = fn => { const id = ++timerId; timers.set(id, fn); allCallbacks.set(id, fn); return id; };
  context.clearTimeout = id => timers.delete(id);
  context.BrowserTraining = { Session: class { constructor() { this.games = 0; } getBestMove() { return 2; } } };
  context.BrowserModel = { load: async () => ({ getBestMove: () => 1 }) };
  let fetchCalls = 0;
  context.fetch = () => { fetchCalls++; throw Error("Unexpected automatic model load"); };
  vm.runInContext(script("ai_agent.js"), context);
  vm.runInContext(script("browser_controls.js"), context);
  const events = {};
  const game = { grid: {}, over: false, won: false, keepPlaying: false,
    inputManager: { on(name, fn) { events[name] = fn; } }, actuate() {}, isGameTerminated() { return this.over; },
    move(direction) { this.moves.push(direction); }, moves: [] };
  const controller = new context.AIAgentController(game, null, { delay: 300, depth: 2 });
  new context.BrowserAgentControls(controller, document);
  assert.equal(fetchCalls, 0);
  assert.equal(elements[".ai-toggle-button"].disabled, false);
  assert.equal(elements["#model-status"].textContent, "");
  let blocked = false;
  const event = { which: 37, preventDefault() { blocked = true; }, stopImmediatePropagation() {} };
  docListeners.keydown(event); assert.equal(blocked, false);
  const swipe = elements[".game-container"].listeners.touchstart[0];
  const touch = { preventDefault() { blocked = true; }, stopImmediatePropagation() {} };
  swipe(touch); assert.equal(blocked, false);
  controller.start(); const first = [...timers.keys()][0]; timers.delete(first); allCallbacks.get(first)();
  assert.equal(elements[".ai-toggle-button"].textContent, "Stop AI");
  docListeners.keydown(event); assert.equal(blocked, true);
  blocked = false; swipe(touch); assert.equal(blocked, true);
  assert.deepEqual(game.moves, [2]); assert.equal(timers.size, 1);
  const restartStale = [...timers.keys()][0]; events.restart(); assert.equal(timers.size, 0);
  controller.start(); assert.equal(timers.size, 1);
  allCallbacks.get(restartStale)(); assert.deepEqual(game.moves, [2]); assert.equal(timers.size, 1);
  elements[".ai-toggle-button"].fire("click"); assert.equal(timers.size, 0);
  assert.equal(elements[".ai-toggle-button"].textContent, "Start AI");
  blocked = false; docListeners.keydown(event); swipe(touch); assert.equal(blocked, false);
});

test("invalid explicit model loads leave the fresh agent intact", async () => {
  for (const failure of ["invalid", "incompatible"]) {
    const button = element(), status = element(), train = element(), save = element(), stats = element();
    const controls = { ".ai-toggle-button": button, "#model-status": status, "#train-ai": train, "#save-model": save, "#training-stats": stats, "#load-model": element(), "#training-size": element("1000") };
    for (const name of ["#train-dialog", "#model-dialog", "#train-begin", "#train-cancel", "#model-settings", "#model-close", "#upload-model", "#apply-model", "#model-selection"]) controls[name] = element();
    const document = { querySelector: s => controls[s] };
    let starts = 0;
    const controller = { aiAgent: null, start() { starts++; }, resetAutoplay() {} };
    const context = vm.createContext({ document });
    context.BrowserTraining = { Session: class { constructor() { this.games = 0; } } };
    context.BrowserModel = { load: async () => { throw new Error("invalid model"); } };
    vm.runInContext(script("browser_controls.js"), context);
    const agentControls = new context.BrowserAgentControls(controller, document);
    const initial = controller.aiAgent;
    await assert.rejects(agentControls.loadModel({ failure }), /invalid model/);
    assert.equal(button.disabled, false);
    assert.equal(controller.aiAgent, initial);
    controller.start(); assert.equal(starts, 1);
  }
});

test("local server serves the designated model and denies private paths", async () => {
  const http = require("node:http");
  let server;
  let onListening;
  const listening = new Promise(resolve => { onListening = resolve; });
  const mockedHttp = { createServer(handler) {
    server = http.createServer(handler);
    const listen = server.listen.bind(server);
    server.listen = (_port, host, callback) => listen(0, host, () => { callback(); onListening(); });
    return server;
  } };
  const context = vm.createContext({ require: name => name === "node:http" ? mockedHttp : require(name),
    __dirname: path.join(__dirname, ".."), URL, console: { log() {} } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "serve.js"), "utf8"), context);
  await listening;
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(base + "/")).status, 200);
    const response = await fetch(base + "/models/current-model.json");
    // Model is a local, ignored artifact; either result proves it is routed correctly.
    assert.ok(response.status === 200 || response.status === 404);
    if (fs.existsSync(path.join(__dirname, "..", "models", "current-model.json"))) {
      assert.equal(response.status, 200);
      assert.equal((await response.json()).format, "2048-browser-model");
    }
    assert.equal((await fetch(base + "/.git/config")).status, 404);
  } finally { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
