"use strict";

const path = require("node:path");
const { createTraining, trainEpisode, saveCheckpoint, loadCheckpoint, summary, atomicWrite } = require("./js/training");

const help = `Usage: node train.js [options]
  --episodes N             Additional episodes to run (default 20)
  --alpha N                Learning rate (default 0.05)
  --gamma N                Discount factor (default 1)
  --epsilon N              Constant exploration probability (default 0.1)
  --seed N                 Unsigned 32-bit seed (default 12345)
  --max-moves N            Per-episode safety limit (default 100000)
  --checkpoint-interval N  Save and report every N episodes (default 10)
  --snapshots              Retain numbered checkpoints at each interval (default off)
  --output-dir PATH        Directory for checkpoint.json and results.json (default training-output)
  --resume PATH            Load checkpoint; training hyperparameters come from it
  --help                   Show this help
`;

function main(args) {
  const names = new Set(["episodes", "alpha", "gamma", "epsilon", "seed", "max-moves", "checkpoint-interval", "output-dir", "resume"]);
  const options = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--help") { console.log(help); return; }
    if (args[i] === "--snapshots") {
      if (options.snapshots) throw new Error("Duplicate option: --snapshots");
      options.snapshots = true;
      continue;
    }
    if (!args[i].startsWith("--") || !names.has(args[i].slice(2)) || i + 1 >= args.length || args[i + 1].startsWith("--")) {
      throw new Error("Invalid option: " + args[i] + "\n" + help);
    }
    const key = args[i].slice(2);
    if (Object.hasOwn(options, key)) throw new Error("Duplicate option: --" + key);
    options[key] = args[++i];
  }
  const numeric = (key, fallback) => options[key] === undefined ? fallback : Number(options[key]);
  const episodes = numeric("episodes", 20), interval = numeric("checkpoint-interval", 10);
  if (!Number.isSafeInteger(episodes) || episodes < 1 || !Number.isSafeInteger(interval) || interval < 1) {
    throw new RangeError("episodes and checkpoint-interval must be positive integers");
  }
  const configKeys = ["alpha", "gamma", "epsilon", "seed", "max-moves"];
  if (options.resume && configKeys.some(k => Object.hasOwn(options, k))) {
    throw new Error("Resuming uses checkpoint hyperparameters; do not override them");
  }
  const config = {};
  for (const key of configKeys) if (Object.hasOwn(options, key)) config[key === "max-moves" ? "maxMoves" : key] = numeric(key);
  const state = options.resume ? loadCheckpoint(options.resume) : createTraining(config);
  const out = options["output-dir"] || "training-output";
  const checkpoint = path.join(out, "checkpoint.json");
  const results = path.join(out, "results.json");
  function save() {
    saveCheckpoint(state, checkpoint);
    if (options.snapshots && state.episodes.length % interval === 0) {
      const snapshot = path.join(out, "checkpoint-" + String(state.episodes.length).padStart(6, "0") + ".json");
      try { saveCheckpoint(state, snapshot, { exclusive: true }); }
      catch (error) {
        if (error.code !== "EEXIST") throw error;
        console.log("Existing snapshot preserved: " + snapshot);
      }
    }
    atomicWrite(results, JSON.stringify({ config: state.config, episodes: state.episodes }, null, 2));
    console.log(JSON.stringify(summary(state, interval)));
  }
  for (let i = 0; i < episodes; i++) {
    trainEpisode(state);
    if (state.episodes.length % interval === 0 || i === episodes - 1) save();
  }
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error("Training failed:", error.message); process.exitCode = 1; }
}

module.exports = { main };
