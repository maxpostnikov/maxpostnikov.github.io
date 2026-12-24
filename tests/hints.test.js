import assert from "node:assert/strict";
import test from "node:test";
import MatchAnalyzer from "../docs/assets/js/model/MatchAnalyzer.js";
import ResolutionEngine from "../docs/assets/js/model/ResolutionEngine.js";
import PhaserBoardView from "../docs/assets/js/view/PhaserBoardView.js";
import { createBoardFromRows } from "./helpers.js";

function engineFor(rows) {
    const board = createBoardFromRows(rows);
    return new ResolutionEngine({
        board, matchAnalyzer: new MatchAnalyzer(), specialTileRegistry: board.specialTileRegistry
    });
}

test("ordinary hints vary with the random draw and leave the board intact", () => {
    const engine = engineFor([[1, 1, 2, 1], [3, 3, 4, 3]]);
    const { board } = engine;
    const before = board.getAllTiles().map(tile => tile.snapshot());
    board.random = () => assert.fail("hint consumed refill randomness");
    for (const y of [0, 1]) {
        assert.deepEqual(engine.findHint(() => y * 0.99),
            [2, 3].map(x => board.get({ x, y }).id));
    }
    assert.deepEqual(board.getAllTiles().map(tile => tile.snapshot()), before);
    for (const tile of before) assert.equal(board.get(tile.position).id, tile.id);
});

test("no hint for an unmatchable board with activatable specials", () => {
    assert.equal(engineFor([[1, "B", 2], [3, 4, "H"]]).findHint(), null);
});

for (const [types, rows] of [
    [["rocket", "rocket"], [[1, 1, 2, 1], [2, 3, 1, 2], [4, 4, 5, 4]]],
    [["bomb", "rocket"], [[2, 1, 3], [1, 2, 1], [4, 1, 5], [0, 1, 3], [0, 2, 0], [3, 0, 4]]]
]) {
    test(types[0] + " hints outrank ordinary matches and actually spawn the special", () => {
        for (const [index, draw] of [0, 0.99].entries()) {
            const engine = engineFor(rows);
            const positions = engine.findHint(() => draw).map(id => engine.board.getById(id).position);
            const result = engine.dispatchSwap(...positions);
            assert.ok(result.accepted);
            const spawn = result.events.find(event => event.type === "spawn-special");
            assert.equal(spawn.tiles[0].type, types[index]);
        }
    });
}

test("hint moves the pair together and restores both on interruption or completion", () => {
    let config;
    const scene = {
        add: { group: () => ({}) },
        tweens: { addCounter(options) {
            config = options;
            return { stop: options.onStop };
        } }
    };
    const view = new PhaserBoardView({ scene });
    for (const x of [40, 120]) {
        view.sprites.set(x, { x, y: 40, setPosition(x, y) { Object.assign(this, { x, y }); } });
    }
    const xs = () => [...view.sprites.values()].map(sprite => sprite.x);
    for (const cancel of [true, false]) {
        view.showHint([40, 120]);
        config.onUpdate({ getValue: () => 1 });
        assert.deepEqual(xs(), [48, 112]);
        if (cancel) view.clearHint();
        else config.onComplete();
        assert.deepEqual(xs(), [40, 120]);
        assert.equal(view.hintTween, null);
    }
});
