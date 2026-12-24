import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import BombExplosionEffect from "../docs/assets/js/specials/bomb/BombExplosionEffect.js";
import MatchAnalyzer from "../docs/assets/js/model/MatchAnalyzer.js";
import ResolutionEngine from "../docs/assets/js/model/ResolutionEngine.js";
import { ActivationTrigger } from "../docs/assets/js/model/Tile.js";
import { collectEventColumns } from "../docs/assets/js/model/BoardEventColumns.js";
import { createBoardFromRows, createRegistry } from "./helpers.js";

function fixture(rows = 11, cols = 11, bombs = []) {
    const registry = createRegistry();
    const board = createBoardFromRows(Array.from({ length: rows }, (_, y) =>
        Array.from({ length: cols }, (_, x) => (x + 2 * y) % 6)
    ), registry);
    bombs.forEach(([x, y]) => board.replaceWithSpecial("bomb", { x, y }));
    let seed = 12345;
    board.random = () => {
        seed = (1664525 * seed + 1013904223) >>> 0;
        return seed / 4294967296;
    };
    const engine = new ResolutionEngine({
        board, specialTileRegistry: registry, matchAnalyzer: new MatchAnalyzer()
    });
    return { board, registry, engine };
}

function firstClear(events) {
    return events.find(event => event.type === "clear");
}

function activations(events) {
    return events.flatMap(event => event.activations ?? []);
}

function square(board, centers, radius) {
    return board.positions().filter(position => centers.some(([x, y]) =>
        Math.abs(position.x - x) <= radius && Math.abs(position.y - y) <= radius
    )).map(({ x, y }) => `${x},${y}`).sort();
}

function assertClear(events, expected) {
    const tiles = firstClear(events).tiles;
    assert.deepEqual(tiles.map(({ position: { x, y } }) => `${x},${y}`).sort(), expected);
    assert.equal(new Set(tiles.map(tile => tile.id)).size, tiles.length);
}

function shapeBoard(shape) {
    const registry = createRegistry();
    const rows = Array.from({ length: 5 }, (_, y) =>
        Array.from({ length: 5 }, (_, x) => 1 + (x + 2 * y) % 5)
    );
    shape.forEach(([x, y]) => { rows[y + 1][x + 1] = 0; });
    return { registry, board: createBoardFromRows(rows, registry) };
}

for (const [name, shape] of [
    ["L", [[0, 0], [0, 1], [0, 2], [1, 2], [2, 2]]],
    ["T", [[0, 0], [1, 0], [2, 0], [1, 1], [1, 2]]]
]) {
    for (let rotation = 0; rotation < 4; rotation++) {
        test(`${name} match creates a bomb in rotation ${rotation}`, () => {
            let rotated = shape;
            for (let turn = 0; turn < rotation; turn++) {
                rotated = rotated.map(([x, y]) => [2 - y, x]);
            }
            const { board, registry } = shapeBoard(rotated);
            const { clusters } = new MatchAnalyzer().analyze(board);
            assert.equal(clusters.length, 1);
            assert.equal(clusters[0].tiles.length, 5);
            const candidate = registry.evaluateCreation(clusters[0], {});
            assert.equal(candidate.type, "bomb");
            assert.ok(clusters[0].runs.every(run => run.positions.some(position =>
                position.x === candidate.position.x && position.y === candidate.position.y
            )));
        });
    }
}

test("creation prefers the moved matching gem, then the other gem, and ignores stale swaps in cascades", () => {
    const { board, registry } = shapeBoard([[0, 0], [0, 1], [0, 2], [1, 2], [2, 2]]);
    const cluster = new MatchAnalyzer().analyze(board).clusters[0];
    const moved = { x: 3, y: 3 };
    const outside = { x: 4, y: 3 };
    for (const swap of [{ toA: moved, toB: outside }, { toA: outside, toB: moved }]) {
        assert.deepEqual(registry.evaluateCreation(cluster, { cascadeDepth: 0, swap }).position, moved);
        assert.deepEqual(registry.evaluateCreation(cluster, { cascadeDepth: 1, swap }).position, { x: 1, y: 3 });
    }
});

test("larger intersecting matches create exactly one bomb", () => {
    const { board, registry } = shapeBoard([
        [0, 1], [1, 1], [2, 1], [3, 1], [1, 0], [1, 2], [1, 3]
    ]);
    const clusters = new MatchAnalyzer().analyze(board).clusters;
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0].tiles.length, 7);
    assert.deepEqual(registry.evaluateCreation(clusters[0], {}), {
        type: "bomb", position: { x: 2, y: 2 }
    });
});

test("a player swap creates one bomb at the moved gem without detonating it", () => {
    const { board, engine } = fixture(7, 7);
    board.getAllTiles().forEach(tile => {
        tile.matchKey = 1 + (tile.position.x + 2 * tile.position.y) % 5;
    });
    const shape = [[2, 2], [3, 2], [4, 2], [2, 3], [2, 4]];
    shape.forEach(([x, y]) => { board.get({ x, y }).matchKey = 0; });
    // Move the corner away so neither arm matches until the player swaps it in.
    board.swap({ x: 2, y: 2 }, { x: 2, y: 1 });
    assert.equal(new MatchAnalyzer().analyze(board).clusters.length, 0);
    const result = engine.dispatchSwap({ x: 2, y: 1 }, { x: 2, y: 2 });
    const spawns = result.events.flatMap(event => event.type === "spawn-special" ? event.tiles : []);
    assert.equal(result.accepted, true);
    assert.equal(spawns.length, 1);
    assert.deepEqual(spawns[0].position, { x: 2, y: 2 });
    assert.equal(spawns[0].type, "bomb");
    assert.equal(activations(result.events).length, 0);
    assert.equal(board.getById(spawns[0].id)?.type, "bomb");
});

test("bomb refill cascades can create a new bomb which survives until a later action", () => {
    const { board, engine } = fixture(5, 5, [[2, 2]]);
    const refill = Array.from({ length: 5 }, (_, y) =>
        Array.from({ length: 5 }, (_, x) => 1 + (x + 2 * y) % 5)
    );
    [[1, 1], [1, 2], [1, 3], [2, 3], [3, 3]].forEach(([x, y]) => { refill[y][x] = 0; });
    const values = Array.from({ length: 5 }, (_, x) => refill.map(row => row[x])).flat();
    const fallback = board.random;
    board.random = () => values.length ? (values.shift() + 0.5) / 6 : fallback();
    const { events } = engine.dispatchTap({ x: 2, y: 2 });
    const spawned = events.find(event => event.type === "spawn-special").tiles[0];
    assert.deepEqual(spawned.position, { x: 1, y: 3 });
    assert.ok(events.findIndex(event => event.type === "spawn-special") >
        events.findIndex(event => event.type === "refill"));
    assert.equal(activations(events).length, 1);
    const survivor = board.getById(spawned.id);
    assert.equal(survivor?.type, "bomb");
    assert.equal(new MatchAnalyzer().analyze(board).clusters.length, 0);
    assert.equal(board.getAllTiles().length, board.rows * board.cols);
    const next = engine.dispatchTap(survivor.position);
    assert.equal(next.accepted, true);
    assert.equal(activations(next.events)[0].tileId, spawned.id);
});

test("tap clears exactly the centered 5x5 including the bomb and diagonal corners", () => {
    const { board, engine } = fixture(11, 11, [[5, 5]]);
    const id = board.get({ x: 5, y: 5 }).id;
    const expected = square(board, [[5, 5]], 2);
    const result = engine.dispatchTap({ x: 5, y: 5 });
    assert.equal(result.accepted, true);
    assertClear(result.events, expected);
    assert.equal(expected.length, 25);
    assert.equal(board.getById(id), null);
    assert.deepEqual(activations(result.events).map(item => item.tileId), [id]);
});

for (const [name, rows, cols, origin, count] of [
    ["corner", 7, 7, [0, 0], 9],
    ["edge", 7, 7, [0, 3], 15],
    ["one cell", 1, 1, [0, 0], 1],
    ["narrow board", 7, 1, [0, 3], 5]
]) {
    test(`blast clips correctly at ${name}`, () => {
        const { board, engine } = fixture(rows, cols, [origin]);
        const expected = square(board, [origin], 2);
        const result = engine.dispatchTap({ x: origin[0], y: origin[1] });
        assert.equal(result.accepted, true);
        assert.equal(expected.length, count);
        assertClear(result.events, expected);
    });
}

test("blast plans skip empty cells and unsupported triggers", () => {
    const { board } = fixture(7, 7, [[3, 3]]);
    board.removeAt({ x: 2, y: 2 });
    const bomb = board.get({ x: 3, y: 3 });
    const plan = bomb.getActivationPlan({ trigger: ActivationTrigger.SPECIAL_CLEAR }, board);
    assert.equal(plan.targets.length, 24);
    assert.equal(bomb.getActivationPlan({ trigger: ActivationTrigger.GENERIC }, board), null);
});

for (const [name, from, to, bombPosition, origin] of [
    ["bomb moved right", [4, 5], [5, 5], [4, 5], [5, 5]],
    ["bomb moved left", [5, 5], [4, 5], [5, 5], [4, 5]],
    ["bomb moved down", [5, 4], [5, 5], [5, 4], [5, 5]],
    ["bomb moved up", [5, 5], [5, 4], [5, 5], [5, 4]],
    ["normal gem moved onto bomb", [4, 5], [5, 5], [5, 5], [4, 5]]
]) {
    test(`swap activates without a color match: ${name}`, () => {
        const { board, engine } = fixture(11, 11, [bombPosition]);
        const expected = square(board, [origin], 2);
        const result = engine.dispatchSwap({ x: from[0], y: from[1] }, { x: to[0], y: to[1] });
        assert.equal(result.accepted, true);
        assert.equal(result.events[0].type, "swap");
        assertClear(result.events, expected);
        assert.deepEqual(result.events.find(event => event.type === "effects").effects[0].origin,
            { x: origin[0], y: origin[1] });
    });
}

for (const [from, to] of [
    [[5, 5], [6, 5]], [[6, 5], [5, 5]], [[5, 5], [5, 6]], [[5, 6], [5, 5]], [[0, 0], [1, 0]]
]) {
    test(`bomb combo centers on destination ${to} when swapping from ${from}`, () => {
        const { board, engine } = fixture(13, 13, [from, to]);
        const ids = [from, to].map(([x, y]) => board.get({ x, y }).id);
        const expected = square(board, [to], 4);
        const result = engine.dispatchSwap({ x: from[0], y: from[1] }, { x: to[0], y: to[1] });
        assert.equal(result.accepted, true);
        assertClear(result.events, expected);
        const combo = activations(result.events);
        assert.equal(combo.length, 1);
        assert.equal(combo[0].trigger, ActivationTrigger.COMBO);
        assert.deepEqual(combo[0].consumedTileIds, ids);
        ids.forEach(id => assert.equal(board.getById(id), null));
        assert.equal(result.events.flatMap(event => event.effects ?? []).length, 1);
        assert.equal(result.events.find(event => event.type === "effects").effects[0].radius, 4);
    });
}

test("multi-hop chain reaches a bomb beyond the initial blast before any gravity or refill", () => {
    const bombs = [[2, 5], [4, 5], [6, 5], [8, 5]];
    const { board, engine } = fixture(11, 13, bombs);
    const ids = bombs.map(([x, y]) => board.get({ x, y }).id);
    const expected = square(board, bombs, 2);
    const { events } = engine.dispatchTap({ x: 2, y: 5 });
    assertClear(events, expected);
    assert.deepEqual(activations(events).map(item => item.tileId), ids);
    assert.deepEqual(activations(events).map(item => item.trigger), [
        ActivationTrigger.TAP, ...Array(3).fill(ActivationTrigger.SPECIAL_CLEAR)
    ]);
    assert.deepEqual(events.slice(0, 9).map(event => event.type), [
        "activate", "effects", "activate", "effects", "activate", "effects", "activate", "effects", "clear"
    ]);
    assert.ok(events.findIndex(event => event.type === "drop") > 8);
    assert.ok(events.findIndex(event => event.type === "refill") > 8);
    ids.forEach(id => assert.equal(board.getById(id), null));
});

test("branching, overlapping, cyclic chains activate and clear each tile only once", () => {
    const bombs = [[3, 3], [5, 3], [3, 5], [5, 5], [7, 5]];
    const { board, engine } = fixture(11, 11, bombs);
    const ids = bombs.map(([x, y]) => board.get({ x, y }).id).sort();
    const expected = square(board, bombs, 2);
    const { events } = engine.dispatchTap({ x: 3, y: 3 });
    assertClear(events, expected);
    assert.deepEqual(activations(events).map(item => item.tileId).sort(), ids);
    assert.deepEqual(events.filter(event => event.type === "effects").map(event => event.effects.length), [1, 3, 1]);
});

test("diagonal bomb chains, but a bomb outside blast reach only wiggles and survives", () => {
    const { board, engine } = fixture(11, 13, [[3, 3], [5, 5], [8, 5]]);
    const untouched = board.get({ x: 8, y: 5 }).id;
    const expected = square(board, [[3, 3], [5, 5]], 2);
    const { events } = engine.dispatchTap({ x: 3, y: 3 });
    assertClear(events, expected);
    assert.equal(activations(events).length, 2);
    assert.equal(board.getById(untouched)?.type, "bomb");
    assert.ok(!activations(events).some(item => item.tileId === untouched));
});

test("combo triggers ordinary bombs beyond its center without recombining them", () => {
    const { board, engine } = fixture(13, 15, [[4, 6], [5, 6], [9, 6], [11, 6]]);
    const expected = Array.from(new Set([
        ...square(board, [[5, 6]], 4), ...square(board, [[9, 6], [11, 6]], 2)
    ])).sort();
    const { events } = engine.dispatchSwap({ x: 4, y: 6 }, { x: 5, y: 6 });
    assertClear(events, expected);
    assert.deepEqual(activations(events).map(item => item.trigger), [
        ActivationTrigger.COMBO, ActivationTrigger.SPECIAL_CLEAR, ActivationTrigger.SPECIAL_CLEAR
    ]);
    assert.deepEqual(events.flatMap(event => event.effects ?? []).map(effect => effect.radius), [4, 2, 2]);
});

test("ordinary generic clears can trigger bombs through the same chain resolver", () => {
    const { board, engine } = fixture(9, 9, [[2, 4], [4, 4]]);
    const expected = square(board, [[2, 4], [4, 4]], 2);
    const result = engine.dispatchGeneric([{ targets: [{ x: 2, y: 4 }] }]);
    assert.equal(result.accepted, true);
    assertClear(result.events, expected);
    assert.equal(activations(result.events).filter(item => item.trigger === ActivationTrigger.SPECIAL_CLEAR).length, 2);
});

for (const [name, action, bombs, blocked] of [
    ["source", "tap", [[2, 5]], 2],
    ["blast", "tap", [[2, 5]], 4],
    ["distant chain", "tap", [[2, 5], [4, 5], [6, 5]], 8],
    ["swapped bomb chain", "swap", [[2, 5], [5, 5]], 7],
    ["combo reach", "swap", [[2, 5], [3, 5]], 7]
]) {
    test(`busy ${name} column rejects the whole action without mutation`, () => {
        const { board, engine } = fixture(11, 17, bombs);
        const before = board.getAllTiles().map(tile => tile.snapshot());
        const nextId = board.nextId;
        let randomCalls = 0;
        board.random = () => { randomCalls++; return 0; };
        const context = { blockedColumns: new Set([blocked]) };
        const result = action === "tap"
            ? engine.dispatchTap({ x: 2, y: 5 }, context)
            : engine.dispatchSwap({ x: 2, y: 5 }, { x: 3, y: 5 }, context);
        assert.deepEqual(result, { accepted: false, events: [] });
        assert.deepEqual(board.getAllTiles().map(tile => tile.snapshot()), before);
        assert.equal(board.nextId, nextId);
        assert.equal(randomCalls, 0);
    });
}

test("unrelated locked columns remain playable around and untouched by a bomb chain", () => {
    const { board, engine } = fixture(11, 17, [[2, 5], [4, 5]]);
    const before = board.getAllTiles().filter(tile => tile.position.x === 16).map(tile => tile.snapshot());
    const result = engine.dispatchTap({ x: 2, y: 5 }, { blockedColumns: new Set([16]) });
    assert.equal(result.accepted, true);
    assert.equal(collectEventColumns(result.events).has(16), false);
    assert.deepEqual(board.getAllTiles().filter(tile => tile.position.x === 16).map(tile => tile.snapshot()), before);
});

test("normal taps and nonadjacent bomb swaps have no effect", () => {
    const { board, engine } = fixture(7, 7, [[3, 3]]);
    const before = board.getAllTiles().map(tile => tile.snapshot());
    assert.deepEqual(engine.dispatchTap({ x: 0, y: 0 }), { accepted: false, events: [] });
    assert.deepEqual(engine.dispatchSwap({ x: 3, y: 3 }, { x: 5, y: 3 }), { accepted: false, events: [] });
    assert.deepEqual(board.getAllTiles().map(tile => tile.snapshot()), before);
});

for (const combo of [false, true]) {
    const width = combo ? 9 : 5;
    test(`a ${width}-column blast allows a second bomb in the next disjoint range`, () => {
        const center = Math.floor(width / 2);
        const bombs = [[center, 2], [width + 2, 2]];
        if (combo) bombs.push([center - 1, 2]);
        const { board, engine } = fixture(5, width + 5, bombs);
        // Replace each cleared column with its original pattern to avoid cascades.
        let draw = 0;
        board.random = () => {
            const index = draw++;
            return (Math.floor(index / 5) + 2 * (index % 5)) % 6 / 6;
        };
        const target = { x: center, y: 2 };
        const first = combo ? engine.dispatchSwap({ x: center - 1, y: 2 }, target)
            : engine.dispatchTap(target);
        assert.ok(first.accepted);
        const blockedColumns = collectEventColumns(first.events);
        assert.deepEqual(blockedColumns, new Set(Array.from({ length: width }, (_, i) => i)));
        const second = engine.dispatchTap({ x: width + 2, y: 2 }, { blockedColumns });
        assert.ok(second.accepted);
        assert.deepEqual(collectEventColumns(second.events),
            new Set(Array.from({ length: 5 }, (_, i) => width + i)));
    });
}

test("bomb pulses skip busy columns and release neighbors when a swap starts", async () => {
    const { board } = fixture(9, 9, [[4, 4]]);
    const event = board.get({ x: 4, y: 4 }).getActivationPlan({ trigger: ActivationTrigger.TAP }, board).effects[0];
    const sprites = new Map(board.getAllTiles().map(tile => [tile.id, {
        scene: {}, x: tile.position.x * 80, y: tile.position.y * 80
    }]));
    const scene = {
        events: new EventEmitter(),
        columnLocks: { isLocked: x => x >= 2 && x <= 7 },
        cameras: { main: { getPostPipeline: () => null } },
        add: { graphics: () => ({
            setDepth() { return this; }, clear() {}, fillStyle() {}, fillCircle() {}, destroy() {}
        }) }
    };
    const free = sprites.get(board.get({ x: 1, y: 4 }).id);
    const busy = sprites.get(board.get({ x: 7, y: 4 }).id);
    const hit = sprites.get(board.get({ x: 5, y: 4 }).id);
    await new BombExplosionEffect().play([event], {
        getSprite: id => sprites.get(id),
        positionToPixel: position => position,
        tween({ targets, onUpdate }) {
            targets.elapsed = 150;
            onUpdate();
            assert.ok(hit.x > 400);
            assert.equal(busy.x, 560);
            assert.ok(free.x < 80);
            scene.events.emit("columns-locked", new Set([1]));
            assert.equal(free.x, 80);
            free.x = 100;
            onUpdate();
            assert.equal(free.x, 100);
        }
    }, scene);
    assert.equal(free.x, 100);
    assert.equal(hit.x, 400);
    assert.equal(scene.events.listenerCount("columns-locked"), 0);
});
