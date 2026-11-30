"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { loadCheckpoint, atomicWrite } = require("./js/training");
const { evaluateGame, summarize, csv } = require("./js/evaluation");

const help = `Usage: node evaluate.js [options]
  --checkpoint PATH   Checkpoint to compare (repeat for multiple checkpoints)
  --games N           Games per policy (default 20)
  --seed N            First uint32 game seed (default 2025)
  --max-moves N       Per-game safety limit (default 100000)
  --output-dir PATH   Output directory (default evaluation-output)
  --help              Show this help
`;

function main(args) {
  const options = { checkpoints: [] };
  const names = new Set(["checkpoint", "games", "seed", "max-moves", "output-dir"]);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--help") { console.log(help); return; }
    const key = args[i].startsWith("--") ? args[i].slice(2) : "";
    if (!names.has(key) || i + 1 >= args.length || args[i + 1].startsWith("--")) throw new Error("Invalid option: " + args[i] + "\n" + help);
    const value = args[++i];
    if (key === "checkpoint") options.checkpoints.push(value);
    else {
      if (Object.hasOwn(options, key)) throw new Error("Duplicate option: --" + key);
      options[key] = value;
    }
  }
  const games = options.games === undefined ? 20 : Number(options.games);
  const seed = options.seed === undefined ? 2025 : Number(options.seed);
  const maxMoves = options["max-moves"] === undefined ? 100000 : Number(options["max-moves"]);
  if (!Number.isSafeInteger(games) || games < 1 || games > 0x100000000 ||
      !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff ||
      !Number.isSafeInteger(maxMoves) || maxMoves < 1) throw new RangeError("Invalid games, seed, or max-moves");
  const out = options["output-dir"] || "evaluation-output";
  const outputs = ["summary.csv", "games.csv", "summary.json"].map(name => path.resolve(out, name));
  const checkpointPaths = options.checkpoints.map(name => fs.realpathSync(name));
  if (new Set(checkpointPaths).size !== checkpointPaths.length) throw new Error("Duplicate checkpoint");
  for (const output of outputs) {
    const real = fs.existsSync(output) ? fs.realpathSync(output) : output;
    if (checkpointPaths.includes(real)) throw new Error("Output path would overwrite an input checkpoint");
  }
  // Validate every input before running games or writing any output.
  const policies = [{ name: "untrained", kind: "td", weights: null }, { name: "random", kind: "random", weights: null }];
  options.checkpoints.forEach((name, i) => {
    const checkpoint = loadCheckpoint(checkpointPaths[i]);
    policies.push({ name: "checkpoint:" + name, kind: "td", weights: checkpoint.agent.weights });
  });
  const seeds = Array.from({ length: games }, (_, i) => (seed + i) >>> 0);
  const rows = [], summaries = [];
  for (const policy of policies) {
    const records = seeds.map(gameSeed => ({ model: policy.name, ...evaluateGame(policy.kind, policy.weights, gameSeed, maxMoves) }));
    rows.push(...records);
    const result = summarize(policy.name, records);
    summaries.push(result);
    console.log(JSON.stringify(result));
  }
  const summaryColumns = ["model", "games", "completed", "meanScore", "medianScore", "scoreStdDev", "minScore", "maxScore", "meanMoves", "highestTile", "pct128", "pct256", "pct512", "pct1024", "pct2048", "truncated", "unsupportedTile"];
  atomicWrite(outputs[0], csv(summaries, summaryColumns));
  atomicWrite(outputs[1], csv(rows, ["model", "seed", "score", "moves", "maxTile", "status", "error"]));
  atomicWrite(outputs[2], JSON.stringify({ version: 1, config: { games, seed, maxMoves, seeds,
    spawnRng: "mulberry32(game seed)", actionRng: "mulberry32(game seed XOR 0x9e3779b9)",
    metrics: "completed games only; highestTile includes all games; standard deviation uses population denominator" }, summaries }, null, 2));
}
if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error("Evaluation failed:", error.message); process.exitCode = 1; }
}
module.exports = { main };
