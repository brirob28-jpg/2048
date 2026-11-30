"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const script = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");

test("page startup clears saved game but retains best score across reloads", () => {
  const data = { gameState: JSON.stringify({ score: 9999, grid: { size: 4, cells: [] } }), bestScore: "1234" };
  const storage = { getItem: key => data[key] || null, setItem: (key, value) => { data[key] = String(value); }, removeItem: key => { delete data[key]; } };
  function reload() {
    const context = vm.createContext({ console });
    context.window = context;
    context.localStorage = storage;
    context.requestAnimationFrame = fn => fn();
    for (const name of ["tile.js", "grid.js", "local_storage_manager.js", "game_manager.js"]) vm.runInContext(script(name), context);
    context.KeyboardInputManager = function () { this.on = function () {}; };
    context.HTMLActuator = function () { this.actuate = function () {}; };
    context.AIAgentController = function () {};
    context.BrowserAgentControls = function () {};
    context.document = {};
    vm.runInContext(script("application.js"), context);
    return context.gameManager;
  }
  const first = reload();
  assert.equal(first.score, 0);
  assert.equal(first.grid.availableCells().length, 14);
  assert.equal(data.bestScore, "1234");
  data.gameState = JSON.stringify({ score: 6000, grid: { size: 4, cells: [] } });
  const second = reload();
  assert.equal(second.score, 0);
  assert.equal(second.grid.availableCells().length, 14);
  assert.equal(data.bestScore, "1234");
});

test("begin training restarts the actual game while preserving best score and learning session", () => {
  const names = [".ai-toggle-button", "#model-status", "#train-ai", "#save-model", "#training-stats", "#load-model", "#training-size", "#train-dialog", "#model-dialog", "#train-begin", "#train-cancel", "#model-settings", "#model-close", "#upload-model", "#apply-model", "#model-selection"];
  const elements = Object.fromEntries(names.map(name => [name, element()]));
  elements["#training-size"].value = "100";
  const context = vm.createContext({ console }); context.window = context;
  context.document = { querySelector: name => elements[name], addEventListener() {} };
  for (const name of ["tile.js", "grid.js", "game_manager.js"]) vm.runInContext(script(name), context);
  const storage = { best: 3210, getBestScore() { return this.best; }, setBestScore(score) { this.best = score; }, clearGameState() {}, getGameState() { return null; }, setGameState() {} };
  function Input() { this.on = function () {}; }
  function Actuator() { this.actuate = function () {}; this.continueGame = function () {}; }
  function Storage() { return storage; }
  const game = new context.GameManager(4, Input, Actuator, Storage);
  game.score = 512;
  context.BrowserTraining = { Session: class {
    constructor() { this.games = 0; this.recentScores = []; this.agent = { weights: new Float64Array([7]) }; }
    copyWeights() { return this.agent.weights.slice(); }
  } };
  context.Worker = class { postMessage() {} terminate() {} };
  const controller = { gameManager: game, start() {}, resetAutoplay() {} };
  vm.runInContext(script("browser_controls.js"), context);
  new context.BrowserAgentControls(controller, context.document);
  elements["#train-ai"].fire("click"); assert.equal(game.score, 512);
  elements["#train-begin"].fire("click");
  assert.equal(game.score, 0); assert.equal(game.grid.availableCells().length, 14);
  assert.equal(storage.best, 3210); assert.equal(controller.aiAgent.agent.weights[0], 7);
});

function element() {
  return { style: {}, disabled: false, textContent: "", listeners: {}, classList: { toggle() {} },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    fire(type) { for (const fn of this.listeners[type] || []) fn({ preventDefault() {}, stopImmediatePropagation() {} }); } };
}

test("game over remains protected through training and restart preserves session model", async () => {
  const names = [".ai-toggle-button", ".restart-button", ".retry-button", ".keep-playing-button", ".game-container", "#model-status", "#train-ai", "#save-model", "#training-stats", "#load-model", "#training-size", "#train-dialog", "#model-dialog", "#train-begin", "#train-cancel", "#model-settings", "#model-close", "#upload-model", "#apply-model", "#model-selection"];
  const elements = Object.fromEntries(names.map(name => [name, element()]));
  elements["#training-size"].value = "100";
  const document = { querySelector: name => elements[name], addEventListener() {} };
  const timers = new Map(); let id = 0;
  const context = vm.createContext({ document }); context.window = context;
  context.setTimeout = fn => { timers.set(++id, fn); return id; };
  context.clearTimeout = timer => timers.delete(timer);
  context.fetch = async () => ({ ok: true, json: async () => ({}) });
  const saved = { copyWeights: () => new Float64Array([3]) };
  context.BrowserModel = { load: async () => saved };
  class Session {
    constructor() { this.games = 0; this.agent = { weights: new Float64Array(1) }; this.recentScores = []; }
    average() { return 50; }
    getBestMove() { return 2; }
    copyWeights() { return this.agent.weights.slice(); }
  }
  let currentWorker;
  context.Worker = class { constructor() { currentWorker = this; } postMessage() {} terminate() {} };
  context.BrowserTraining = { Session };
  vm.runInContext(script("ai_agent.js"), context);
  vm.runInContext(script("browser_controls.js"), context);
  const events = {};
  const game = { grid: {}, over: false, won: false, keepPlaying: false, inputManager: { on: (event, fn) => { events[event] = fn; } },
    isGameTerminated() { return this.over || (this.won && !this.keepPlaying); }, actuate() {}, move() {}, restart() { this.over = false; this.won = false; this.actuate(); } };
  const controller = new context.AIAgentController(game, null, { depth: 2 });
  const controls = new context.BrowserAgentControls(controller, document);
  assert.match(elements["#training-stats"].textContent, /Model: Untrained/);
  await controls.loadModel({});
  assert.match(elements["#training-stats"].textContent, /Training history unknown/);
  controller.start(); assert.equal(timers.size, 1);
  game.over = true; game.actuate();
  assert.equal(controller.running, false); assert.equal(timers.size, 0);
  assert.equal(elements[".ai-toggle-button"].style.display, "none");
  elements["#train-ai"].fire("click");
  elements["#train-begin"].fire("click");
  assert.equal(game.over, false);
  game.over = true; game.actuate();
  const session = controller.aiAgent;
  assert.match(elements["#training-stats"].textContent, /Model: Training/);
  assert.equal(elements[".ai-toggle-button"].style.display, "none");
  elements["#train-ai"].fire("click");
  currentWorker.onmessage({ data: { type: "stopped", games: 0, recentScores: [], rngState: 1, weights: new Float64Array([3]).buffer } });
  assert.match(elements["#training-stats"].textContent, /Paused/);
  assert.equal(elements[".ai-toggle-button"].style.display, "none");
  elements["#train-ai"].fire("click");
  currentWorker.onmessage({ data: { type: "complete", games: 100, recentScores: [50], rngState: 1, weights: new Float64Array([8]).buffer } });
  assert.equal(session.games, 100);
  assert.match(elements["#training-stats"].textContent, /100 games trained this session/);
  assert.equal(elements[".ai-toggle-button"].style.display, "none");
  controller.start(); assert.equal(controller.running, false);
  assert.equal(elements[".ai-toggle-button"].style.display, "none");
  const weights = session.agent.weights[0];
  game.over = false; game.actuate(); events.restart();
  assert.equal(elements[".ai-toggle-button"].style.display, "");
  assert.equal(session.agent.weights[0], weights); assert.equal(controller.aiAgent, session);
  controller.start();
  const next = [...timers.keys()][0]; const fn = timers.get(next); timers.delete(next); fn();
  assert.equal(session.agent.weights[0], weights); assert.equal(session.games, 100);
  controller.pause();
  game.won = true; game.keepPlaying = false; game.actuate();
  assert.equal(elements[".ai-toggle-button"].style.display, "none");
  game.keepPlaying = true; game.actuate(); controller.continueAfterWin();
  assert.equal(elements[".ai-toggle-button"].style.display, "");
});
