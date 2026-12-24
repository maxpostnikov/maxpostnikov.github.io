import assert from "node:assert/strict";
import test, { before } from "node:test";
import { EventEmitter } from "node:events";
import MatchAnalyzer from "../docs/assets/js/model/MatchAnalyzer.js";
import ResolutionEngine from "../docs/assets/js/model/ResolutionEngine.js";
import ColumnLockManager from "../docs/assets/js/model/ColumnLockManager.js";
import { createBoardFromRows } from "./helpers.js";

// Scene input uses the real model and handlers; only the Phaser base/view are stubbed.
let Scene1;
before(async () => {
    globalThis.Phaser = { Scene: class {} };
    ({ default: Scene1 } = await import("../docs/assets/js/Scene1.js"));
    delete globalThis.Phaser;
});

function sceneFixture(rows = [["B", "B", 1], [1, 2, 3]]) {
    const scene = new Scene1();
    const actions = [];
    scene.board = createBoardFromRows(rows);
    scene.columnLocks = new ColumnLockManager();
    scene.tileWidth = scene.tileHeight = 80;
    scene.swipeMinDistance = 20;
    scene.swipeMaxTime = 1000;
    scene.pointerGesture = null;
    scene.cameras = { main: { getWorldPoint: (x, y) => ({ x, y }) } };
    scene.boardView = {
        selectedTileId: null,
        clearHint() {},
        select(id) { this.selectedTileId = id; },
        clearSelection() { this.selectedTileId = null; }
    };
    scene.runTap = position => { actions.push({ type: "tap", position }); };
    scene.runSwap = (from, to) => { actions.push({ type: "swap", from, to }); };
    return { scene, actions };
}

test("single bomb tap activates only on release", () => {
    const { scene, actions } = sceneFixture();
    scene.handlePointerDown({ id: 0, x: 40, y: 40, time: 0 });
    assert.deepEqual(actions, []);
    scene.handlePointerUp({ id: 0, x: 40, y: 40, time: 50 });
    assert.deepEqual(actions, [{ type: "tap", position: { x: 0, y: 0 } }]);
    assert.equal(scene.pointerGesture, null);
});

test("swiping between bombs requests one swap and never a tap", () => {
    const { scene, actions } = sceneFixture();
    scene.handlePointerDown({ id: 0, x: 40, y: 40, time: 0 });
    scene.handlePointerUp({ id: 0, x: 120, y: 40, time: 50 });
    assert.deepEqual(actions, [{ type: "swap", from: { x: 0, y: 0 }, to: { x: 1, y: 0 } }]);
});

for (const kind of ["H", "V"]) {
    test(`${kind} rocket tap activates only on release`, () => {
        const { scene, actions } = sceneFixture([[kind, 1]]);
        scene.handlePointerDown({ id: 0, x: 40, y: 40, time: 0 });
        assert.deepEqual(actions, []);
        scene.handlePointerUp({ id: 0, x: 40, y: 40, time: 50 });
        assert.deepEqual(actions, [{ type: "tap", position: { x: 0, y: 0 } }]);
    });

    for (const neighbor of ["H", "V", "B", 1]) {
        test(`swiping ${kind} rocket onto ${neighbor} requests only one swap`, () => {
            const { scene, actions } = sceneFixture([[kind, neighbor]]);
            scene.handlePointerDown({ id: 0, x: 40, y: 40, time: 0 });
            scene.handlePointerUp({ id: 0, x: 120, y: 40, time: 50 });
            assert.deepEqual(actions, [{ type: "swap", from: { x: 0, y: 0 }, to: { x: 1, y: 0 } }]);
        });
    }

    test(`a selected normal gem can click-swap with a ${kind} rocket`, () => {
        const { scene, actions } = sceneFixture([[1, kind]]);
        scene.handleTileTap(scene.board.get({ x: 0, y: 0 }).id);
        scene.handleTileTap(scene.board.get({ x: 1, y: 0 }).id);
        assert.deepEqual(actions, [{ type: "swap", from: { x: 0, y: 0 }, to: { x: 1, y: 0 } }]);
    });
}

test("normal gem click selection and click-to-swap remain available", () => {
    const { scene, actions } = sceneFixture();
    scene.handlePointerDown({ id: 0, x: 40, y: 120, time: 0 });
    scene.handlePointerUp({ id: 0, x: 40, y: 120, time: 50 });
    assert.equal(scene.boardView.selectedTileId, scene.board.get({ x: 0, y: 1 }).id);
    assert.deepEqual(actions, []);
    scene.handlePointerDown({ id: 0, x: 120, y: 120, time: 100 });
    scene.handlePointerUp({ id: 0, x: 120, y: 120, time: 150 });
    assert.deepEqual(actions, [{ type: "swap", from: { x: 0, y: 1 }, to: { x: 1, y: 1 } }]);
});

test("second pointer cannot replace or release the active gesture", () => {
    const { scene, actions } = sceneFixture();
    scene.handlePointerDown({ id: 0, x: 40, y: 40, time: 0 });
    scene.handlePointerDown({ id: 1, x: 120, y: 40, time: 10 });
    scene.handlePointerUp({ id: 1, x: 120, y: 40, time: 20 });
    assert.deepEqual(actions, []);
    scene.handlePointerUp({ id: 0, x: 40, y: 40, time: 50 });
    assert.deepEqual(actions, [{ type: "tap", position: { x: 0, y: 0 } }]);
});

for (const reason of ["cancelled", "outside", "replaced", "locked", "expired", "resize"]) {
    test(`a ${reason} gesture cannot activate a bomb`, () => {
        const { scene, actions } = sceneFixture();
        scene.handlePointerDown({ id: 0, x: 40, y: 40, time: 0 });
        if (reason === "outside") scene.cancelPointerGesture({ id: 0 });
        if (reason === "replaced") scene.board.replaceWithSpecial("bomb", { x: 0, y: 0 });
        if (reason === "locked") scene.columnLocks.lock(new Set([0]));
        if (reason === "resize") scene.resizeInProgress = true;
        scene.handlePointerUp({
            id: 0, x: 40, y: 40,
            time: reason === "expired" ? 1001 : 50,
            wasCanceled: reason === "cancelled"
        });
        assert.deepEqual(actions, []);
        assert.equal(scene.pointerGesture, null);
    });
}

test("idle hints pause during gestures and restart after input", () => {
    const { scene } = sceneFixture();
    const hints = [];
    scene.hintIdleMs = scene.wrongSwaps = 0;
    scene.resolutionEngine = { findHint: () => [1, 2] };
    scene.boardView.showHint = ids => hints.push(ids);
    scene.update(0, 5900);
    scene.handlePointerDown({ id: 0, x: 40, y: 40, time: 0 });
    scene.update(0, 6000);
    scene.cancelPointerGesture({ id: 0 });
    scene.update(0, 5999);
    assert.deepEqual(hints, []);
    scene.update(0, 1);
    assert.deepEqual(hints, [[1, 2]]);
});

test("three reverted swaps trigger a hint after playback and success resets the count", async () => {
    const { scene } = sceneFixture();
    let hints = 0;
    scene.hintIdleMs = scene.wrongSwaps = 0;
    scene.boardView.showHint = () => hints++;
    scene.resolutionEngine = {
        findHint: () => [1, 2],
        dispatchSwap: () => ({ accepted: false, events: [{ type: "revert" }] })
    };
    scene.playResolutionEvents = async () => {};
    const swap = () => Scene1.prototype.runSwap.call(scene, { x: 0, y: 1 }, { x: 1, y: 1 });
    await swap();
    await swap();
    scene.update(0, 16);
    assert.equal(hints, 0);
    await swap();
    scene.activeResolutions = 1;
    scene.update(0, 16);
    assert.equal(hints, 0);
    scene.activeResolutions = 0;
    scene.update(0, 16);
    assert.equal(hints, 1);
    await swap();
    scene.resolutionEngine.dispatchSwap = () => ({ accepted: true, events: [] });
    await swap();
    assert.equal(scene.wrongSwaps, 0);
});

test("tapping adjacent vertical rockets starts both animations before either finishes", async () => {
    const { scene } = sceneFixture([["V", "V"], [1, 2]]);
    scene.events = new EventEmitter();
    scene.activeResolutions = 0;
    scene.resolutionEngine = new ResolutionEngine({
        board: scene.board,
        specialTileRegistry: scene.board.specialTileRegistry,
        matchAnalyzer: new MatchAnalyzer()
    });
    const finish = [];
    scene.boardView.playEvents = () => new Promise(resolve => finish.push(resolve));
    const actions = [];
    scene.runTap = position => actions.push(Scene1.prototype.runTap.call(scene, position));

    for (const x of [40, 120]) {
        scene.handlePointerDown({ id: 0, x, y: 40, time: 0 });
        scene.handlePointerUp({ id: 0, x, y: 40, time: 50 });
    }
    assert.equal(scene.activeResolutions, 2);
    assert.deepEqual(scene.columnLocks.snapshot(), new Set([0, 1]));
    finish[1]();
    await actions[1];
    assert.deepEqual(scene.columnLocks.snapshot(), new Set([0]));
    finish[0]();
    await actions[0];
    assert.equal(scene.columnLocks.hasAny(), false);
});
