# Afterstate learning core

This learning core is shared by Node.js training and browser inference. Boards are 4×4 numeric `board[x][y]` arrays from `js/board_simulator.js`.

## Features

There are two four-cell pattern families: the top edge `[(0,0),(1,0),(2,0),(3,0)]` and the top-left 2×2 square `[(0,0),(1,0),(0,1),(1,1)]`. Apply all eight rotations and reflections to each, retaining all 16 activations even when symmetry produces duplicate indices. Each family shares one table across its transformations; the two families have separate tables. A board's value is the sum of its 16 active weights, including duplicates.

Encode an empty cell as rank 0 and tile `2^r` as rank `r`, with ranks 1 through 15 supported. A pattern's ordered ranks have index `r0 + 16*r1 + 16^2*r2 + 16^3*r3`. Values outside the supported range, non-powers of two, and malformed boards raise errors rather than being aliased. In particular, a 65536 tile is not supported. The two tables contain 2 × 16^4 = 131,072 Float64 parameters, occupying 1,048,576 bytes (1 MiB), excluding object overhead and temporary arrays. All weights start at zero.

## Policy and update

`selectAction(board, {epsilon})` returns a legal action with its `direction`, `afterstate`, `reward`, and `actionValue`, or `null` if no moves exist. Each action value is its immediate merge reward plus the learned value of its afterstate. Epsilon defaults to zero for evaluation; with positive epsilon the policy chooses a uniformly random legal action with probability epsilon, otherwise it chooses randomly among the maximum-valued actions. The injected RNG controls exploration and ties and must return values in `[0,1)`. Selection never updates weights.

`begin(board, {epsilon})` selects the first action of a training episode and internally stores a copy of its afterstate. After the caller adds exactly one random tile to that afterstate, `observe(spawnedBoard, {epsilon})` selects the next action under the supplied policy **before** updating, and returns the TD error and selected action. Supply the same training epsilon on each call unless intentionally changing the policy. Repeat with the returned afterstate; a terminal observation clears the pending transition. An unrelated observation or a second `begin` while pending raises an error. This interface requires callers to pass the board after spawning, not the board after the next move.

This is on-policy SARSA-style afterstate TD(0). Let `u` be the stored afterstate, `r'` the merge reward of the next selected move, and `u'` its afterstate. For a nonterminal observation, `delta = r' + gamma * V(u') - V(u)`; for a terminal observation, `delta = -V(u)`. The current move's reward is excluded from this update because it was already accounted for in its action value. Default gamma is 1 and default alpha is 0.01; both must be in `[0,1]`.

For each weight, let `c_i` be its activation count in `u`, including duplicates, and `N = sum_i c_i^2`. The update is `w_i += alpha * delta * c_i / N`. This is a squared-gradient-norm-normalized semi-gradient update, so, holding the feature representation fixed, `V(u)` changes by exactly `alpha * delta` in exact arithmetic. Non-finite values, targets, errors, and updated weights are rejected. These safeguards do not guarantee convergence or good play; training and evaluation remain future work.

## Headless training

Run `node train.js --help` for the options. For example:

```
node train.js --episodes 30 --seed 12345 --checkpoint-interval 10 --output-dir training-output
node train.js --resume training-output/checkpoint.json --episodes 10 --output-dir training-output
```

Defaults are 20 episodes, alpha 0.05, gamma 1, constant epsilon 0.1, seed 12345, a 100,000-move safety limit, and a checkpoint/progress interval of 10. The core `LearningAgent` constructor retains its independent alpha 0.01 default; both trainers explicitly supply 0.05. `--episodes` means **additional** episodes when resuming. A resume restores the checkpoint's training settings, including its original alpha; specifying hyperparameter overrides on the command line is rejected. To compare different learning rates, start separate fresh runs with explicit `--alpha` values. Each report summarizes the latest interval (which may overlap the previous report after a short resumed run). The highest tile and truncation count also refer to that window. Results include all episode records and are written as `results.json`.

One seeded Mulberry32 stream supplies initial tiles, spawns, exploration, and tie-breaking. Its 32-bit state is saved at episode boundaries. The trainer validates every chosen move and afterstate, executes the action returned by `observe`, and plays beyond 2048 until no moves remain. At the move limit it reports a truncated episode: the last nonterminal transition receives its normal bootstrapped update, and the pending state is discarded without a terminal update. Episode counts and mean diagnostics include truncated episodes; their explicit flag allows them to be excluded in later analysis.

`checkpoint.json` is versioned JSON with the model identifier, hyperparameters, episode records, RNG algorithm and state, and 131,072 little-endian Float64 weights encoded in base64 with a SHA-256 checksum. It is about 1.4 MB plus episode records. Writes use a temporary file and rename; the checkpoint is authoritative if interruption leaves it and `results.json` at different points. Only episode-boundary checkpoints are supported. Training statistics are diagnostics, not a test of generalization.

## Checkpoints and evaluation

For a planned experiment, retain numbered snapshots at each checkpoint interval:

```
node train.js --episodes 1000 --seed 12345 --checkpoint-interval 100 --snapshots --output-dir training-output
node evaluate.js --checkpoint training-output/checkpoint-000100.json --checkpoint training-output/checkpoint-000500.json --checkpoint training-output/checkpoint-001000.json --games 100 --seed 90001 --output-dir evaluation-output
node export_model.js training-output/checkpoint-000500.json models/current-model.json
```

These are example commands; adjust the counts and choose training and evaluation seeds in advance. `--snapshots` is optional. Each interval writes a numbered checkpoint atomically while `checkpoint.json` remains the latest resumable state. Existing numbered snapshots are preserved and reported instead of overwritten. If restarting from an earlier snapshot to create a different training trajectory, use a different output directory so old snapshots cannot be confused with the new trajectory. An end-of-run save that is not on the interval updates only the latest checkpoint.

The evaluator adds a zero-weight TD policy and a uniformly random legal-move policy automatically. Each policy receives the same sequence of game seeds, with independent seeded streams for tile spawns and action choices. The same game seed provides comparable starting randomness, but different moves may produce different empty cells and game lengths. The TD policies are greedy and weights do not change. Use held-out evaluation seeds, and do not choose a final result based solely on these or training scores.

`summary.csv` contains one row per policy; `games.csv` records each game and its `completed`, `truncated`, or `unsupported_tile` status; `summary.json` includes configuration, seeds, and summaries. Score, move, and tile-reaching percentage summaries use completed games only. The reported highest tile includes incomplete games; truncations and unsupported tiles are counted separately. Standard deviation uses the population denominator. An empty completed-game set produces blank CSV metrics and null JSON values. A high incomplete count can bias comparisons, so inspect those counts before interpreting results. Rank 16 (tile 65536) and above is unsupported by the model and reported explicitly. Small samples and a single training seed cannot establish reliable improvement.

## Browser demonstration

Train a checkpoint and export its weights to the fixed browser model path:

```
node train.js --episodes 30 --seed 12345 --checkpoint-interval 10 --output-dir training-output
node export_model.js training-output/checkpoint.json models/current-model.json
node serve.js
```

Open `http://localhost:8000/`. The page starts with a fresh zero-weight agent, regardless of whether a saved model exists. Saved models are not loaded automatically. Use localhost or HTTPS for the Web Crypto checksum check.

Press **Start AI** to play and **Stop AI** to pause. Keyboard and swipe play work when autoplay is stopped; restarting also stops autoplay. To prepare a checkpoint for optional playback, export it:

```
node export_model.js PATH_TO_LATER_CHECKPOINT models/current-model.json
```

Open **⚙ Model Settings** below the board, choose **Upload Model**, select the exported JSON file, and then choose **Apply Model**. Validation checks the model format, identity, weight count, checksum, finite weights and optional metadata before enabling Apply. Closing the popup discards an unapplied selection. Loading is disabled during training; future batches continue from the loaded weights. **Save Model** downloads weights and available training metadata. This is not a resumable CLI checkpoint: it omits the CLI RNG state and episode records. Older browser models without metadata remain loadable. CLI export records non-truncated completed games and the average of up to 20 recent completed games; checkpoint episode totals may include truncated episodes.

Short training runs are unvalidated and must not be presented as evidence of strong play. Browser inference uses the same feature extraction and action selection as training, with epsilon zero and no TD updates. Invalid model format, model identity, weight data, or checksum is rejected with a message.

## Browser training session

Each newly opened page creates a fresh zero-weight training agent. Click **Train AI**, select 100, 500, 1,000, 5,000 or 10,000 additional games (default 1,000), then choose **Begin Training**. This resets the visible game but preserves the model and training statistics. A Web Worker runs the same afterstate TD algorithm as the Node trainer (alpha 0.05, gamma 1, epsilon 0.1). Subsequent batches continue the active weights. **Stop Training** finishes the current game and saves a confirmed snapshot in memory; **Resume Training** completes the remaining batch without resetting the visible game. A worker error retains the last confirmed weights, RNG and progress. Loading another model clears any unfinished batch and starts a new model-specific session count.

Lifetime training games combine a known loaded count with games subsequently completed on that model. If prior history is missing, lifetime games remain unknown even after training; the session counter still records games completed on the active model since it was loaded. The batch counter tracks only the current batch. Recent averages use up to 20 completed games; the loaded average is informational until new games are completed. Metadata settings describe the most recent known training settings and never change browser defaults. They are informational and are not covered by the weights checksum.

**Start AI** uses the active model without learning, including before any training. The status line identifies the model, training state, completed games, batch progress, and recent average training score; that average is not evidence of improvement. **New Game** resets the visible board without resetting the model. Training pauses autoplay, and autoplay is unavailable while training is running. Reloading starts a fresh visible board and discards the unsaved session; the separate best game score remains. The browser does not automatically persist training weights.

Manual browser checklist: verify keyboard/swipe movement and score; check the fresh agent and Start AI/Stop AI; train two batches, stop midway, and restart the visible game; download and explicitly load a model; try a missing or malformed model; test game over and the 2048 keep-going prompt; check the layout on a narrow screen.
