"use strict";
const fs = require("node:fs");
const crypto = require("node:crypto");
const { loadCheckpoint, atomicWrite } = require("./js/training");
const { PARAMETER_COUNT } = require("./js/learning_agent");

function exportModel(checkpoint, output) {
  const state = loadCheckpoint(checkpoint);
  const bytes = Buffer.alloc(PARAMETER_COUNT * 8);
  state.agent.weights.forEach((weight, i) => bytes.writeDoubleLE(weight, i * 8));
  const completed = state.episodes.filter(episode => !episode.truncated);
  const recent = completed.slice(-20);
  const model = { format: "2048-browser-model", version: 1, model: "edge-row-corner-square-d4-base16-f64-v1",
    weightCount: PARAMETER_COUNT, encoding: "float64-le-base64", weights: bytes.toString("base64"),
    weightsSha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    completedEpisodes: state.episodes.length,
    training: { totalGames: completed.length, alpha: state.config.alpha, gamma: state.config.gamma,
      epsilon: state.config.epsilon, recentAverageScore: recent.length ? recent.reduce((sum, e) => sum + e.score, 0) / recent.length : null } };
  atomicWrite(output, JSON.stringify(model));
}

if (require.main === module) {
  if (process.argv.length !== 4) { console.error("Usage: node export_model.js CHECKPOINT OUTPUT_MODEL"); process.exitCode = 1; }
  else try { exportModel(process.argv[2], process.argv[3]); console.log("Exported browser model to " + process.argv[3]); }
  catch (error) { console.error("Export failed:", error.message); process.exitCode = 1; }
}
module.exports = { exportModel };
