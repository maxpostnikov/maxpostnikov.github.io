import assert from "node:assert/strict";
import test from "node:test";
import BoardModel from "../docs/assets/js/model/BoardModel.js";
import PhaserBoardView from "../docs/assets/js/view/PhaserBoardView.js";
import MatchAnalyzer from "../docs/assets/js/model/MatchAnalyzer.js";
import ResolutionEngine from "../docs/assets/js/model/ResolutionEngine.js";
import { createBoardFromRows, createRegistry } from "./helpers.js";

function game(rows) {
    const board = createBoardFromRows(rows);
    return new ResolutionEngine({
        board,
        matchAnalyzer: new MatchAnalyzer(),
        specialTileRegistry: board.specialTileRegistry
    });
}

test("generation, refill and resize keep the counter cells out of play", () => {
    const board = new BoardModel({ rows: 3, cols: 3, reservedTopCells: 2, random: () => 0.99 });
    assert.equal(board.getAllTiles().length, 7);
    assert.equal(board.get({ x: 2, y: 0 }).frame, 9);
    board.removeAt({ x: 1, y: 1 });
    const [entry] = board.refillColumns([1]);
    assert.equal(entry.tile.type, "coin");
    assert.equal(entry.entryIndex, 0);
    board.resize(1, 1);
    assert.equal(board.getAllTiles().length, 0);
    board.resize(4, 4);
    assert.equal(board.positions().length, 14);
    assert.equal(board.getAllTiles().length, 14);
    for (const x of [0, 1]) {
        assert.equal(board.isValid({ x, y: 0 }), false);
        assert.equal(board.grid[0][x], null);
    }
});

test("a coin tap scores once, drops the tile above and refills", () => {
    const engine = game([[1], ["C"]]);
    const pos = { x: 0, y: 1 };
    const above = engine.board.get({ x: 0, y: 0 });
    assert.equal(engine.dispatchTap(pos, { blockedColumns: new Set([0]) }).accepted, false);
    assert.equal(engine.coins, 0);
    assert.equal(engine.dispatchTap(pos).accepted, true);
    assert.equal(engine.coins, 1);
    assert.equal(engine.board.get(pos), above);
    assert.equal(engine.board.getAllTiles().length, 2);
});

test("a wildcard and an edge neighbor score once each, a diagonal stays", () => {
    const engine = game([
        ["C", 1, 2, "C"],
        [3, 0, "C", 0]
    ]);
    const diagonal = engine.board.get({ x: 0, y: 0 });
    const events = engine.resolveCurrentMatches();
    assert.equal(events[0].tiles.length, 4);
    assert.equal(engine.coins, 2);
    assert.equal(engine.board.getById(diagonal.id), diagonal);
});

test("a match waits for a neighboring coin's column to unlock", () => {
    const engine = game([
        [1, 0, "C", 2],
        [2, 0, 1, 3],
        [1, 0, 2, 4]
    ]);
    assert.deepEqual(engine.resolveCurrentMatches({ blockedColumns: new Set([2]) }), []);
    assert.equal(engine.coins, 0);
    engine.resolveCurrentMatches();
    assert.equal(engine.coins, 1);
});

test("a deferred coin match does not veto an independent swap", () => {
    const engine = game([
        [1, 0, 3, 2, 4, 5],
        ["C", 0, 4, 3, 2, 2],
        [2, 0, 5, 2, 1, 3]
    ]);
    const held = engine.board.getAllTiles().filter(tile => tile.position.x < 2);
    const result = engine.dispatchSwap({ x: 3, y: 0 }, { x: 3, y: 1 }, {
        blockedColumns: new Set([0])
    });
    assert.equal(result.accepted, true);
    assert.deepEqual(result.events.find(e => e.type === "clear").tiles.map(t => t.position.x), [3, 4, 5]);
    for (const tile of held) assert.equal(engine.board.getById(tile.id), tile);
    assert.equal(engine.coins, 0);
    engine.resolveCurrentMatches();
    assert.equal(engine.coins, 1);
});

test("an independent match cannot validate a swap whose own match is deferred", () => {
    const engine = game([
        [1, 0, 3, 2, 4, 5],
        ["C", 4, 0, 2, 1, 2],
        [2, 0, 5, 2, 1, 3]
    ]);
    const before = engine.board.getAllTiles().map(tile => tile.snapshot());
    const result = engine.dispatchSwap({ x: 1, y: 1 }, { x: 2, y: 1 }, {
        blockedColumns: new Set([0])
    });
    assert.equal(result.accepted, false);
    assert.deepEqual(engine.board.getAllTiles().map(tile => tile.snapshot()), before);
    assert.equal(engine.coins, 0);
});

test("a second match sharing gravity with a deferred match also waits", () => {
    const engine = game([
        ["C", 0, 0, 0],
        [2, 4, 5, 3],
        [1, 2, 2, 2]
    ]);
    assert.deepEqual(engine.resolveCurrentMatches({ blockedColumns: new Set([0]) }), []);
});

test("a coin hit by a rocket and its chained bomb scores only once", () => {
    const engine = game([["H", "C", "B", 3]]);
    const result = engine.dispatchTap({ x: 0, y: 0 });
    assert.equal(result.accepted, true);
    assert.equal(engine.coins, 1);
});

test("rocket and bomb combo reaches the playable part of the top row", () => {
    const specialTileRegistry = createRegistry();
    let index = 0;
    const board = new BoardModel({
        rows: 4, cols: 5, reservedTopCells: 2, specialTileRegistry,
        random: () => (index++ % 6) / 6
    });
    const engine = new ResolutionEngine({ board, matchAnalyzer: new MatchAnalyzer(), specialTileRegistry });
    const from = { x: 0, y: 1 };
    const to = { x: 1, y: 1 };
    const target = { x: 4, y: 0 };
    board.replaceWithSpecial("rocket", from, { orientation: "horizontal" });
    board.replaceWithSpecial("bomb", to);
    board.removeAt(target);
    const coin = board.createCoinTile(target);

    const { events } = engine.dispatchSwap(from, to);
    assert.ok(events.find(event => event.type === "clear").tiles.some(tile => tile.id === coin.id));
    assert.equal(engine.coins, 1);
    assert.equal(board.getAllTiles().length, 18);
});

test("refills keep full size and normal spacing, fading in only under the counter", async () => {
    const board = new BoardModel({ rows: 3, cols: 3, reservedTopCells: 2 });
    const scene = { add: { group: () => ({}) } };
    const tileScale = 80 / 256;
    const view = new PhaserBoardView({ scene, board, tileHeight: 80, tileWidth: 80, tileScale });
    const drops = [];
    view.createSprite = tile => ({
        top: board.firstRow(tile.position.x) * 80,
        alpha: 1,
        scale: tileScale
    });
    view.tween = ({ targets: sprite, y, ease, duration, onUpdate }) => {
        assert.equal(ease, "Bounce.easeOut");
        assert.equal(duration, 400);
        drops.push([sprite.y, y]);
        assert.equal(sprite.alpha, sprite.top ? 0 : 1);
        assert.equal(sprite.scale, tileScale);
        for (const [offset, alpha] of [[8, 0], [24, 0.5], [40, 1], [16, 1]]) {
            sprite.y = sprite.top + offset;
            onUpdate?.();
            assert.equal(sprite.alpha, sprite.top ? alpha : 1);
            assert.equal(sprite.scale, tileScale);
        }
    };
    for (const x of [0, 1, 2]) {
        const y = board.firstRow(x);
        board.removeAt({ x, y });
        board.removeAt({ x, y: y + 1 });
    }
    await view.refillTiles(board.refillColumns([0, 1, 2]));
    assert.deepEqual(drops, [
        [-80, 120], [0, 200],
        [-80, 120], [0, 200],
        [-160, 40], [-80, 120]
    ]);
});

test("drops proceed while detached coins fly and score in arrival order", async () => {
    const flights = [];
    const group = new Set();
    const scene = {
        add: { group: () => ({ remove: sprite => group.delete(sprite) }) },
        tweens: { add: config => flights.push(config) }
    };
    const view = new PhaserBoardView({ scene });
    view.coinIcon = { x: 36, y: 40 };
    view.displayedCoins = 0;
    view.coinLabel = { setText(text) { this.text = text; }, setScale() {}, width: 20 };
    const coins = [1, 2].map(tileId => ({
        tileId, isCoin: true, x: 120, y: 80 * tileId,
        idleTilt: { stop() {} },
        setDepth() {},
        disableInteractive() { this.disabled = true; },
        destroy() { this.destroyed = true; }
    }));
    for (const coin of coins) {
        group.add(coin);
        view.sprites.set(coin.tileId, coin);
    }
    let dropped = false;
    view.moveSprites = () => { dropped = true; };
    await view.playEvents([
        { type: "clear", tiles: [{ id: 1 }, { id: 2 }] },
        { type: "drop", moves: [] }
    ]);
    assert.ok(dropped);
    assert.equal(group.size, 0);
    assert.equal(view.sprites.size, 0);
    assert.ok(coins.every(coin => coin.disabled && !coin.destroyed));
    assert.equal(view.displayedCoins, 0);
    flights[1].onComplete();
    assert.equal(view.coinLabel.text, "1");
    assert.ok(coins[1].destroyed && !coins[0].destroyed);
    flights[0].onComplete();
    assert.equal(view.coinLabel.text, "2");
    assert.ok(coins[0].destroyed);
});
