// Wait till the browser is ready to render the game (avoids glitches)
window.requestAnimationFrame(function () {
  // A page session starts with a new board; retain the separate best score.
  new LocalStorageManager().clearGameState();
  window.gameManager = new GameManager(4, KeyboardInputManager, HTMLActuator, LocalStorageManager);
  window.aiController = new AIAgentController(window.gameManager, null, {
    delay: 300,
    depth: 2
  });
  window.agentControls = new BrowserAgentControls(window.aiController, document);
});
