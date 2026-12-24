import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import BombExplosionEffect from "../docs/assets/js/specials/bomb/BombExplosionEffect.js";
import BombComboRule from "../docs/assets/js/specials/bomb/BombComboRule.js";
import createBombPlan from "../docs/assets/js/specials/bomb/createBombPlan.js";
import { createBoardFromRows } from "./helpers.js";

function fixture() {
    const board = createBoardFromRows(Array.from({ length: 11 }, () => Array(11).fill(0)));
    const at = (x, y) => board.get({ x, y });
    const pixel = ({ x, y }) => ({ x: 40 + x * 80, y: 40 + y * 80 });
    const sprites = new Map();
    const view = {
        tileWidth: 80, positionToPixel: pixel,
        getSprite(id) {
            if (!sprites.has(id)) sprites.set(id, {
                ...pixel(board.getById(id).position),
                scene: {}, visible: true, scaleX: 0.3, scaleY: 0.32,
                setScale(x, y) { this.scaleX = x; this.scaleY = y; },
                setPosition(x, y) { this.x = x; this.y = y; },
                setVisible(value) { this.visible = value; }
            });
            return sprites.get(id);
        }
    };
    const sprite = (x, y) => view.getSprite(at(x, y).id);
    const graphics = {
        clear() {}, fillStyle() {}, fillCircle() {}, fillTriangle() {},
        setDepth() { return this; }, destroy() { this.destroyed = true; }
    };
    const pipeline = { channels: new Map() };
    let clock;
    const scene = {
        events: new EventEmitter(),
        cameras: { main: { getPostPipeline: () => pipeline } },
        add: { graphics: () => graphics },
        tweens: { add(config) { clock = config; return { remove() {} }; } }
    };
    const advance = elapsed => {
        clock.targets.elapsed = elapsed;
        clock.onUpdate();
        if (elapsed >= clock.duration) clock.onComplete();
    };
    const blast = (x, y, startMs = 0) => ({
        ...createBombPlan({ origin: { x, y }, sourceTileId: at(x, y).id }, board).effects[0],
        startMs
    });
    return { board, scene, view, sprite, advance, blast, graphics, pipeline };
}

test("double bomb consumes both sprites, clears its corners and restores surviving neighbors", async () => {
    const { board, scene, view, sprite, advance, pipeline, graphics } = fixture();
    const toA = { x: 5, y: 5 };
    const a = board.replaceWithSpecial("bomb", toA);
    const b = board.replaceWithSpecial("bomb", { x: 4, y: 5 });
    const plan = new BombComboRule().evaluate(a, b, { swap: { toA } }, board);
    const playing = new BombExplosionEffect().play(plan.effects, view, scene);
    assert.equal(sprite(5, 5).visible, false);
    assert.equal(sprite(4, 5).visible, false);
    advance(119);
    assert.equal(sprite(9, 9).scaleX, 0.3);
    advance(264);
    assert.ok(sprite(9, 9).scaleX < 0.3);
    assert.ok(sprite(10, 5).x > 840 && sprite(10, 5).x <= 850);
    advance(432);
    await playing;
    assert.equal(sprite(10, 5).x, 840);
    assert.equal(sprite(10, 5).visible, true);
    assert.equal(sprite(9, 9).visible, false);
    assert.equal(pipeline.channels.size, 0);
    assert.equal(graphics.destroyed, true);
});

test("overlapping bombs keep independent ripples and restore partially cleared tiles on shutdown", async () => {
    const { scene, view, sprite, advance, blast, pipeline, graphics } = fixture();
    const playing = new BombExplosionEffect().play([blast(0, 0), blast(2, 0, 60)], view, scene);
    advance(59);
    assert.equal(sprite(2, 0).visible, true);
    advance(60);
    assert.equal(sprite(2, 0).visible, false);
    assert.deepEqual(pipeline.channels.get(graphics).map(w => w.x), [40, 200]);
    advance(240);
    assert.equal(sprite(1, 0).visible, false);
    scene.events.emit("shutdown");
    await playing;
    for (let x = 0; x <= 5; x++) {
        const s = sprite(x, 0);
        assert.deepEqual([s.x, s.y, s.scaleX, s.scaleY, s.visible], [40 + x * 80, 40, 0.3, 0.32, true]);
    }
    assert.equal(pipeline.channels.size, 0);
    assert.equal(scene.events.listenerCount("shutdown"), 0);
});

test("a rocket and a bomb clear each shared gem through the earliest effect only", async () => {
    const { default: EffectRegistry } = await import("../docs/assets/js/effects/EffectRegistry.js");
    const { default: RocketLaunchEffect } = await import("../docs/assets/js/specials/rocket/RocketLaunchEffect.js");
    const { board, scene, view, sprite, advance, blast } = fixture();
    const registry = new EffectRegistry();
    const rocket = board.replaceWithSpecial("rocket", { x: 0, y: 5 }, { orientation: "horizontal" });
    const launch = rocket.getActivationPlan({ trigger: "tap" }, board).effects[0];
    const bomb = blast(3, 5);
    bomb.startMs = 60 + 360 * Math.sqrt(2.2 / 11);
    const player = new RocketLaunchEffect();
    let owners;
    player.play = async (events, view, scene, wave, hits) => { owners = hits; };
    registry.register("rocket-launch", player);
    registry.register("bomb-explosion", new BombExplosionEffect());
    const playing = registry.play([launch, bomb], view, scene);
    const owner = x => owners.get(board.get({ x, y: 5 }).id);
    assert.equal(owner(2), launch);
    assert.equal(owner(5), bomb);
    advance(700);
    await playing;
    assert.equal(sprite(2, 5).visible, true, "the bomb left the earlier rocket hit alone");
    assert.equal(sprite(5, 5).visible, false);
});

test("bomb pulses skip busy columns and release neighbors when a swap starts", async () => {
    const { scene, view, sprite, advance, blast } = fixture();
    scene.columnLocks = { isLocked: x => x >= 3 && x <= 8 };
    const free = sprite(2, 5);
    const busy = sprite(8, 5);
    const playing = new BombExplosionEffect().play([blast(5, 5)], view, scene);
    advance(150);
    assert.ok(sprite(6, 5).x > 520);
    assert.equal(busy.x, 680);
    assert.ok(free.x < 200);
    scene.events.emit("columns-locked", new Set([2]));
    assert.equal(free.x, 200);
    free.x = 225;
    advance(210);
    assert.equal(free.x, 225);
    advance(432);
    await playing;
    assert.equal(free.x, 225);
    assert.equal(scene.events.listenerCount("columns-locked"), 0);
});
