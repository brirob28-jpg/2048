"use strict";
const sim = require("./board_simulator");
const { LearningAgent } = require("./learning_agent");

function evaluateGame(kind, weights, seed, maxMoves) {
  const spawnRng = sim.seededRandom(seed);
  const actionRng = sim.seededRandom((seed ^ 0x9e3779b9) >>> 0);
  const agent = kind === "random" ? null : new LearningAgent({ rng: actionRng });
  if (agent && weights) agent.weights.set(weights);
  let board = sim.createGame(4, spawnRng), score = 0, moves = 0;
  let status = "completed", error = "";
  while (!sim.isGameOver(board)) {
    if (moves >= maxMoves) { status = "truncated"; break; }
    let direction;
    if (agent) {
      let action;
      try { action = agent.selectAction(board, { epsilon: 0 }); }
      catch (e) {
        if (e instanceof RangeError && /Tile rank exceeds supported maximum/.test(e.message)) {
          status = "unsupported_tile"; error = e.message; break;
        }
        throw e;
      }
      if (!action) throw new Error("Agent returned no move for a nonterminal board");
      direction = action.direction;
    } else {
      const legal = sim.legalMoves(board);
      direction = legal[Math.floor(actionRng() * legal.length)];
    }
    const step = sim.step(board, direction, spawnRng);
    if (!step.moved || !step.spawned) throw new Error("Evaluation selected an illegal move");
    board = step.board;
    score += step.scoreGained;
    moves++;
  }
  return { seed, score, moves, maxTile: Math.max(...board.flat()), status, error };
}

function summarize(name, games) {
  const completed = games.filter(game => game.status === "completed");
  const scores = completed.map(game => game.score).sort((a, b) => a - b);
  const n = scores.length;
  const mean = n ? scores.reduce((a, b) => a + b, 0) / n : null;
  const median = !n ? null : n % 2 ? scores[(n - 1) / 2] : (scores[n / 2 - 1] + scores[n / 2]) / 2;
  const sd = n ? Math.sqrt(scores.reduce((sum, score) => sum + (score - mean) ** 2, 0) / n) : null;
  const row = { model: name, games: games.length, completed: n,
    meanScore: mean, medianScore: median, scoreStdDev: sd,
    minScore: n ? scores[0] : null, maxScore: n ? scores[n - 1] : null,
    meanMoves: n ? completed.reduce((sum, game) => sum + game.moves, 0) / n : null,
    highestTile: games.length ? Math.max(...games.map(game => game.maxTile)) : null };
  for (const tile of [128, 256, 512, 1024, 2048]) {
    row["pct" + tile] = n ? 100 * completed.filter(game => game.maxTile >= tile).length / n : null;
  }
  row.truncated = games.filter(game => game.status === "truncated").length;
  row.unsupportedTile = games.filter(game => game.status === "unsupported_tile").length;
  return row;
}

function csv(rows, columns) {
  function cell(value) {
    if (value === null || value === undefined) return "";
    let text = String(value);
    // Prevent Excel from interpreting untrusted model paths as formulas.
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return [columns.map(cell).join(","), ...rows.map(row => columns.map(key => cell(row[key])).join(","))].join("\r\n") + "\r\n";
}

module.exports = { evaluateGame, summarize, csv };
