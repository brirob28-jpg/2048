"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const sim = require("./board_simulator");
const { LearningAgent, PARAMETER_COUNT } = require("./learning_agent");

const FORMAT = "2048-afterstate-td-checkpoint";
const MODEL = "edge-row-corner-square-d4-base16-f64-v1";
const DEFAULTS = { alpha: 0.05, gamma: 1, epsilon: 0.1, seed: 12345, maxMoves: 100000 };

function validateConfig(c) {
  for (const key of ["alpha", "gamma", "epsilon"]) {
    if (!Number.isFinite(c[key]) || c[key] < 0 || c[key] > 1) throw new RangeError(key + " must be between 0 and 1");
  }
  if (!Number.isInteger(c.seed) || c.seed < 0 || c.seed > 0xffffffff) throw new RangeError("seed must be a uint32");
  if (!Number.isSafeInteger(c.maxMoves) || c.maxMoves < 1) throw new RangeError("maxMoves must be a positive integer");
}

function createTraining(config = {}) {
  config = { ...DEFAULTS, ...config };
  validateConfig(config);
  const rng = sim.seededRandom(config.seed);
  return { config, rng, agent: new LearningAgent({ alpha: config.alpha, gamma: config.gamma, rng }), episodes: [] };
}

function boardsEqual(a, b) {
  return Array.isArray(b) && a.length === b.length && a.every((column, x) =>
    Array.isArray(b[x]) && column.length === b[x].length && column.every((v, y) => v === b[x][y]));
}

function runEpisode(agent, rng, epsilon, maxMoves, episodeNumber) {
  if (!Number.isSafeInteger(maxMoves) || maxMoves < 1) throw new RangeError("maxMoves must be a positive integer");
  let board = sim.createGame(4, rng);
  let action = agent.begin(board, { epsilon });
  let score = 0, moves = 0;
  if (!action) throw new Error("Initial board unexpectedly has no legal moves");
  while (true) {
    const move = sim.simulateMove(board, action.direction);
    if (!move.moved || move.scoreGained !== action.reward || !boardsEqual(move.board, action.afterstate)) {
      throw new Error("Selected action does not match its legal simulated afterstate and reward");
    }
    score += move.scoreGained;
    moves++;
    const spawn = sim.spawnTile(move.board, rng);
    if (!spawn.spawned) throw new Error("Legal move did not leave a spawn cell");
    board = spawn.board;
    const result = agent.observe(board, { epsilon });
    if (result.terminal !== (result.nextAction === null)) throw new Error("Inconsistent terminal observation");
    if (result.terminal) {
      if (!sim.isGameOver(board)) throw new Error("Agent incorrectly reported terminal state");
      break;
    }
    if (!result.nextAction) throw new Error("Agent did not return the next action");
    if (moves >= maxMoves) {
      agent.discardEpisode();
      return { episode: episodeNumber, score, maxTile: Math.max(...board.flat()), moves, truncated: true };
    }
    // Execute precisely the action used by observe's on-policy TD target.
    action = result.nextAction;
  }
  return { episode: episodeNumber, score, maxTile: Math.max(...board.flat()), moves, truncated: false };
}

function trainEpisode(state) {
  const record = runEpisode(state.agent, state.rng, state.config.epsilon, state.config.maxMoves, state.episodes.length + 1);
  state.episodes.push(record);
  return record;
}

function weightBytes(weights) {
  const buffer = Buffer.alloc(PARAMETER_COUNT * 8);
  for (let i = 0; i < weights.length; i++) {
    if (!Number.isFinite(weights[i])) throw new RangeError("Weights must be finite");
    buffer.writeDoubleLE(weights[i], i * 8);
  }
  return buffer;
}

function atomicWrite(filename, content, options = {}) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const temp = filename + ".tmp-" + process.pid + "-" + crypto.randomBytes(6).toString("hex");
  try {
    fs.writeFileSync(temp, content, { flag: "wx" });
    if (options.exclusive) fs.linkSync(temp, filename);
    else fs.renameSync(temp, filename);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function saveCheckpoint(state, filename, options = {}) {
  if (state.agent.pending) throw new Error("Checkpoints are only supported between episodes");
  const bytes = weightBytes(state.agent.weights);
  const data = { format: FORMAT, version: 1, model: MODEL, weightCount: PARAMETER_COUNT,
    encoding: "float64-le-base64", weights: bytes.toString("base64"),
    weightsSha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    completedEpisodes: state.episodes.length, config: state.config,
    rng: { algorithm: "mulberry32", state: state.rng.getState() }, episodes: state.episodes };
  atomicWrite(filename, JSON.stringify(data), options);
}

function loadCheckpoint(filename) {
  const data = JSON.parse(fs.readFileSync(filename, "utf8"));
  if (!data || data.format !== FORMAT || data.version !== 1 || data.model !== MODEL ||
      data.weightCount !== PARAMETER_COUNT || data.encoding !== "float64-le-base64" ||
      typeof data.weights !== "string" || !data.rng || data.rng.algorithm !== "mulberry32") {
    throw new Error("Incompatible or malformed checkpoint");
  }
  if (!data.config || !["alpha", "gamma", "epsilon", "seed", "maxMoves"].every(k => Object.hasOwn(data.config, k))) {
    throw new Error("Checkpoint config is incomplete");
  }
  validateConfig(data.config);
  if (!Array.isArray(data.episodes) || data.completedEpisodes !== data.episodes.length ||
      !data.episodes.every((e, i) => e && e.episode === i + 1 && Number.isSafeInteger(e.score) && e.score >= 0 &&
        Number.isSafeInteger(e.maxTile) && e.maxTile >= 2 && Number.isSafeInteger(e.moves) && e.moves > 0 &&
        typeof e.truncated === "boolean")) throw new Error("Invalid checkpoint statistics");
  const bytes = Buffer.from(data.weights, "base64");
  if (bytes.length !== PARAMETER_COUNT * 8 || bytes.toString("base64") !== data.weights ||
      crypto.createHash("sha256").update(bytes).digest("hex") !== data.weightsSha256) {
    throw new Error("Invalid checkpoint weights or checksum");
  }
  const state = createTraining(data.config);
  state.rng.setState(data.rng.state);
  for (let i = 0; i < PARAMETER_COUNT; i++) {
    const weight = bytes.readDoubleLE(i * 8);
    if (!Number.isFinite(weight)) throw new Error("Checkpoint contains non-finite weights");
    state.agent.weights[i] = weight;
  }
  state.episodes = data.episodes;
  return state;
}

function summary(state, windowSize) {
  const records = state.episodes.slice(-windowSize);
  const n = records.length;
  return { episodes: state.episodes.length,
    meanScore: n ? records.reduce((s, r) => s + r.score, 0) / n : 0,
    highestTile: n ? Math.max(...records.map(r => r.maxTile)) : 0,
    meanMoves: n ? records.reduce((s, r) => s + r.moves, 0) / n : 0,
    truncated: records.filter(r => r.truncated).length,
    epsilon: state.config.epsilon, weightsFinite: state.agent.weights.every(Number.isFinite),
    weightsChanged: state.agent.weights.some(w => w !== 0) };
}

module.exports = { DEFAULTS, createTraining, runEpisode, trainEpisode, saveCheckpoint, loadCheckpoint, summary, atomicWrite };
