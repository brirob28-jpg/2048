"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const sim = require("../js/board_simulator");

// Helpers accept readable rows but the simulator uses columns: board[x][y].
const board = rows => rows[0].map((_, x) => rows.map(row => row[x]));
const rows = columns => columns[0].map((_, y) => columns.map(column => column[y]));
const zeros = [0, 0, 0, 0];

test("moves and merges in every direction with correct scores", () => {
  const b = board([[2, 2, 0, 0], [2, 2, 0, 0], zeros, zeros]);
  const expected = [
    [[4, 4, 0, 0], zeros, zeros, zeros],
    [[0, 0, 0, 4], [0, 0, 0, 4], zeros, zeros],
    [zeros, zeros, zeros, [4, 4, 0, 0]],
    [[4, 0, 0, 0], [4, 0, 0, 0], zeros, zeros]
  ];
  for (let d = 0; d < 4; d++) {
    const result = sim.simulateMove(b, d);
    assert.deepEqual(rows(result.board), expected[d]);
    assert.equal(result.scoreGained, 8);
    assert.equal(result.moved, true);
  }
});

test("simultaneous merges and one merge per tile", () => {
  const b = board([[2, 2, 2, 2], [4, 4, 8, 0], [2, 2, 4, 4], zeros]);
  const result = sim.simulateMove(b, 3);
  assert.deepEqual(rows(result.board), [[4, 4, 0, 0], [8, 8, 0, 0], [4, 8, 0, 0], zeros]);
  assert.equal(result.scoreGained, 28);
});

test("invalid moves do not spawn or consume randomness, and inputs stay unchanged", () => {
  const b = board([[2, 0, 0, 0], zeros, zeros, zeros]);
  const original = structuredClone(b);
  const result = sim.step(b, 3, () => { throw new Error("unexpected random draw"); });
  assert.equal(result.moved, false);
  assert.equal(result.spawned, false);
  assert.equal(result.scoreGained, 0);
  assert.deepEqual(result.board, b);
  assert.notEqual(result.board, b);
  sim.simulateMove(b, 1);
  sim.spawnTile(b, () => 0);
  sim.step(b, 1, () => 0);
  assert.deepEqual(b, original);
  assert.throws(() => sim.simulateMove(b, 4), RangeError);
});

test("legal moves and game over", () => {
  const stuck = board([[2, 4, 2, 4], [4, 2, 4, 2], [2, 4, 2, 4], [4, 2, 4, 2]]);
  assert.deepEqual(sim.legalMoves(stuck), []);
  assert.equal(sim.isGameOver(stuck), true);
  const mergeable = structuredClone(stuck);
  mergeable[1][0] = 2;
  assert.deepEqual(sim.legalMoves(mergeable), [0, 1, 2, 3]);
  assert.equal(sim.isGameOver(mergeable), false);
  assert.deepEqual(sim.legalMoves(board([[2, 0, 0, 0], zeros, zeros, zeros])), [1, 2]);
});

test("spawning selects each empty cell and respects the 90 percent threshold", () => {
  const b = board([[0, 2, 0, 4], [8, 16, 32, 64], [0, 128, 256, 512], [1024, 2048, 4096, 8192]]);
  const cells = [[0, 0], [0, 2], [2, 0]]; // x-major enumeration
  cells.forEach(([x, y], index) => {
    const draws = [0.899999, (index + 0.5) / cells.length];
    const result = sim.spawnTile(b, () => draws.shift());
    assert.deepEqual(result.tile, { x, y, value: 2 });
    assert.equal(result.board[x][y], 2);
  });
  const draws = [0.9, 0];
  assert.equal(sim.spawnTile(b, () => draws.shift()).tile.value, 4);
  const full = board([[2, 4], [4, 2]]);
  assert.equal(sim.spawnTile(full, () => { throw Error("unexpected draw"); }).spawned, false);
});

test("initialization, legal step, and seeded reproducibility", () => {
  const a = sim.seededRandom(42), b = sim.seededRandom(42), c = sim.seededRandom(43);
  const seqA = Array.from({ length: 20 }, () => a());
  assert.deepEqual(seqA, Array.from({ length: 20 }, () => b()));
  assert.notDeepEqual(seqA, Array.from({ length: 20 }, () => c()));
  assert.ok(seqA.every(n => n >= 0 && n < 1));
  const initial = sim.createGame(4, sim.seededRandom(7));
  assert.deepEqual(initial, sim.createGame(4, sim.seededRandom(7)));
  assert.equal(initial.flat().filter(Boolean).length, 2);
  assert.ok(initial.flat().every(n => n === 0 || n === 2 || n === 4));
  const moved = sim.step(board([[2, 2, 0, 0], zeros, zeros, zeros]), 3, () => 0);
  assert.equal(moved.scoreGained, 4);
  assert.equal(moved.spawned, true);
  assert.deepEqual(moved.tile, { x: 0, y: 1, value: 2 });
  assert.throws(() => sim.createGame(1), RangeError);
});

// Load the original browser scripts without their UI. Intercept addRandomTile at the
// exact point after movement, so comparisons see the live game's pre-spawn board.
const context = vm.createContext({});
for (const name of ["tile.js", "grid.js", "game_manager.js"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8"), context, { filename: name });
}
function liveMove(input, direction) {
  const game = Object.create(context.GameManager.prototype);
  game.size = input.length;
  game.grid = new context.Grid(game.size);
  for (let x = 0; x < game.size; x++) for (let y = 0; y < game.size; y++) {
    if (input[x][y]) game.grid.insertTile(new context.Tile({ x, y }, input[x][y]));
  }
  game.score = 0;
  game.over = false;
  game.won = false;
  game.keepPlaying = true;
  let spawnCalls = 0;
  game.addRandomTile = function () { spawnCalls++; };
  game.actuate = function () {};
  game.move(direction);
  return { board: Array.from(sim.fromGrid(game.grid), column => Array.from(column)),
    scoreGained: game.score, moved: spawnCalls === 1 };
}

test("afterstates match actual GameManager on representative and randomized boards", () => {
  const cases = [
    board([[2, 2, 2, 2], [4, 4, 8, 8], zeros, zeros]),
    board([[2, 4, 8, 16], [32, 64, 128, 256], [512, 1024, 2048, 4096], [4, 8, 16, 32]]),
    board([[2, 0, 2, 2], [0, 4, 0, 4], [8, 8, 8, 0], [0, 0, 0, 0]])
  ];
  const rng = sim.seededRandom(8192);
  for (let n = 0; n < 1000; n++) {
    cases.push(Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => {
      const rank = Math.floor(rng() * 8);
      return rank === 0 ? 0 : 2 ** rank;
    })));
  }
  for (const [index, input] of cases.entries()) for (let direction = 0; direction < 4; direction++) {
    assert.deepEqual(sim.simulateMove(input, direction), liveMove(input, direction), `case ${index}, direction ${direction}`);
  }
});
