(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./learning_agent"), require("./board_simulator"));
  else root.BrowserTraining = factory(root.LearningCore, root.BoardSimulator);
})(typeof globalThis !== "undefined" ? globalThis : this, function (core, sim) {
  "use strict";
  class Session {
    constructor(options = {}) {
      this.rng = options.rng || Math.random;
      this.agent = new core.LearningAgent({ alpha: 0.05, gamma: 1, rng: this.rng });
      this.epsilon = 0.1;
      this.games = 0;
      this.recentScores = [];
      this.current = null;
    }
    // Exactly one on-policy move; an unfinished game remains available after stopping.
    step() {
      if (!this.current) {
        const board = sim.createGame(4, this.rng);
        const action = this.agent.begin(board, { epsilon: this.epsilon });
        if (!action) throw new Error("Initial training board has no legal moves");
        this.current = { board, action, score: 0, moves: 0 };
      }
      const game = this.current;
      const move = sim.simulateMove(game.board, game.action.direction);
      if (!move.moved || move.scoreGained !== game.action.reward ||
          !move.board.every((column, x) => column.every((v, y) => v === game.action.afterstate[x][y]))) {
        throw new Error("Training action does not match simulated afterstate");
      }
      const spawn = sim.spawnTile(move.board, this.rng);
      if (!spawn.spawned) throw new Error("No tile spawned after training move");
      const result = this.agent.observe(spawn.board, { epsilon: this.epsilon });
      game.score += move.scoreGained;
      game.moves++;
      if (result.terminal) {
        if (!sim.isGameOver(spawn.board)) throw new Error("Invalid terminal training board");
        this.games++;
        this.recentScores.push(game.score);
        if (this.recentScores.length > 20) this.recentScores.shift();
        this.current = null;
        return true;
      }
      if (!result.nextAction) throw new Error("Missing next training action");
      game.board = spawn.board;
      game.action = result.nextAction;
      if (game.moves >= 100000) throw new Error("Training game exceeded the move limit");
      return false;
    }
    average() {
      return this.recentScores.length ? this.recentScores.reduce((a, b) => a + b, 0) / this.recentScores.length : 0;
    }
    getBestMove(grid) {
      const action = this.agent.selectAction(sim.fromGrid(grid), { epsilon: 0 });
      return action ? action.direction : null;
    }
    copyWeights() { return this.agent.weights.slice(); }
  }
  return { Session };
});
