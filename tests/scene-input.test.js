import assert from "node:assert/strict";
import test, { before } from "node:test";
import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";
import MatchAnalyzer from "../docs/assets/js/model/MatchAnalyzer.js";
import ResolutionEngine from "../docs/assets/js/model/ResolutionEngine.js";
import ColumnLockManager from "../docs/assets/js/model/ColumnLockManager.js";
import PhaserBoardView from "../docs/assets/js/view/PhaserBoardView.js";
import EffectRegistry from "../docs/assets/js/effects/EffectRegistry.js";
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

function pendingMatchFixture() {
    const { scene } = sceneFixture([[0, 1, 0, 0, 5], [2, 0, 3, 4, 1]]);
    delete scene.runSwap;
    scene.activeResolutions = 0;
    scene.wrongSwaps = 0;
    scene.events = new EventEmitter();
    scene.resolutionEngine = new ResolutionEngine({
        board: scene.board,
        specialTileRegistry: scene.board.specialTileRegistry,
        matchAnalyzer: new MatchAnalyzer()
    });
    const animations = [];
    scene.boardView.playEvents = (events, progress) => new Promise(resolve => {
        animations.push({ events, progress, resolve });
    });
    const playback = scene.playResolutionEvents([3, 4].map(x => ({
        type: "refill", tiles: [{ tile: { position: { x, y: 0 } } }]
    })));
    const swipe = () => {
        scene.handlePointerDown({ id: 0, x: 120, y: 120, time: 0 });
        scene.handlePointerUp({ id: 0, x: 120, y: 40, time: 50 });
    };
    return { scene, animations, playback, swipe };
}

test("a swipe waits for the fourth gem and creates one rocket during a partial unlock", async () => {
    const { scene, animations, playback, swipe } = pendingMatchFixture();
    const before = scene.board.getAllTiles().map(tile => tile.snapshot());
    swipe();
    swipe();
    assert.deepEqual(scene.board.getAllTiles().map(tile => tile.snapshot()), before);
    assert.equal(animations.length, 1);
    assert.equal(scene.pendingSwaps.length, 1);
    animations[0].progress(1);
    assert.equal(scene.activeResolutions, 2);
    assert.equal(scene.columnLocks.isLocked(4), true);
    const events = animations[1].events;
    assert.equal(events[0].type, "swap");
    assert.equal(events.find(event => event.type === "clear").tiles.length, 4);
    assert.equal(events.find(event => event.type === "spawn-special").tiles[0].type, "rocket");
    animations[0].resolve();
    await playback;
    animations[1].resolve();
    await setImmediate();
    assert.equal(animations.length, 2);
    assert.equal(scene.columnLocks.hasAny(), false);
});

test("a pending swipe is dropped if a matching gem is replaced before unlock", async () => {
    const { scene, animations, playback, swipe } = pendingMatchFixture();
    swipe();
    const position = { x: 2, y: 0 };
    scene.board.removeAt(position);
    scene.board.createNormalTile(position, 0);
    animations[0].resolve();
    await playback;
    assert.equal(animations.length, 1);
    assert.equal(scene.pendingSwaps.length, 0);
    assert.equal(scene.wrongSwaps, 0);
});

test("a settled rocket column can be reused while a narrower cascade is playing", async () => {
    const { scene } = sceneFixture([[0, 1, 2, "V"], ["H", 3, 4, 5]]);
    scene.events = new EventEmitter();
    scene.activeResolutions = 0;
    scene.resolutionEngine = new ResolutionEngine({
        board: scene.board,
        specialTileRegistry: scene.board.specialTileRegistry,
        matchAnalyzer: new MatchAnalyzer()
    });
    // The first refill matches only in columns 0–2. The vertical rocket falls to (3,1).
    const draws = [1, 1, 1, 2, 2, 3, 4, 4, 5];
    scene.board.random = () => draws.shift() / 6;
    const cascade = Promise.withResolvers();
    const secondRocket = Promise.withResolvers();
    const started = Promise.withResolvers();
    const locksAtRefill = [];
    scene.boardView.playEvents = PhaserBoardView.prototype.playEvents;
    scene.boardView.effectRegistry = {
        playChain: () => scene.activeResolutions === 2 ? secondRocket.promise : undefined
    };
    scene.boardView.playEvent = event => {
        if (event.type === "refill") locksAtRefill.push(scene.columnLocks.snapshot());
        if (event.type === "clear" && event.tiles.length === 3) {
            started.resolve();
            return cascade.promise;
        }
    };

    const first = Scene1.prototype.runTap.call(scene, { x: 0, y: 1 });
    await started.promise;
    assert.deepEqual(locksAtRefill, [new Set([0, 1, 2, 3])]);
    assert.deepEqual(scene.columnLocks.snapshot(), new Set([0, 1, 2]));
    const second = Scene1.prototype.runTap.call(scene, { x: 3, y: 1 });
    assert.equal(scene.activeResolutions, 2);
    cascade.resolve();
    await first;
    assert.deepEqual(scene.columnLocks.snapshot(), new Set([3]));
    secondRocket.resolve();
    await second;
    assert.equal(scene.columnLocks.hasAny(), false);
});

test("overlapping effects release only landed columns with no later cascade", async () => {
    const { scene } = sceneFixture([[0, 1, 2]]);
    scene.events = new EventEmitter();
    scene.activeResolutions = 0;
    scene.resolutionEngine = { resolveCurrentMatches: () => [] };
    const registry = new EffectRegistry();
    const clocks = {};
    for (const type of ["line", "burst"]) {
        const clock = clocks[type] = Promise.withResolvers();
        registry.register(type, {
            contacts: event => event.hitTiles,
            play(events, view, scene, wave, hits, advance) {
                clock.advance = advance;
                return clock.promise;
            }
        });
    }
    const landed = Promise.withResolvers();
    const clearing = [];
    Object.assign(scene.boardView, {
        scene, effectRegistry: registry,
        playEvents: PhaserBoardView.prototype.playEvents,
        playEvent(event) {
            if (event.type === "clear") clearing.push(event.tiles[0].position.x);
            if (event.type === "refill" && event.tiles[0].tile.position.x === 0) return landed.promise;
        }
    });
    const tiles = scene.board.getAllTiles().map(tile => tile.snapshot());
    const hit = (x, delay, endDelay) => ({
        tileId: tiles[x].id, position: tiles[x].position, delay, endDelay
    });
    const playback = scene.playResolutionEvents([
        { type: "effects", effects: [{
            type: "line", sourceTileId: tiles[0].id,
            hitTiles: [hit(0, 0, 50), hit(1, 20, 70), hit(2, 30, 80)]
        }] },
        { type: "activate" },
        { type: "effects", effects: [{
            type: "burst", sourceTileId: tiles[1].id, hitTiles: [hit(1, 0, 100)]
        }] },
        { type: "clear", tiles },
        { type: "refill", tiles: tiles.map(tile => ({ tile })) },
        { type: "clear", tiles: [tiles[2]] }
    ], { requestBoardCheck: false });
    clocks.line.advance(80);
    clocks.burst.advance(119);
    await setImmediate();
    assert.deepEqual(clearing, [0, 2]);
    assert.deepEqual(scene.columnLocks.snapshot(), new Set([0, 1, 2]));
    landed.resolve();
    await setImmediate();
    assert.deepEqual(scene.columnLocks.snapshot(), new Set([1, 2]));
    scene.columnLocks.lock([0]); // A new action reuses the first column.
    clocks.burst.advance(120);
    await setImmediate();
    assert.deepEqual(clearing, [0, 2, 1]);
    assert.deepEqual(scene.columnLocks.snapshot(), new Set([0, 2]));
    clocks.line.resolve();
    clocks.burst.resolve();
    await playback;
    assert.deepEqual(scene.columnLocks.snapshot(), new Set([0]));
});

test("drop and refill start together and report progress only after both land", async () => {
    const drop = Promise.withResolvers();
    const refill = Promise.withResolvers();
    const calls = [];
    const view = Object.create(PhaserBoardView.prototype);
    view.moveSprites = () => { calls.push("drop"); return drop.promise; };
    view.refillTiles = () => { calls.push("refill"); return refill.promise; };
    view.clearTiles = () => calls.push("clear");
    const playback = view.playEvents([
        { type: "drop" }, { type: "refill" }, { type: "clear" }
    ], count => calls.push(count));
    assert.deepEqual(calls, ["drop", "refill"]);
    refill.resolve();
    await setImmediate();
    assert.deepEqual(calls, ["drop", "refill"]);
    drop.resolve();
    await playback;
    assert.deepEqual(calls, ["drop", "refill", 2, "clear", 3]);
});

test("a new special exists before gravity starts and stays locked while growing", async () => {
    const view = Object.create(PhaserBoardView.prototype);
    const growth = Promise.withResolvers();
    const sprite = {};
    const tweens = [];
    view.sprites = new Map();
    view.createSprite = tile => {
        view.sprites.set(tile.id, sprite);
        return sprite;
    };
    view.tileWidth = view.tileHeight = 80;
    view.tileScale = 80 / 256;
    view.tween = config => {
        tweens.push(config);
        if (config.scale) return growth.promise;
    };
    const progress = [];
    const playback = view.playEvents([
        { type: "spawn-special", tiles: [{ id: 1 }] },
        { type: "drop", moves: [{ tileId: 1, to: { x: 0, y: 1 } }] }
    ], count => progress.push(count));
    await setImmediate();
    assert.deepEqual(tweens.map(tween => tween.targets), [sprite, sprite]);
    assert.equal(tweens[1].y, 120);
    assert.deepEqual(progress, []);
    growth.resolve();
    await playback;
    assert.deepEqual(progress, [2]);
});

test("partial unlock during automatic playback starts a deferred coin match immediately", async () => {
    const { scene } = sceneFixture([
        [1, 0, "C", 2],
        [2, 0, 1, 3],
        [1, 0, 2, 4]
    ]);
    scene.events = new EventEmitter();
    scene.activeResolutions = 0;
    const engine = new ResolutionEngine({
        board: scene.board,
        specialTileRegistry: scene.board.specialTileRegistry,
        matchAnalyzer: new MatchAnalyzer()
    });
    const checks = [];
    scene.resolutionEngine = {
        resolveCurrentMatches(context) {
            checks.push(context.blockedColumns);
            if (checks.length === 1) return [2, 3].map(x => ({
                type: "refill", tiles: [{ tile: { position: { x, y: 0 } } }]
            }));
            return engine.resolveCurrentMatches(context);
        }
    };
    const animations = [];
    scene.boardView.playEvents = (events, progress) => new Promise(resolve => {
        animations.push({ progress, resolve });
    });
    scene.requestBoardCheck("initial");
    animations[0].progress(1);
    await Promise.resolve();
    assert.deepEqual(checks, [new Set(), new Set([3])]);
    assert.equal(engine.coins, 1);
    assert.equal(scene.activeResolutions, 2);
    animations[1].resolve();
    await Promise.resolve();
    assert.deepEqual(scene.columnLocks.snapshot(), new Set([3]));
    animations[0].resolve();
    await Promise.resolve();
    assert.equal(scene.columnLocks.hasAny(), false);
    assert.equal(scene.activeResolutions, 0);
});

test("a queued resize and board check wait for the last concurrent action", async () => {
    const { scene } = sceneFixture();
    const calls = [];
    scene.applyResize = async () => calls.push("resize");
    scene.resolutionEngine = {
        resolveCurrentMatches() {
            calls.push("check");
            return [];
        }
    };
    scene.activeResolutions = 1;
    scene.pendingGameSize = { width: 800, height: 400 };
    scene.pendingBoardCheck = true;
    await scene.flushPendingWork();
    assert.deepEqual(calls, []);
    scene.activeResolutions = 0;
    await scene.flushPendingWork();
    assert.deepEqual(calls, ["resize", "check"]);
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
