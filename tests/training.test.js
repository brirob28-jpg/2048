"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const sim = require("../js/board_simulator");
const training = require("../js/training");

test("new defaults and explicit alpha override preserve old checkpoint settings on resume", () => {
  assert.equal(training.createTraining().config.alpha, 0.05);
  assert.equal(training.createTraining().agent.alpha, 0.05);
  assert.equal(training.createTraining({ alpha: 0.01 }).agent.alpha, 0.01);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "td-alpha-"));
  try {
    const cli = path.join(__dirname, "..", "train.js");
    execFileSync(process.execPath, [cli, "--episodes", "1", "--alpha", "0.01", "--output-dir", dir]);
    const checkpoint = path.join(dir, "checkpoint.json");
    assert.equal(training.loadCheckpoint(checkpoint).config.alpha, 0.01);
    execFileSync(process.execPath, [cli, "--resume", checkpoint, "--episodes", "1", "--output-dir", dir]);
    const resumed = training.loadCheckpoint(checkpoint);
    assert.equal(resumed.config.alpha, 0.01);
    assert.equal(resumed.agent.alpha, 0.01);
    assert.equal(resumed.episodes.length, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("RNG state round-trips while preserving the function API", () => {
  const a = sim.seededRandom(19);
  a(); a();
  const state = a.getState();
  const expected = [a(), a(), a()];
  const b = sim.seededRandom(1); b.setState(state);
  assert.deepEqual([b(), b(), b()], expected);
  assert.throws(() => b.setState(-1), RangeError);
});

test("complete episode uses each returned action, with one selection per observation", () => {
  const state = training.createTraining({ seed: 9, epsilon: 0.1 });
  const agent = state.agent;
  let selections = 0, observations = 0, spawnCount = 0;
  const select = agent.selectAction.bind(agent), observe = agent.observe.bind(agent), spawn = sim.spawnTile;
  agent.selectAction = (...args) => { selections++; return select(...args); };
  agent.observe = (...args) => { observations++; return observe(...args); };
  sim.spawnTile = (b, rng) => {
    const result = spawn(b, rng);
    assert.equal(b[result.tile.x][result.tile.y], 0);
    assert.ok(result.tile.value === 2 || result.tile.value === 4);
    assert.equal(result.board[result.tile.x][result.tile.y], result.tile.value);
    spawnCount++;
    return result;
  };
  let record;
  try { record = training.trainEpisode(state); } finally { sim.spawnTile = spawn; }
  assert.equal(record.truncated, false);
  assert.ok(record.score > 0 && record.moves > 0 && record.maxTile >= 2);
  assert.equal(observations, record.moves);
  assert.equal(spawnCount, record.moves);
  assert.equal(selections, observations + 1);
  assert.ok(state.agent.weights.some(w => w !== 0));
  assert.equal(state.agent.pending, null);
});

test("truncation is explicit and does not invent a terminal update", () => {
  const state = training.createTraining({ seed: 2, maxMoves: 1 });
  let terminal;
  const observe = state.agent.observe.bind(state.agent);
  state.agent.observe = (...args) => { const result = observe(...args); terminal = result.terminal; return result; };
  const record = training.trainEpisode(state);
  assert.equal(record.moves, 1);
  assert.equal(record.truncated, true);
  assert.equal(terminal, false);
  assert.equal(state.agent.pending, null);
  assert.throws(() => training.createTraining({ maxMoves: 0 }), RangeError);
});

test("rejects illegal or mismatched actions", () => {
  const state = training.createTraining();
  const begin = state.agent.begin.bind(state.agent);
  state.agent.begin = (...args) => { const action = begin(...args); action.afterstate[0][0] += 99; return action; };
  assert.throws(() => training.trainEpisode(state), /afterstate/);
  assert.equal(state.episodes.length, 0);
  const invalid = training.createTraining();
  const select = invalid.agent.begin.bind(invalid.agent);
  invalid.agent.begin = (...args) => { const action = select(...args); action.direction = 9; return action; };
  assert.throws(() => training.trainEpisode(invalid), /Direction/);
  assert.equal(invalid.episodes.length, 0);
});

test("checkpoint restores exact weights, RNG, stats, and uninterrupted trajectory", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "td-test-"));
  try {
    const full = training.createTraining({ seed: 42, epsilon: 0.2 });
    const split = training.createTraining({ seed: 42, epsilon: 0.2 });
    for (let i = 0; i < 6; i++) training.trainEpisode(full);
    for (let i = 0; i < 3; i++) training.trainEpisode(split);
    const filename = path.join(dir, "checkpoint.json");
    training.saveCheckpoint(split, filename);
    const resumed = training.loadCheckpoint(filename);
    assert.deepEqual(resumed.agent.weights, split.agent.weights);
    assert.equal(resumed.rng.getState(), split.rng.getState());
    assert.deepEqual(resumed.episodes, split.episodes);
    for (let i = 0; i < 3; i++) training.trainEpisode(resumed);
    assert.deepEqual(resumed.agent.weights, full.agent.weights);
    assert.deepEqual(resumed.episodes, full.episodes);
    assert.equal(resumed.rng.getState(), full.rng.getState());
    const data = JSON.parse(fs.readFileSync(filename, "utf8"));
    data.weights = data.weights.slice(4);
    fs.writeFileSync(filename, JSON.stringify(data));
    assert.throws(() => training.loadCheckpoint(filename), /weights/);
    delete data.weights;
    fs.writeFileSync(filename, JSON.stringify(data));
    assert.throws(() => training.loadCheckpoint(filename), /checkpoint/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("training does not load Expectimax", () => {
  const modulePath = require.resolve("../js/ai_agent");
  delete require.cache[modulePath];
  const state = training.createTraining({ maxMoves: 2 });
  training.trainEpisode(state);
  assert.equal(require.cache[modulePath], undefined);
});
