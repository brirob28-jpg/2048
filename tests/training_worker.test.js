"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const training = require("../js/training");
const source = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");

function worker() {
  const tasks = [], messages = [];
  const context = vm.createContext({ console }); context.self = context;
  context.setTimeout = fn => tasks.push(fn);
  context.postMessage = data => messages.push(data);
  context.importScripts = (...names) => names.forEach(name => vm.runInContext(source(name), context));
  vm.runInContext(source("training_worker.js"), context);
  return { context, tasks, messages, send: data => context.onmessage({ data }),
    drain() { let limit = 100000; while (tasks.length && limit--) tasks.shift()(); assert.ok(limit > 0); } };
}

test("seeded worker produces the exact same weights and statistics as CLI training", () => {
  const expected = training.createTraining({ seed: 873 });
  training.trainEpisode(expected); training.trainEpisode(expected);
  const w = worker(), weights = new Float64Array(expected.agent.weights.length);
  w.send({ type: "start", batchSize: 2, games: 0, recentScores: [], rngState: 873, weights: weights.buffer });
  w.drain();
  const result = w.messages.at(-1);
  assert.equal(result.type, "complete"); assert.equal(result.games, 2);
  assert.deepEqual(Array.from(new Float64Array(result.weights)), Array.from(expected.agent.weights));
  assert.deepEqual(Array.from(result.recentScores), expected.episodes.map(e => e.score));
  assert.equal(result.rngState, expected.rng.getState());
  training.trainEpisode(expected);
  const next = worker();
  next.send({ type: "start", batchSize: 1, games: result.games, recentScores: Array.from(result.recentScores), rngState: result.rngState, weights: result.weights });
  next.drain();
  assert.deepEqual(Array.from(new Float64Array(next.messages.at(-1).weights)), Array.from(expected.agent.weights));
  assert.equal(next.messages.at(-1).rngState, expected.rng.getState());
});

test("worker stop finishes the current episode and returns a resumable snapshot", () => {
  const w = worker(), weights = new Float64Array(131072);
  w.send({ type: "start", batchSize: 20, games: 0, recentScores: [], rngState: 321, weights: weights.buffer });
  w.tasks.shift()();
  w.send({ type: "stop" }); w.drain();
  const result = w.messages.at(-1);
  assert.equal(result.type, "stopped"); assert.ok(result.games > 0 && result.games < 20);
  const expected = training.createTraining({ seed: 321 });
  for (let i = 0; i < result.games; i++) training.trainEpisode(expected);
  assert.deepEqual(Array.from(new Float64Array(result.weights)), Array.from(expected.agent.weights));
  assert.equal(result.rngState, expected.rng.getState());
});
