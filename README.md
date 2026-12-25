It's fully vibecoded. ✨🎮🚀 vibes!

For QA, run `npm ci` in the repository root to install Phaser locally.
Start the server with `python3 -m http.server 8000`, then open
[the local debug page](http://localhost:8000/tools/qa.html). Choose a scenario from the dropdown
and click **Run scenario**, or interact with the board directly. **Reset** restores the selected board.
Choose **Deferred swap** to check that a single swipe completes when the third gem's column unlocks.
The page includes
single activations, combinations, chains, rocket and L/T bomb creation, slow animation,
and device/1×/3× rendering controls. Toggle **Highlight blocked columns** to see
which columns are locked during animations. The QA page lives outside `docs/` and
is not included in the GitHub Pages game.
