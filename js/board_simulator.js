(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BoardSimulator = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
"use strict";

// Numeric boards use board[x][y], matching Grid.cells[x][y]; empty cells are 0.
// Directions match GameManager: 0 up, 1 right, 2 down, 3 left.
function copyBoard(board) {
  return board.map(function (column) { return column.slice(); });
}

function fromGrid(grid) {
  return grid.cells.map(function (column) {
    return column.map(function (tile) { return tile ? tile.value : 0; });
  });
}

function position(size, direction, line, offset) {
  if (direction === 0) return [line, offset];
  if (direction === 1) return [size - 1 - offset, line];
  if (direction === 2) return [line, size - 1 - offset];
  return [offset, line];
}

function simulateMove(board, direction) {
  if (!Number.isInteger(direction) || direction < 0 || direction > 3) {
    throw new RangeError("Direction must be an integer from 0 to 3");
  }
  var size = board.length;
  var result = copyBoard(board);
  var scoreGained = 0;
  var moved = false;
  for (var line = 0; line < size; line++) {
    var original = [];
    var values = [];
    for (var offset = 0; offset < size; offset++) {
      var p = position(size, direction, line, offset);
      var value = board[p[0]][p[1]];
      original.push(value);
      if (value !== 0) values.push(value);
    }
    var merged = [];
    for (var i = 0; i < values.length; i++) {
      if (values[i] === values[i + 1]) {
        var sum = values[i] * 2;
        merged.push(sum);
        scoreGained += sum;
        i++;
      } else {
        merged.push(values[i]);
      }
    }
    while (merged.length < size) merged.push(0);
    for (var j = 0; j < size; j++) {
      var target = position(size, direction, line, j);
      result[target[0]][target[1]] = merged[j];
      if (merged[j] !== original[j]) moved = true;
    }
  }
  return { board: result, scoreGained: scoreGained, moved: moved };
}

function legalMoves(board) {
  return [0, 1, 2, 3].filter(function (direction) {
    return simulateMove(board, direction).moved;
  });
}

function isGameOver(board) {
  return legalMoves(board).length === 0;
}

// The RNG must return independent values in [0, 1). Neither function mutates its input.
function spawnTile(board, rng) {
  rng = rng || Math.random;
  var empty = [];
  for (var x = 0; x < board.length; x++) {
    for (var y = 0; y < board.length; y++) {
      if (board[x][y] === 0) empty.push([x, y]);
    }
  }
  var result = copyBoard(board);
  if (!empty.length) return { board: result, spawned: false, tile: null };
  // Match GameManager's order: draw the value, then the location.
  var value = rng() < 0.9 ? 2 : 4;
  var cell = empty[Math.floor(rng() * empty.length)];
  result[cell[0]][cell[1]] = value;
  return { board: result, spawned: true, tile: { x: cell[0], y: cell[1], value: value } };
}

function createGame(size, rng) {
  if (!Number.isInteger(size) || size < 2) throw new RangeError("Size must be an integer of at least 2");
  var board = Array.from({ length: size }, function () { return Array(size).fill(0); });
  board = spawnTile(board, rng).board;
  return spawnTile(board, rng).board;
}

function step(board, direction, rng) {
  var move = simulateMove(board, direction);
  var spawn = move.moved ? spawnTile(move.board, rng) : null;
  return { board: spawn ? spawn.board : move.board, scoreGained: move.scoreGained,
    moved: move.moved, spawned: !!(spawn && spawn.spawned), tile: spawn ? spawn.tile : null };
}

// Mulberry32: a compact deterministic generator. The seed is converted to uint32.
function seededRandom(seed) {
  var state = seed >>> 0;
  function random() {
    state = (state + 0x6D2B79F5) >>> 0;
    var t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  random.getState = function () { return state; };
  random.setState = function (value) {
    if (!Number.isInteger(value) || value < 0 || value > 0xFFFFFFFF) {
      throw new RangeError("Random state must be a uint32");
    }
    state = value;
  };
  return random;
}

return { copyBoard: copyBoard, fromGrid: fromGrid, simulateMove: simulateMove,
  legalMoves: legalMoves, isGameOver: isGameOver, spawnTile: spawnTile,
  createGame: createGame, step: step, seededRandom: seededRandom };
});
