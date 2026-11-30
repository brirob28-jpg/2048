(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./board_simulator"));
  else root.LearningCore = factory(root.BoardSimulator);
})(typeof globalThis !== "undefined" ? globalThis : this, function (simulator) {
"use strict";

// Two four-cell patterns, each evaluated under all eight square symmetries.
// A tile is encoded as log2(value), or 0 for empty. Four base-16 digits
// form a little-endian table index. Ranks above 15 are explicitly rejected.
// Two Float64 tables of 16^4 entries = 131,072 parameters = 1 MiB.
const BASE = 16;
const TABLE_SIZE = BASE ** 4;
const PATTERNS = [
  [[0, 0], [1, 0], [2, 0], [3, 0]],
  [[0, 0], [1, 0], [0, 1], [1, 1]]
];

function rank(value) {
  if (value === 0) return 0;
  if (!Number.isSafeInteger(value) || value < 2 || !Number.isInteger(Math.log2(value))) {
    throw new RangeError("Tiles must be zero or positive powers of two");
  }
  const result = Math.log2(value);
  if (result >= BASE) throw new RangeError("Tile rank exceeds supported maximum 15");
  return result;
}

function patternIndex(values) {
  if (values.length !== 4) throw new RangeError("A pattern must contain four tiles");
  return values.reduce((index, value, i) => index + rank(value) * BASE ** i, 0);
}

function transform(x, y, symmetry) {
  if (symmetry >= 4) x = 3 - x;
  for (let i = 0; i < symmetry % 4; i++) [x, y] = [3 - y, x];
  return [x, y];
}

function features(board) {
  if (!Array.isArray(board) || board.length !== 4 || board.some(c => !Array.isArray(c) || c.length !== 4)) {
    throw new RangeError("Feature boards must be 4 by 4");
  }
  // Validate all cells, including cells not in a particular pattern instance.
  board.forEach(column => column.forEach(rank));
  const active = [];
  PATTERNS.forEach((pattern, table) => {
    for (let symmetry = 0; symmetry < 8; symmetry++) {
      const values = pattern.map(([x, y]) => {
        const [tx, ty] = transform(x, y, symmetry);
        return board[tx][ty];
      });
      active.push(table * TABLE_SIZE + patternIndex(values));
    }
  });
  return active;
}

function finite(value, name) {
  if (!Number.isFinite(value)) throw new RangeError(name + " must be finite");
}

class LearningAgent {
  constructor(options = {}) {
    this.alpha = options.alpha === undefined ? 0.01 : options.alpha;
    this.gamma = options.gamma === undefined ? 1 : options.gamma;
    this.rng = options.rng || Math.random;
    finite(this.alpha, "alpha");
    finite(this.gamma, "gamma");
    if (this.alpha < 0 || this.alpha > 1 || this.gamma < 0 || this.gamma > 1) {
      throw new RangeError("alpha and gamma must be between 0 and 1");
    }
    if (typeof this.rng !== "function") throw new TypeError("rng must be a function");
    this.weights = new Float64Array(2 * TABLE_SIZE);
    this.pending = null;
  }

  value(board) {
    const total = features(board).reduce((sum, index) => sum + this.weights[index], 0);
    finite(total, "value");
    return total;
  }

  random() {
    const value = this.rng();
    if (!(value >= 0 && value < 1)) throw new RangeError("rng must return a value in [0, 1)");
    return value;
  }

  // This method never changes weights or the pending training transition.
  selectAction(board, options = {}) {
    const epsilon = options.epsilon === undefined ? 0 : options.epsilon;
    finite(epsilon, "epsilon");
    if (epsilon < 0 || epsilon > 1) throw new RangeError("epsilon must be between 0 and 1");
    features(board); // Validate even when the board has no legal moves.
    const moves = [];
    for (let direction = 0; direction < 4; direction++) {
      const move = simulator.simulateMove(board, direction);
      if (move.moved) {
        const actionValue = move.scoreGained + this.value(move.board);
        finite(actionValue, "action value");
        moves.push({ direction, afterstate: move.board, reward: move.scoreGained, actionValue });
      }
    }
    if (!moves.length) return null;
    if (epsilon > 0 && this.random() < epsilon) return moves[Math.floor(this.random() * moves.length)];
    const best = Math.max(...moves.map(move => move.actionValue));
    const tied = moves.filter(move => move.actionValue === best);
    return tied.length === 1 ? tied[0] : tied[Math.floor(this.random() * tied.length)];
  }

  // Begin an episode. The chosen afterstate, not a caller-supplied one, is retained.
  begin(board, options = {}) {
    if (this.pending) throw new Error("A training transition is already pending");
    const action = this.selectAction(board, options);
    if (action) this.pending = simulator.copyBoard(action.afterstate);
    return action;
  }

  // Abandon a truncated episode without applying a false terminal update.
  discardEpisode() {
    this.pending = null;
  }

  // Observe exactly one spawn after the pending afterstate, then choose the next
  // on-policy action BEFORE updating. A terminal post-spawn board has target 0.
  observe(board, options = {}) {
    if (!this.pending) throw new Error("No training transition is pending");
    features(board);
    let differences = 0;
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
      if (board[x][y] !== this.pending[x][y]) {
        if (this.pending[x][y] !== 0 || (board[x][y] !== 2 && board[x][y] !== 4)) {
          throw new Error("Observed board must be the pending afterstate plus one spawn");
        }
        differences++;
      }
    }
    if (differences !== 1) throw new Error("Observed board must contain exactly one new spawn");
    const nextAction = this.selectAction(board, options);
    const currentValue = this.value(this.pending);
    const target = nextAction ? nextAction.reward + this.gamma * this.value(nextAction.afterstate) : 0;
    const delta = target - currentValue;
    finite(delta, "TD error");
    const counts = new Map();
    for (const index of features(this.pending)) counts.set(index, (counts.get(index) || 0) + 1);
    let normSquared = 0;
    for (const count of counts.values()) normSquared += count * count;
    // Normalize the true gradient by its squared norm: V(u) changes by alpha*delta.
    // Calculate every update first, so non-finite values cannot partially change a model.
    const updates = [];
    for (const [index, count] of counts) {
      const value = this.weights[index] + this.alpha * delta * count / normSquared;
      finite(value, "updated weight");
      updates.push([index, value]);
    }
    for (const [index, value] of updates) this.weights[index] = value;
    this.pending = nextAction ? simulator.copyBoard(nextAction.afterstate) : null;
    return { delta, target, currentValue, nextAction, terminal: !nextAction };
  }
}

return { LearningAgent, features, patternIndex, rank, TABLE_SIZE, PARAMETER_COUNT: 2 * TABLE_SIZE };
});
