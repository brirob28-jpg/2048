"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { LearningAgent, features, patternIndex, rank, TABLE_SIZE, PARAMETER_COUNT } = require("../js/learning_agent");
const sim = require("../js/board_simulator");
const board = rows => rows[0].map((_, x) => rows.map(row => row[x]));
const empty = () => Array.from({ length: 4 }, () => [0, 0, 0, 0]);

test("rank, indexing, patterns, limits and parameter count", () => {
  assert.equal(rank(0), 0);
  assert.equal(rank(32768), 15);
  assert.equal(patternIndex([2, 4, 8, 16]), 1 + 2 * 16 + 3 * 256 + 4 * 4096);
  assert.throws(() => rank(65536), RangeError);
  assert.throws(() => rank(3), RangeError);
  const b = empty(); b[0][0] = 2; b[1][0] = 4; b[2][0] = 8; b[3][0] = 16;
  assert.equal(features(b)[0], patternIndex([2, 4, 8, 16]));
  assert.equal(features(b)[8], TABLE_SIZE + patternIndex([2, 4, 0, 0]));
  assert.equal(features(b).length, 16);
  assert.equal(PARAMETER_COUNT, 131072);
  b[3][3] = 65536;
  assert.throws(() => features(b), RangeError);
});

test("symmetries preserve feature multisets and value", () => {
  const b = board([[2, 4, 8, 16], [32, 64, 128, 256], [512, 1024, 2048, 4096], [8192, 16384, 32768, 0]]);
  const rotate = input => Array.from({ length: 4 }, (_, x) => Array.from({ length: 4 }, (_, y) => input[y][3 - x]));
  const reflect = input => input.slice().reverse();
  const expected = features(b).slice().sort((a, b) => a - b);
  let current = b;
  const agent = new LearningAgent();
  for (const i of features(b)) agent.weights[i] = (i % 17) / 10;
  for (let i = 0; i < 4; i++) {
    for (const variant of [current, reflect(current)]) {
      assert.deepEqual(features(variant).slice().sort((a, b) => a - b), expected);
      assert.ok(Math.abs(agent.value(variant) - agent.value(b)) < 1e-12);
    }
    current = rotate(current);
  }
});

test("known weights include repeated activations", () => {
  const agent = new LearningAgent();
  agent.weights[0] = 2;
  agent.weights[TABLE_SIZE] = 3;
  assert.equal(agent.value(empty()), 8 * 2 + 8 * 3);
});

function simpleTransition(alpha = 0.5) {
  const agent = new LearningAgent({ alpha, rng: () => 0 });
  const start = empty(); start[0][0] = 2;
  const action = agent.begin(start);
  assert.equal(action.direction, 1);
  const spawned = sim.copyBoard(action.afterstate); spawned[0][0] = 2;
  return { agent, action, spawned };
}

test("hand-calculated TD update uses actual repeated gradient counts", () => {
  const { agent, action, spawned } = simpleTransition();
  const active = features(action.afterstate);
  const counts = new Map();
  for (const i of active) counts.set(i, (counts.get(i) || 0) + 1);
  assert.ok([...counts.values()].some(n => n > 1));
  const norm = [...counts.values()].reduce((sum, n) => sum + n * n, 0);
  const result = agent.observe(spawned);
  assert.equal(result.currentValue, 0);
  assert.equal(result.nextAction.reward, 4);
  assert.equal(result.target, 4);
  assert.equal(result.delta, 4);
  for (const [index, count] of counts) assert.equal(agent.weights[index], 0.5 * 4 * count / norm);
  assert.ok(Math.abs(agent.value(action.afterstate) - 2) < 1e-12);
  assert.deepEqual(agent.pending, result.nextAction.afterstate);
});

test("nonterminal target includes next reward and discounted next value once", () => {
  const agent = new LearningAgent({ alpha: 0, gamma: 0.5, rng: () => 0 });
  agent.weights.fill(1);
  const start = empty(); start[0][0] = 2;
  const action = agent.begin(start);
  const spawned = sim.copyBoard(action.afterstate); spawned[0][0] = 2;
  const result = agent.observe(spawned);
  assert.equal(result.currentValue, 16);
  assert.equal(result.nextAction.reward, 4);
  assert.equal(result.target, 4 + 0.5 * 16);
  assert.equal(result.delta, -4);
});

test("zero learning rate and rejected unrelated transitions do not change weights", () => {
  const { agent, spawned } = simpleTransition(0);
  assert.throws(() => agent.begin(spawned), /pending/);
  assert.throws(() => agent.observe(empty()), /spawn/);
  assert.ok(agent.weights.every(w => w === 0));
  assert.equal(agent.observe(spawned).delta, 4);
  assert.ok(agent.weights.every(w => w === 0));
});

test("terminal update uses zero target and clears pending state", () => {
  // The only legal move merges the two 2s; a 2 spawn restores a stuck board.
  const b = board([[2, 2, 8, 16], [32, 64, 128, 256], [512, 1024, 2048, 4096], [8192, 16384, 32768, 4]]);
  const agent = new LearningAgent({ alpha: 0.5, rng: () => 0 });
  agent.weights.fill(1);
  const action = agent.begin(b);
  const after = action.afterstate;
  const spawned = sim.copyBoard(after);
  let emptyCell;
  for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) if (!spawned[x][y]) emptyCell = [x, y];
  spawned[emptyCell[0]][emptyCell[1]] = 2;
  assert.equal(sim.isGameOver(spawned), true);
  const result = agent.observe(spawned);
  assert.equal(result.currentValue, 16);
  assert.equal(result.target, 0);
  assert.equal(result.delta, -16);
  assert.equal(result.terminal, true);
  assert.equal(agent.pending, null);
  assert.ok(Math.abs(agent.value(after) - 8) < 1e-12);
  assert.throws(() => agent.observe(spawned), /No training transition/);
});

test("selection is legal, greedy, exploratory, and reproducible", () => {
  const b = board([[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  const greedy = new LearningAgent({ rng: () => 0 });
  assert.equal(greedy.selectAction(b).direction, 1);
  assert.equal(greedy.selectAction(b).reward, 4);
  const draws = [0, 0.4];
  const exploratory = new LearningAgent({ rng: () => draws.shift() });
  assert.equal(exploratory.selectAction(b, { epsilon: 1 }).direction, 2);
  const a = new LearningAgent({ rng: sim.seededRandom(77) });
  const c = new LearningAgent({ rng: sim.seededRandom(77) });
  assert.deepEqual(Array.from({ length: 20 }, () => a.selectAction(b).direction), Array.from({ length: 20 }, () => c.selectAction(b).direction));
  const stuck = board([[2, 4, 2, 4], [4, 2, 4, 2], [2, 4, 2, 4], [4, 2, 4, 2]]);
  assert.equal(greedy.selectAction(stuck), null);
});

test("evaluation does not update weights or pending state and never imports Expectimax", () => {
  const { agent, spawned } = simpleTransition();
  const before = agent.weights.slice();
  const pending = sim.copyBoard(agent.pending);
  const expectimax = require.resolve("../js/ai_agent");
  delete require.cache[expectimax];
  agent.selectAction(spawned);
  assert.deepEqual(agent.weights, before);
  assert.deepEqual(agent.pending, pending);
  assert.equal(require.cache[expectimax], undefined);
});
