"use strict";
importScripts("board_simulator.js", "learning_agent.js", "browser_training.js");

let session = null, target = 0, stopping = false, active = false, rng;
function report(type) {
  const weights = session.copyWeights();
  self.postMessage({ type, games: session.games, recentScores: session.recentScores.slice(),
    rngState: rng.getState(), weights: weights.buffer }, [weights.buffer]);
}
function work() {
  if (!active) return;
  try {
    for (let i = 0; i < 40; i++) {
      if ((stopping && !session.current) || session.games >= target) {
        active = false;
        report(stopping ? "stopped" : "complete");
        return;
      }
      const completed = session.step();
      if (completed && session.games % 10 === 0 && session.games < target && !stopping) report("progress");
    }
    setTimeout(work, 0);
  } catch (error) {
    active = false;
    self.postMessage({ type: "error", message: error.message });
  }
}
self.onmessage = function (event) {
  const msg = event.data;
  if (msg.type === "stop") { stopping = true; return; }
  if (msg.type !== "start" || active) return;
  try {
    if (!Number.isSafeInteger(msg.batchSize) || msg.batchSize < 1 ||
        !Number.isSafeInteger(msg.games) || msg.games < 0 ||
        !Array.isArray(msg.recentScores) || msg.recentScores.length > 20 ||
        msg.recentScores.some(score => !Number.isFinite(score) || score < 0)) throw new Error("Invalid worker settings");
    rng = BoardSimulator.seededRandom(0);
    rng.setState(msg.rngState);
    session = new BrowserTraining.Session({ rng });
    const weights = new Float64Array(msg.weights);
    if (weights.length !== session.agent.weights.length || !weights.every(Number.isFinite)) throw new Error("Invalid worker weights");
    session.agent.weights.set(weights);
    session.games = msg.games;
    session.recentScores = msg.recentScores.slice();
    target = session.games + msg.batchSize;
    if (!Number.isSafeInteger(target)) throw new Error("Invalid training target");
    stopping = false;
    active = true;
    setTimeout(work, 0);
  } catch (error) { self.postMessage({ type: "error", message: error.message }); }
};
