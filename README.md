# 2048: Learning to Play

This project adds a reinforcement-learning agent to the open-source 2048 game. It learns from experience using afterstate TD(0) with n-tuple features. Training and evaluation tools support reproducible experiments; a short run alone does not establish improvement.

## Requirements and browser play

Install Node.js 24 and use a modern browser. No external packages are required. From the project directory:

```sh
node serve.js
```

Open `http://localhost:8000/`. Each new page starts with a fresh, zero-weight agent and does not automatically load a saved model. Click **Train AI**, choose 100 to 10,000 games (default 1,000), and select **Begin Training**. This starts a new visible game and a Web Worker trains without blocking the board. **Stop Training** finishes the current game; **Resume Training** completes the remaining batch without resetting the board. Further batches use the same model. **Start AI** plays without training. Keyboard and swipe play work when autoplay is stopped. **New Game** resets the visible board, not the model.

Open **⚙ Model Settings** below the board to view model information. Choose **Upload Model**, select a browser-model JSON file, then choose **Apply Model** to activate it; **Save Model** downloads the active weights and available training statistics. A loaded model is used for playback and subsequent training. Lifetime games include known prior training; missing prior history remains unknown, while session games are counted separately for the active model. Batch progress counts only the selected batch. Refreshing or closing the page discards unsaved browser progress. No model is saved automatically. The recent training score is a progress indicator, not proof of improvement. A browser-model export does not contain the RNG and episode state needed to resume a CLI checkpoint.

## Train and evaluate with Node.js

For example, train with numbered checkpoints and compare selected stages using held-out game seeds:

```sh
node train.js --episodes 1000 --seed 12345 --checkpoint-interval 100 --snapshots --output-dir training-output
node evaluate.js --checkpoint training-output/checkpoint-000100.json --checkpoint training-output/checkpoint-000500.json --checkpoint training-output/checkpoint-001000.json --games 100 --seed 90001 --output-dir evaluation-output
node export_model.js training-output/checkpoint-000500.json models/current-model.json
```

The evaluator also includes zero-weight and random legal-move baselines, and produces `summary.csv`, `games.csv`, and `summary.json`. Check the reported truncated and unsupported games before interpreting results. The export command prepares a selected CLI checkpoint for browser playback.

Run all automated tests with:

```sh
node --test tests/*.test.js
```

See [LEARNING_AGENT.md](LEARNING_AGENT.md) for training, evaluation, checkpoint, and model details.

## Upstream 2048 attribution

The original 2048 game was created by [Gabriele Cirulli](https://github.com/gabrielecirulli/2048). It is a clone of [1024](https://play.google.com/store/apps/details?id=com.veewo.a1024), based on [Saming's 2048](http://saming.fr/p/2048/) (also a clone). 2048 was indirectly inspired by [Threes](https://asherv.com/threes/).

Made just for fun. [Play it here!](http://gabrielecirulli.github.io/2048/)

The official app can also be found on the [Play Store](https://play.google.com/store/apps/details?id=com.gabrielecirulli.app2048) and [App Store!](https://itunes.apple.com/us/app/2048-by-gabriele-cirulli/id868076805)

### Contributions

[Anna Harren](https://github.com/iirelu/) and [sigod](https://github.com/sigod) are maintainers for this repository.

Other notable contributors:

 - [TimPetricola](https://github.com/TimPetricola) added best score storage
 - [chrisprice](https://github.com/chrisprice) added custom code for swipe handling on mobile
 - [marcingajda](https://github.com/marcingajda) made swipes work on Windows Phone
 - [mgarciaisaia](https://github.com/mgarciaisaia) added support for Android 2.3

Many thanks to [rayhaanj](https://github.com/rayhaanj), [Mechazawa](https://github.com/Mechazawa), [grant](https://github.com/grant), [remram44](https://github.com/remram44) and [ghoullier](https://github.com/ghoullier) for the many other good contributions.

## Contributing
Changes and improvements are more than welcome! Feel free to fork and open a pull request. Please make your changes in a specific branch and request to pull into `master`! If you can, please make sure the game fully works before sending the PR, as that will help speed up the process.

You can find the same information in the [contributing guide.](https://github.com/gabrielecirulli/2048/blob/master/CONTRIBUTING.md)

## License
2048 is licensed under the [MIT license.](https://github.com/gabrielecirulli/2048/blob/master/LICENSE.txt)

## Donations
I made this in my spare time, and it's hosted on GitHub (which means I don't have any hosting costs), but if you enjoyed the game and feel like buying me coffee, you can donate at my BTC address: `1Ec6onfsQmoP9kkL3zkpB6c5sA4PVcXU2i`. Thank you very much!
