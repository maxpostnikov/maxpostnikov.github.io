import assert from "node:assert/strict";
import test from "node:test";
import EffectRegistry from "../docs/assets/js/effects/EffectRegistry.js";
import BombExplosionEffect from "../docs/assets/js/specials/bomb/BombExplosionEffect.js";
import RocketLaunchEffect from "../docs/assets/js/specials/rocket/RocketLaunchEffect.js";
import MatchAnalyzer from "../docs/assets/js/model/MatchAnalyzer.js";
import ResolutionEngine from "../docs/assets/js/model/ResolutionEngine.js";
import { ActivationTrigger } from "../docs/assets/js/model/Tile.js";
import { collectEventColumns } from "../docs/assets/js/model/BoardEventColumns.js";
import { createBoardFromRows, createRegistry, tilePositions } from "./helpers.js";

function fixture(rows = 9, cols = 11, specials = []) {
    const registry = createRegistry();
    const board = createBoardFromRows(Array.from({ length: rows }, (_, y) =>
        Array.from({ length: cols }, (_, x) => (x + 2 * y) % 6)
    ), registry);
    specials.forEach(([x, y, kind]) => board.replaceWithSpecial(
        kind === "B" ? "bomb" : "rocket", { x, y },
        { orientation: kind === "H" ? "horizontal" : "vertical" }
    ));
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

const activations = events => events.flatMap(event => event.activations ?? []);
const effects = events => events.flatMap(event => event.effects ?? []);
const firstClear = events => events.find(event => event.type === "clear");
const positions = (board, predicate) => board.positions().filter(predicate)
    .map(({ x, y }) => `${x},${y}`).sort();

function assertClear(events, expected) {
    const event = firstClear(events);
    assert.deepEqual(tilePositions(event), expected);
    assert.equal(new Set(event.tiles.map(tile => tile.id)).size, event.tiles.length);
}

for (const orientation of ["horizontal", "vertical"]) {
    for (const length of [3, 4, 5, 6]) {
        test(`${orientation} run of ${length} creates ${length >= 4 ? "one rocket" : "no special"}`, () => {
            const registry = createRegistry();
            const rows = orientation === "horizontal" ? [Array(length).fill(0)]
                : Array.from({ length }, () => [0]);
            const board = createBoardFromRows(rows, registry);
            const cluster = new MatchAnalyzer().analyze(board).clusters[0];
            const candidate = registry.evaluateCreation(cluster, {});
            const middle = Math.floor((length - 1) / 2);
            assert.deepEqual(candidate, length < 4 ? null : {
                type: "rocket",
                position: orientation === "horizontal" ? { x: middle, y: 0 } : { x: 0, y: middle },
                options: { orientation }
            });
        });
    }

    test(`${orientation} creation prefers swapped gems but ignores stale cascade swaps`, () => {
        const registry = createRegistry();
        const rows = orientation === "horizontal" ? [[0, 0, 0, 0]] : [[0], [0], [0], [0]];
        const cluster = new MatchAnalyzer().analyze(createBoardFromRows(rows)).clusters[0];
        const moved = orientation === "horizontal" ? { x: 3, y: 0 } : { x: 0, y: 3 };
        const outside = { x: 7, y: 7 };
        for (const swap of [{ toA: moved, toB: outside }, { toA: outside, toB: moved }]) {
            assert.deepEqual(registry.evaluateCreation(cluster, { cascadeDepth: 0, swap }).position, moved);
            assert.deepEqual(registry.evaluateCreation(cluster, { cascadeDepth: 1, swap }).position,
                orientation === "horizontal" ? { x: 1, y: 0 } : { x: 0, y: 1 });
        }
    });

    test(`${orientation} swap creates a rocket before gravity that survives the creation wave`, () => {
        const { board, engine } = fixture(8, 8);
        board.getAllTiles().forEach(tile => {
            tile.matchKey = 1 + (tile.position.x + 2 * tile.position.y) % 5;
        });
        const line = Array.from({ length: 4 }, (_, i) => orientation === "horizontal"
            ? { x: 2 + i, y: 4 } : { x: 4, y: 2 + i });
        line.forEach(position => { board.get(position).matchKey = 0; });
        const to = line[1];
        const from = orientation === "horizontal" ? { x: to.x, y: to.y - 1 } : { x: to.x - 1, y: to.y };
        board.swap(from, to);
        assert.equal(new MatchAnalyzer().analyze(board).clusters.length, 0);
        const { accepted, events } = engine.dispatchSwap(from, to);
        assert.equal(accepted, true);
        const spawnIndex = events.findIndex(event => event.type === "spawn-special");
        const spawned = events[spawnIndex].tiles[0];
        assert.deepEqual(spawned.position, to);
        assert.equal(spawned.type, "rocket");
        assert.equal(spawned.orientation, orientation);
        assert.equal(spawned.appearance.frame, orientation === "horizontal" ? 7 : 8);
        assert.equal(board.getById(spawned.id)?.orientation, orientation);
        assert.ok(spawnIndex < events.findIndex(event => event.type === "drop"));
        assert.ok(spawnIndex < events.findIndex(event => event.type === "refill"));
        assert.ok(!activations(events).some(item => item.tileId === spawned.id));
    });

    test(`${orientation} rocket refill cascade can create a surviving rocket`, () => {
        const horizontal = orientation === "horizontal";
        const { board, engine } = fixture(horizontal ? 1 : 4, horizontal ? 4 : 1, [[0, 0, horizontal ? "H" : "V"]]);
        let calls = 0;
        const fallback = board.random;
        board.random = () => calls++ < 4 ? 0 : fallback();
        const { events } = engine.dispatchTap({ x: 0, y: 0 });
        const spawned = events.find(event => event.type === "spawn-special").tiles[0];
        assert.equal(spawned.orientation, orientation);
        assert.deepEqual(spawned.position, horizontal ? { x: 1, y: 0 } : { x: 0, y: 1 });
        assert.ok(board.getById(spawned.id));
        assert.equal(activations(events).length, 1);
        assert.ok(events.findIndex(event => event.type === "spawn-special") >
            events.findIndex(event => event.type === "refill"));
    });
}

test("bomb intersections outrank rocket creation even when both arms have four gems", () => {
    const { board, registry } = fixture(8, 8);
    board.getAllTiles().forEach(tile => {
        tile.matchKey = 1 + (tile.position.x + 2 * tile.position.y) % 5;
    });
    [[2, 3], [3, 3], [4, 3], [5, 3], [3, 2], [3, 4], [3, 5]].forEach(([x, y]) => {
        board.get({ x, y }).matchKey = 0;
    });
    const clusters = new MatchAnalyzer().analyze(board).clusters;
    assert.equal(clusters.length, 1);
    assert.equal(registry.evaluateCreation(clusters[0], {}).type, "bomb");
});

test("rocket directions are required, remain in snapshots, and break color matches", () => {
    const registry = createRegistry();
    for (const orientation of [undefined, "diagonal"]) {
        assert.throws(() => registry.create("rocket", { id: "bad", position: { x: 0, y: 0 }, orientation }),
            /Invalid rocket orientation/);
    }
    for (const kind of ["H", "V"]) {
        const board = createBoardFromRows([[0, 0, kind, 0, 0]]);
        const rocket = board.get({ x: 2, y: 0 });
        assert.equal(rocket.isSpecial, true);
        assert.equal(rocket.matchKey, null);
        assert.equal(rocket.wildcard, false);
        assert.equal(rocket.snapshot().orientation, kind === "H" ? "horizontal" : "vertical");
        assert.equal(new MatchAnalyzer().analyze(board).clusters.length, 0);
        assert.equal(rocket.getActivationPlan({ trigger: ActivationTrigger.GENERIC }, board), null);
    }
});

for (const kind of ["H", "V"]) {
    for (const [rows, cols, x, y] of [[9, 11, 5, 4], [5, 7, 0, 0], [5, 7, 6, 4], [1, 1, 0, 0], [1, 7, 3, 0], [7, 1, 0, 3]]) {
        test(`${kind} tap clears exact line on ${cols}x${rows} at ${x},${y}`, () => {
            const { board, engine } = fixture(rows, cols, [[x, y, kind]]);
            const id = board.get({ x, y }).id;
            const expected = positions(board, p => kind === "H" ? p.y === y : p.x === x);
            const { accepted, events } = engine.dispatchTap({ x, y });
            assert.equal(accepted, true);
            assertClear(events, expected);
            assert.equal(board.getById(id), null);
            assert.deepEqual(activations(events).map(item => item.tileId), [id]);
        });
    }

    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        for (const rocketFirst of [true, false]) {
            test(`${kind} swap ${dx},${dy}, rocket first ${rocketFirst} fires from its new position`, () => {
                const origin = { x: 5, y: 4 };
                const neighbor = { x: origin.x + dx, y: origin.y + dy };
                const { board, engine } = fixture(9, 11, [[origin.x, origin.y, kind]]);
                const expected = positions(board, p => kind === "H" ? p.y === neighbor.y : p.x === neighbor.x);
                const result = engine.dispatchSwap(rocketFirst ? origin : neighbor, rocketFirst ? neighbor : origin);
                assert.equal(result.accepted, true);
                assertClear(result.events, expected);
                assert.deepEqual(effects(result.events)[0].origin, neighbor);
                assert.equal(effects(result.events)[0].lines[0].orientation, kind === "H" ? "horizontal" : "vertical");
            });
        }
    }
}

test("plans skip holes, span the complete board, and preserve captured endpoints and tiles", () => {
    const { board } = fixture(7, 8, [[3, 3, "H"]]);
    board.removeAt({ x: 1, y: 3 });
    const before = board.getAllTiles().map(tile => tile.snapshot());
    const rocket = board.get({ x: 3, y: 3 });
    const plan = rocket.getActivationPlan({ trigger: ActivationTrigger.SPECIAL_CLEAR }, board);
    assert.equal(plan.targets.length, 7);
    assert.equal(plan.effects[0].hitTiles.length, 7);
    assert.equal(plan.effects[0].affectedTiles.length, 55);
    assert.deepEqual(plan.effects[0].lines, [{
        orientation: "horizontal", origin: { x: 3, y: 3 }, from: { x: 0, y: 3 }, to: { x: 7, y: 3 }
    }]);
    assert.deepEqual(board.getAllTiles().map(tile => tile.snapshot()), before);
    const captured = structuredClone(plan);
    board.swap({ x: 3, y: 3 }, { x: 3, y: 4 });
    board.resize(8, 9);
    assert.deepEqual(plan, captured);
});

for (const [kindA, kindB] of [["H", "H"], ["H", "V"], ["V", "H"], ["V", "V"], ["H", "B"], ["B", "H"], ["V", "B"], ["B", "V"]]) {
    for (const [from, to] of [
        [{ x: 4, y: 4 }, { x: 5, y: 4 }],
        [{ x: 5, y: 4 }, { x: 4, y: 4 }],
        [{ x: 4, y: 3 }, { x: 4, y: 4 }],
        [{ x: 4, y: 4 }, { x: 4, y: 3 }],
        [{ x: 1, y: 0 }, { x: 0, y: 0 }]
    ]) {
        test(`${kindA}+${kindB} combo from ${from.x},${from.y} to ${to.x},${to.y}`, () => {
            const { board, engine } = fixture(9, 11, [[from.x, from.y, kindA], [to.x, to.y, kindB]]);
            const ids = [board.get(from).id, board.get(to).id];
            const radius = kindA === "B" || kindB === "B" ? 1 : 0;
            const expected = positions(board, p => Math.abs(p.x - to.x) <= radius || Math.abs(p.y - to.y) <= radius);
            const { accepted, events } = engine.dispatchSwap(from, to);
            assert.equal(accepted, true);
            assertClear(events, expected);
            const combo = activations(events);
            assert.equal(combo.length, 1);
            assert.equal(combo[0].trigger, ActivationTrigger.COMBO);
            assert.deepEqual(combo[0].consumedTileIds, ids);
            ids.forEach(id => assert.equal(board.getById(id), null));
            assert.equal(effects(events).length, 1);
            assert.deepEqual(effects(events)[0].origin, to);
            assert.equal(effects(events)[0].lines.length, radius === 0 ? 2 : to.x === 0 ? 4 : 6);
        });
    }
}

for (const [rows, cols] of [[1, 2], [2, 1]]) {
    test(`rocket-bomb combo clips on a ${cols}x${rows} board`, () => {
        const to = { x: cols - 1, y: rows - 1 };
        const { board, engine } = fixture(rows, cols, [[0, 0, "H"], [to.x, to.y, "B"]]);
        const expected = positions(board, () => true);
        assertClear(engine.dispatchSwap({ x: 0, y: 0 }, to).events, expected);
    });
}

test("mixed cyclic chains activate once, union their clears, and complete before gravity", () => {
    const specials = [[1, 4, "H"], [5, 4, "V"], [5, 2, "B"], [7, 3, "H"], [9, 3, "V"]];
    const { board, engine } = fixture(9, 11, specials);
    const ids = specials.map(([x, y]) => board.get({ x, y }).id).sort();
    const expected = positions(board, p => p.y === 4 || p.x === 5 || p.y === 3 || p.x === 9 ||
        (Math.abs(p.x - 5) <= 2 && Math.abs(p.y - 2) <= 2));
    const { events } = engine.dispatchTap({ x: 1, y: 4 });
    assertClear(events, expected);
    assert.deepEqual(activations(events).map(item => item.tileId).sort(), ids);
    assert.equal(events.filter(event => event.type === "effects").length, 5);
    const clearIndex = events.findIndex(event => event.type === "clear");
    assert.ok(events.slice(0, clearIndex).every(event => ["activate", "effects"].includes(event.type)));
    assert.ok(events.findIndex(event => event.type === "drop") > clearIndex);
    assert.ok(events.findIndex(event => event.type === "refill") > clearIndex);
});

test("a combo hit triggers ordinary specials without making another combo", () => {
    const { board, engine } = fixture(11, 13, [[4, 5, "H"], [5, 5, "V"], [10, 5, "B"], [10, 7, "V"]]);
    const expected = positions(board, p => p.y === 5 || p.x === 5 || p.x === 10 ||
        (Math.abs(p.x - 10) <= 2 && Math.abs(p.y - 5) <= 2));
    const { events } = engine.dispatchSwap({ x: 4, y: 5 }, { x: 5, y: 5 });
    assertClear(events, expected);
    assert.deepEqual(activations(events).map(item => item.trigger), [
        ActivationTrigger.COMBO, ActivationTrigger.SPECIAL_CLEAR, ActivationTrigger.SPECIAL_CLEAR
    ]);
    assert.deepEqual(effects(events).map(effect => effect.type), ["rocket-launch", "bomb-explosion", "rocket-launch"]);
});

for (const [name, specials, action, blocked] of [
    ["source", [[2, 4, "V"]], "tap", 2],
    ["horizontal reach", [[2, 4, "H"]], "tap", 10],
    ["mixed chain", [[2, 4, "V"], [2, 1, "H"]], "tap", 10],
    ["bomb blast", [[2, 4, "V"], [2, 1, "B"]], "tap", 4],
    ["swapped reach", [[2, 4, "H"]], "swap", 10],
    ["rocket combo", [[2, 4, "H"], [3, 4, "V"]], "swap", 10],
    ["bomb combo", [[2, 4, "V"], [3, 4, "B"]], "swap", 10]
]) {
    test(`busy ${name} rejects without mutation, IDs, or randomness`, () => {
        const { board, engine } = fixture(9, 11, specials);
        const before = board.getAllTiles().map(tile => tile.snapshot());
        const nextId = board.nextId;
        let calls = 0;
        board.random = () => { calls++; return 0; };
        const context = { blockedColumns: new Set([blocked]) };
        const result = action === "tap" ? engine.dispatchTap({ x: 2, y: 4 }, context)
            : engine.dispatchSwap({ x: 2, y: 4 }, { x: 3, y: 4 }, context);
        assert.deepEqual(result, { accepted: false, events: [] });
        assert.deepEqual(board.getAllTiles().map(tile => tile.snapshot()), before);
        assert.equal(board.nextId, nextId);
        assert.equal(calls, 0);
    });
}

for (const x of [3, 5, 6, 8, 10]) {
    test(`vertical rockets in columns 2 and ${x} can launch concurrently`, () => {
        const { board, engine } = fixture(9, 13, [[2, 4, "V"], [x, 4, "V"]]);
        // Keep refills free of horizontal cascades.
        let row = 0;
        board.random = () => ((2 + 2 * (row++ % 9)) % 6) / 6;
        const first = engine.dispatchTap({ x: 2, y: 4 });
        assert.equal(first.accepted, true);
        const blockedColumns = collectEventColumns(first.events);
        assert.deepEqual([...blockedColumns], [2]);
        const before = board.getAllTiles().filter(tile => tile.position.x === 2);
        board.random = () => ((x + 2 * (row++ % 9)) % 6) / 6;
        const second = engine.dispatchTap({ x, y: 4 }, { blockedColumns });
        assert.equal(second.accepted, true);
        assert.deepEqual([...collectEventColumns(second.events)], [x]);
        for (const tile of before) assert.equal(board.get(tile.position), tile);
    });
}

test("generic clears trigger rockets using the shared chain resolver", () => {
    const { board, engine } = fixture(7, 7, [[3, 3, "V"]]);
    const expected = positions(board, p => p.x === 3);
    const { events } = engine.dispatchGeneric([{ targets: [{ x: 3, y: 3 }] }]);
    assertClear(events, expected);
    assert.equal(activations(events).filter(item => item.trigger === ActivationTrigger.SPECIAL_CLEAR).length, 1);
});

test("side waves capture neighboring specials without clearing or activating them", () => {
    const { board, engine } = fixture(9, 11, [[2, 4, "V"], [3, 3, "B"], [1, 3, "H"]]);
    const neighbors = [board.get({ x: 3, y: 3 }), board.get({ x: 1, y: 3 })];
    const result = engine.dispatchTap({ x: 2, y: 4 });
    assert.equal(result.accepted, true);
    assert.equal(activations(result.events).length, 1);
    for (const neighbor of neighbors) {
        assert.equal(board.getById(neighbor.id), neighbor);
        assert.ok(effects(result.events)[0].affectedTiles.some(tile => tile.tileId === neighbor.id));
        assert.ok(!firstClear(result.events).tiles.some(tile => tile.id === neighbor.id));
    }
});

function schedule(events) {
    const registry = new EffectRegistry();
    registry.register("rocket-launch", new RocketLaunchEffect());
    registry.register("bomb-explosion", new BombExplosionEffect());
    return registry.scheduleChain(events.filter(e => e.type === "effects").map(e => e.effects));
}

for (const pair of [["H", "V"], ["H", "B"], ["B", "B"]]) {
    test(pair.join("+") + " triggers a bomb and then a rocket on first contact", () => {
        const { engine } = fixture(11, 11, [
            [4, 5, pair[0]], [5, 5, pair[1]], [8, 5, "B"], [10, 7, "V"]
        ]);
        const { events } = engine.dispatchSwap({ x: 4, y: 5 }, { x: 5, y: 5 });
        const chain = schedule(events);
        const firstHit = pair[0] === "B" ? 75 : 60 + 360 * Math.sqrt(2.2 / 6);
        assert.deepEqual(chain.map(e => e.startMs), [0, firstHit, firstHit + 50]);
        assert.equal(chain[1].type, "bomb-explosion");
        assert.equal(chain[2].type, "rocket-launch");
    });
}

test("a closer bomb can trigger a distant rocket before a direct hit on the same row", () => {
    const { engine } = fixture(11, 11, [[5, 5, "H"], [6, 5, "B"], [8, 5, "V"]]);
    const chain = schedule(engine.dispatchTap({ x: 5, y: 5 }).events);
    assert.equal(chain.length, 3);
    assert.ok(Math.abs(chain[1].startMs - (60 + 360 * Math.sqrt(0.2 / 6))) < 1e-6);
    assert.equal(chain[2].startMs, chain[1].startMs + 50);
    assert.ok(chain[2].startMs < 60 + 360 * Math.sqrt(2.2 / 6));
});

test("a double bomb triggers both specials in the same square ring simultaneously", () => {
    const { engine } = fixture(11, 11, [[4, 5, "B"], [5, 5, "B"], [8, 5, "B"], [8, 7, "V"]]);
    const { events } = engine.dispatchSwap({ x: 4, y: 5 }, { x: 5, y: 5 });
    assert.deepEqual(schedule(events).map(e => e.startMs), [0, 75, 75]);
});
