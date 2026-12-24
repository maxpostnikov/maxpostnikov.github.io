import assert from "node:assert/strict";
import test from "node:test";
import EffectRegistry from "../docs/assets/js/effects/EffectRegistry.js";

test("groups generic effect events by type and awaits each player", async () => {
    const calls = [];
    const registry = new EffectRegistry();
    registry.register("spark", {
        play: async (events, boardView, scene) => {
            calls.push({ events, boardView, scene });
        }
    });
    const boardView = { name: "view" };
    const scene = { name: "scene" };

    await registry.play([
        { type: "spark", source: "tile" },
        { type: "spark", source: "inventory-booster" }
    ], boardView, scene);

    assert.equal(calls.length, 1);
    assert.deepEqual(
        calls[0].events.map(event => event.source),
        ["tile", "inventory-booster"]
    );
    assert.equal(calls[0].boardView, boardView);
    assert.equal(calls[0].scene, scene);
});

test("the view overlaps chain stages and waits for every player before clearing", async () => {
    const { default: PhaserBoardView } = await import("../docs/assets/js/view/PhaserBoardView.js");
    const registry = new EffectRegistry();
    const calls = [];
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    registry.register("first", {
        contacts: () => [{ tileId: "b", delay: 42 }],
        play: async ([event]) => {
            calls.push(event.startMs);
            await pending;
        }
    });
    registry.register("second", {
        contacts: () => [],
        play: async ([event]) => calls.push(event.startMs)
    });
    const view = Object.create(PhaserBoardView.prototype);
    view.effectRegistry = registry;
    view.clearTiles = async () => calls.push("clear");
    const playback = view.playEvents([
        { type: "effects", effects: [{ type: "first", sourceTileId: "a" }] },
        { type: "activate" },
        { type: "effects", effects: [{ type: "second", sourceTileId: "b" }] },
        { type: "clear", tiles: [] }
    ]);
    await Promise.resolve();
    assert.deepEqual(calls, [0, 42]);
    finish();
    await playback;
    assert.deepEqual(calls, [0, 42, "clear"]);
});
