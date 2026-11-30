"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const sim = require("../js/board_simulator");
const training = require("../js/training");
const { evaluateGame, summarize, csv } = require("../js/evaluation");
const root = path.join(__dirname, "..");
const run = (script, args) => execFileSync(process.execPath, [path.join(root, script), ...args], { encoding: "utf8" });

test("numbered snapshots are exclusive and can be resumed without changing older snapshots", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "td-snapshot-"));
  try {
    run("train.js", ["--episodes", "2", "--checkpoint-interval", "1", "--snapshots", "--output-dir", dir]);
    const first = path.join(dir, "checkpoint-000001.json");
    const second = path.join(dir, "checkpoint-000002.json");
    const originalFirst = fs.readFileSync(first), originalSecond = fs.readFileSync(second);
    assert.equal(training.loadCheckpoint(first).episodes.length, 1);
    run("train.js", ["--resume", first, "--episodes", "2", "--checkpoint-interval", "1", "--snapshots", "--output-dir", dir]);
    assert.deepEqual(fs.readFileSync(first), originalFirst);
    assert.deepEqual(fs.readFileSync(second), originalSecond);
    assert.equal(training.loadCheckpoint(path.join(dir, "checkpoint-000003.json")).episodes.length, 3);
    assert.equal(training.loadCheckpoint(path.join(dir, "checkpoint.json")).episodes.length, 3);
    const without = path.join(dir, "no-snapshots");
    run("train.js", ["--episodes", "1", "--checkpoint-interval", "1", "--output-dir", without]);
    assert.deepEqual(fs.readdirSync(without).sort(), ["checkpoint.json", "results.json"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("statistics use completed games with explicit incomplete counts", () => {
  const records = [
    { score: 10, moves: 4, maxTile: 128, status: "completed" },
    { score: 20, moves: 6, maxTile: 256, status: "completed" },
    { score: 1000, moves: 2, maxTile: 512, status: "truncated" },
    { score: 5000, moves: 8, maxTile: 65536, status: "unsupported_tile" }
  ];
  const result = summarize("agent", records);
  assert.equal(result.games, 4); assert.equal(result.completed, 2);
  assert.equal(result.meanScore, 15); assert.equal(result.medianScore, 15);
  assert.equal(result.scoreStdDev, 5); assert.equal(result.minScore, 10); assert.equal(result.maxScore, 20);
  assert.equal(result.meanMoves, 5); assert.equal(result.highestTile, 65536);
  assert.equal(result.pct128, 100); assert.equal(result.pct256, 50); assert.equal(result.pct512, 0);
  assert.equal(result.truncated, 1); assert.equal(result.unsupportedTile, 1);
  assert.equal(summarize("none", records.slice(2)).meanScore, null);
  assert.match(csv([{ model: '=SUM("x")', score: 1 }], ["model", "score"]), /"'=SUM\(""x""\)"/);
});

test("random baseline uses legal moves, separate streams, and reports truncation and unsupported tiles", () => {
  const originalStep = sim.step;
  let calls = 0;
  sim.step = (board, direction, rng) => {
    assert.ok(sim.legalMoves(board).includes(direction)); calls++;
    return originalStep(board, direction, rng);
  };
  try {
    const first = evaluateGame("random", null, 12, 4);
    assert.deepEqual(first, evaluateGame("random", null, 12, 4));
    assert.equal(first.status, "truncated"); assert.equal(calls, 8);
  } finally { sim.step = originalStep; }
  const create = sim.createGame;
  sim.createGame = () => [[65536, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  try {
    const result = evaluateGame("td", null, 1, 20);
    assert.equal(result.status, "unsupported_tile");
    assert.match(result.error, /rank exceeds/);
  } finally { sim.createGame = create; }
});

test("TD evaluation leaves supplied weights untouched and repeats with the same seed", () => {
  const state = training.createTraining({ seed: 91 });
  training.trainEpisode(state);
  const weights = state.agent.weights;
  const original = weights.slice();
  const first = evaluateGame("td", weights, 789, 1000);
  assert.deepEqual(evaluateGame("td", weights, 789, 1000), first);
  assert.deepEqual(weights, original);
});

test("evaluation output is deterministic and independent of checkpoint order", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "td-evaluation-"));
  try {
    const state = training.createTraining({ seed: 123 });
    const a = path.join(dir, "a.json"), b = path.join(dir, "b.json");
    training.trainEpisode(state); training.saveCheckpoint(state, a);
    training.trainEpisode(state); training.saveCheckpoint(state, b);
    const beforeA = fs.readFileSync(a), beforeB = fs.readFileSync(b);
    const first = path.join(dir, "first"), second = path.join(dir, "second");
    const opts = ["--games", "3", "--seed", "42", "--max-moves", "300"];
    run("evaluate.js", [...opts, "--checkpoint", a, "--checkpoint", b, "--output-dir", first]);
    run("evaluate.js", [...opts, "--checkpoint", b, "--checkpoint", a, "--output-dir", second]);
    const result1 = JSON.parse(fs.readFileSync(path.join(first, "summary.json")));
    const result2 = JSON.parse(fs.readFileSync(path.join(second, "summary.json")));
    assert.deepEqual(result1.config.seeds, [42, 43, 44]);
    const sorted = result => result.summaries.sort((x, y) => x.model.localeCompare(y.model));
    assert.deepEqual(sorted(result1), sorted(result2));
    const lines = dirName => fs.readFileSync(path.join(dirName, "games.csv"), "utf8").trim().split(/\r?\n/);
    assert.deepEqual(lines(first).slice(1).sort(), lines(second).slice(1).sort());
    assert.equal(lines(first).length, 13);
    assert.equal(fs.readFileSync(path.join(first, "summary.csv"), "utf8").trim().split(/\r?\n/).length, 5);
    assert.deepEqual(fs.readFileSync(a), beforeA); assert.deepEqual(fs.readFileSync(b), beforeB);
    const invalid = path.join(dir, "invalid.json"); fs.writeFileSync(invalid, "{}");
    const failed = spawnSync(process.execPath, [path.join(root, "evaluate.js"), "--checkpoint", invalid, "--output-dir", path.join(dir, "bad")]);
    assert.notEqual(failed.status, 0); assert.equal(fs.existsSync(path.join(dir, "bad")), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("disposable CLI workflow trains, resumes, evaluates and exports a browser model", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "td-handoff-"));
  try {
    const output = path.join(dir, "training"), results = path.join(dir, "evaluation");
    run("train.js", ["--episodes", "1", "--checkpoint-interval", "1", "--snapshots", "--output-dir", output]);
    const first = path.join(output, "checkpoint-000001.json"), latest = path.join(output, "checkpoint.json");
    run("train.js", ["--resume", latest, "--episodes", "1", "--checkpoint-interval", "1", "--snapshots", "--output-dir", output]);
    const second = path.join(output, "checkpoint-000002.json");
    run("evaluate.js", ["--checkpoint", first, "--checkpoint", second, "--games", "2", "--output-dir", results]);
    const summary = JSON.parse(fs.readFileSync(path.join(results, "summary.json"), "utf8"));
    assert.equal(summary.summaries.length, 4);
    const browserPath = path.join(dir, "browser-model.json");
    run("export_model.js", [second, browserPath]);
    const browserData = JSON.parse(fs.readFileSync(browserPath, "utf8"));
    const browserModel = await require("../js/browser_model").load(browserData, { crypto: require("node:crypto").webcrypto });
    assert.deepEqual(browserModel.copyWeights(), training.loadCheckpoint(second).agent.weights);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
