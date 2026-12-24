import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import RocketLaunchEffect from "../docs/assets/js/specials/rocket/RocketLaunchEffect.js";
import { waveStrength } from "../docs/assets/js/specials/rocket/RocketWaveProfile.js";
import PhaserBoardView from "../docs/assets/js/view/PhaserBoardView.js";
import EffectRegistry from "../docs/assets/js/effects/EffectRegistry.js";
import { ActivationTrigger } from "../docs/assets/js/model/Tile.js";
import { createBoardFromRows } from "./helpers.js";

function fixture(orientation = "horizontal", origin = { x: 3, y: 3 }, size = 7) {
    const board = createBoardFromRows(Array.from({ length: size }, (_, y) =>
        Array.from({ length: size }, (_, x) => (x + 2 * y) % 6)
    ));
    const rocket = board.replaceWithSpecial("rocket", origin, { orientation });
    const event = rocket.getActivationPlan({ trigger: ActivationTrigger.TAP }, board).effects[0];
    const objects = [];
    const tweens = [];
    const makeObject = values => ({
        ...values,
        scene: {},
        visible: true,
        alpha: 1,
        scaleX: 80 / 256,
        scaleY: 80 / 256,
        setDepth(depth) { this.depth = depth; return this; },
        setScale(x, y = x) { this.scaleX = x; this.scaleY = y; return this; },
        setFlipX(value) { this.flipX = value; return this; },
        setFlipY(value) { this.flipY = value; return this; },
        setVisible(value) { this.visible = value; return this; },
        destroy() { this.destroyed = true; this.scene = null; }
    });
    const sprites = new Map(board.getAllTiles().map(tile => [
        tile.id, makeObject({ x: tile.position.x * 80 + 40, y: tile.position.y * 80 + 40 })
    ]));
    const source = sprites.get(rocket.id);
    const scene = {
        events: new EventEmitter(),
        add: {
            sprite(x, y, texture, frame) {
                const object = makeObject({ x, y, texture, frame });
                objects.push(object);
                return object;
            },
            graphics() {
                return this.layer = {
                    triangles: 0, rings: 0,
                    setDepth() { return this; },
                    clear() { this.triangles = this.rings = 0; },
                    lineStyle() {}, fillStyle() {}, fillCircle() {},
                    strokeCircle() { this.rings++; },
                    fillTriangle() { this.triangles++; },
                    destroy() { this.destroyed = true; }
                };
            },
            rectangle() { assert.fail("Rockets must not create line flashes"); }
        },
        tweens: {
            add(config) {
                const tween = { config, remove() { this.removed = true; } };
                tweens.push(tween);
                return tween;
            }
        }
    };
    const view = {
        tileWidth: 80,
        tileHeight: 80,
        tileScale: 80 / 256,
        positionToPixel: ({ x, y }) => ({ x: x * 80 + 40, y: y * 80 + 40 }),
        getSprite: id => sprites.get(id) ?? null,
        destroySprite(id) { sprites.get(id)?.destroy(); sprites.delete(id); },
        tween() { assert.fail("Already hidden gems must not animate again during clear"); }
    };
    const advance = elapsed => {
        const { config } = tweens[0];
        config.targets.elapsed = elapsed;
        config.onUpdate();
        if (elapsed >= config.duration) config.onComplete();
    };
    const spriteAt = (x, y) => sprites.get(board.get({ x, y }).id);
    return { event, board, source, scene, view, objects, tweens, advance, spriteAt };
}

for (const orientation of ["horizontal", "vertical"]) {
    test(`${orientation} launch compresses then splits into equally fast projectiles`, async () => {
        const { event, source, scene, view, objects, tweens, advance } = fixture(orientation);
        const playing = new RocketLaunchEffect().play([event], view, scene);
        assert.equal(source.visible, false);
        assert.equal(objects.length, 1);
        assert.equal(objects[0].frame, orientation === "horizontal" ? 7 : 8);
        assert.equal(objects[0].flipX, false);
        assert.equal(objects[0].flipY, false);
        advance(55);
        assert.notEqual(objects[0].scaleX, objects[0].scaleY);
        assert.equal(objects.length, 1);
        advance(240);
        assert.equal(objects.length, 2);
        const axis = orientation === "horizontal" ? "x" : "y";
        const direction = orientation === "horizontal" ? 1 : -1;
        assert.equal(objects[0][axis] - source[axis], direction * 80);
        assert.equal(objects[1][axis] - source[axis], -direction * 80);
        assert.equal(objects[1].flipX, orientation === "horizontal");
        assert.equal(objects[1].flipY, orientation === "vertical");
        assert.ok(objects.every(object => object.alpha === 1), "rockets stay visible during travel");
        advance(tweens[0].config.duration);
        await playing;
        assert.ok(objects.every(object => object.destroyed));
        assert.ok(tweens.every(tween => tween.removed));
        assert.equal(scene.events.listenerCount("shutdown"), 0);
    });

    test(`${orientation} gems pop on contact, disappear in order, and leave other cells intact`, async () => {
        const { event, source, scene, view, tweens, advance, spriteAt } = fixture(orientation);
        const inPath = distance => orientation === "horizontal"
            ? spriteAt(3 + distance, 3) : spriteAt(3, 3 - distance);
        const first = inPath(1);
        const second = inPath(2);
        const third = inPath(3);
        const opposite = inPath(-1);
        const untouched = spriteAt(0, 0);
        const scale = view.tileScale;
        const playing = new RocketLaunchEffect().play([event], view, scene);
        advance(20);
        assert.equal(first.scaleX, scale);
        advance(180);
        assert.ok(first.scaleX > scale);
        assert.equal(second.scaleX, scale);
        assert.equal(opposite.scaleX, first.scaleX);
        assert.equal(scene.add.layer.rings, 1);
        assert.ok(scene.add.layer.triangles > 0);
        advance(265);
        assert.ok(second.scaleX > scale);
        assert.equal(third.scaleX, scale);
        assert.equal(opposite.visible, true);
        assert.ok(first.scaleX < scale);
        assert.equal(first.visible, true);
        advance(350);
        assert.equal(first.visible, false);
        assert.equal(second.visible, true);
        assert.equal(third.visible, true);
        advance(445);
        assert.equal(second.visible, false);
        assert.equal(third.visible, true);
        assert.equal(untouched.visible, true);
        assert.equal(untouched.scaleX, scale);
        advance(tweens[0].config.duration);
        await playing;
        assert.equal(third.visible, false);
        assert.equal(scene.add.layer.destroyed, true);
        assert.equal(source.visible, false);
    });
}

test("playback waits for the last gem to disappear and final clear skips a second animation", async () => {
    const { event, board, scene, view, objects, tweens, advance } = fixture();
    let done = false;
    const playing = new RocketLaunchEffect().play([event], view, scene).then(() => { done = true; });
    advance(410);
    assert.ok(objects.some(object => !object.destroyed), "the last projectile is still leaving");
    await Promise.resolve();
    assert.equal(done, false, "the last contact animation is still playing");
    advance(tweens[0].config.duration);
    await playing;
    assert.equal(done, true);
    const cleared = event.hitTiles.map(tile => board.getById(tile.tileId).snapshot());
    await PhaserBoardView.prototype.clearTiles.call(view, cleared);
    assert.ok(cleared.every(tile => view.getSprite(tile.id) === null));
});

test("overlapping launches use the first contact and never restart an already cleared gem", async () => {
    const { board, event, scene, view, tweens, advance, spriteAt } = fixture();
    const secondRocket = board.replaceWithSpecial("rocket", { x: 5, y: 3 }, { orientation: "horizontal" });
    const secondEvent = secondRocket.getActivationPlan({ trigger: ActivationTrigger.TAP }, board).effects[0];
    const gem = spriteAt(4, 3);
    const playing = new RocketLaunchEffect().play([event, secondEvent], view, scene);
    advance(180);
    assert.ok(gem.scaleX > view.tileScale);
    advance(350);
    assert.equal(gem.visible, false, "the later opposing hit must not restart the pop");
    advance(tweens[0].config.duration);
    await playing;
    const replay = new RocketLaunchEffect().play([event], view, scene);
    const replayClock = tweens[1].config;
    replayClock.targets.elapsed = 180;
    replayClock.onUpdate();
    assert.equal(gem.visible, false);
    assert.equal(gem.scaleX, 0);
    replayClock.onComplete();
    await replay;
});

test("hit specials remain visible for their own chain stage using captured tile metadata", async () => {
    const { board, scene, view, tweens, advance, spriteAt } = fixture();
    const gemId = board.get({ x: 4, y: 3 }).id;
    const gemSprite = spriteAt(4, 3);
    const bomb = board.replaceWithSpecial("bomb", { x: 4, y: 3 });
    const originalGet = view.getSprite;
    view.getSprite = id => id === bomb.id ? gemSprite : originalGet(id);
    const event = board.get({ x: 3, y: 3 }).getActivationPlan({ trigger: ActivationTrigger.TAP }, board).effects[0];
    assert.equal(event.affectedTiles.find(tile => tile.tileId === bomb.id).isSpecial, true);
    assert.equal(event.affectedTiles.some(tile => tile.tileId === gemId), false);
    board.removeTiles(board.getAllTiles()); // Playback cannot read the already-resolved board.
    const playing = new RocketLaunchEffect().play([event], view, scene);
    advance(tweens[0].config.duration);
    await playing;
    assert.equal(gemSprite.visible, true);
    assert.equal(gemSprite.scaleX, view.tileScale);
});

test("combo lines travel together, consume both sources, and finish contact animations", async () => {
    const { event, source, board, scene, view, objects, tweens, advance, spriteAt } = fixture();
    const other = board.get({ x: 4, y: 3 });
    const otherSprite = spriteAt(4, 3);
    const combo = {
        ...event,
        consumedTileIds: [event.sourceTileId, other.id],
        lines: [...event.lines, {
            orientation: "vertical", origin: { x: 3, y: 3 }, from: { x: 3, y: 0 }, to: { x: 3, y: 6 }
        }],
        hitTiles: board.getAllTiles().filter(tile => tile.position.x === 3 || tile.position.y === 3)
            .map(tile => ({ tileId: tile.id, position: { ...tile.position }, isSpecial: tile.isSpecial })),
        affectedTiles: board.getAllTiles()
            .map(tile => ({ tileId: tile.id, position: { ...tile.position }, isSpecial: tile.isSpecial }))
    };
    const playing = new RocketLaunchEffect().play([combo], view, scene);
    assert.equal(source.visible, false);
    assert.equal(otherSprite.visible, false);
    assert.deepEqual(objects.map(object => object.frame), [7, 8]);
    advance(240);
    assert.equal(objects.length, 4);
    advance(tweens[0].config.duration);
    await playing;
    assert.ok(combo.hitTiles.every(tile => !view.getSprite(tile.tileId).visible));
    assert.equal(spriteAt(2, 2).visible, true);
});

for (const orientation of ["horizontal", "vertical"]) {
    test(`${orientation} outward projectile exits early while the inward rocket keeps flying`, async () => {
        const { event, scene, view, objects, tweens, advance } = fixture(
            orientation, orientation === "horizontal" ? { x: 6, y: 3 } : { x: 3, y: 0 }
        );
        const playing = new RocketLaunchEffect().play([event], view, scene);
        advance(180);
        assert.equal(objects.length, 2);
        assert.equal(objects[0].destroyed, undefined);
        advance(200);
        assert.equal(objects[0].destroyed, true);
        assert.equal(objects.length, 2);
        advance(tweens[0].config.duration);
        await playing;
        assert.ok(objects.every(object => object.destroyed));
    });
}

test("a one-cell board and a skipped animation frame finish without leaving any projectiles", async () => {
    const { event, source, scene, view, objects, tweens, advance } = fixture("horizontal", { x: 0, y: 0 }, 1);
    const playing = new RocketLaunchEffect().play([event], view, scene);
    advance(tweens[0].config.duration);
    await playing;
    assert.ok(objects.every(object => object.destroyed));
    assert.equal(source.visible, false);
});

test("shutdown restores sources and gems even after some have already disappeared", async () => {
    const { event, source, scene, view, objects, tweens, advance, spriteAt } = fixture();
    const gem = spriteAt(4, 3);
    gem.setScale(0.3, 0.32);
    const playing = new RocketLaunchEffect().play([event], view, scene);
    advance(350);
    assert.equal(gem.visible, false);
    scene.events.emit("shutdown");
    await playing;
    assert.ok(objects.every(object => object.destroyed));
    assert.ok(tweens.every(tween => tween.removed));
    assert.equal(source.visible, true);
    assert.equal(gem.visible, true);
    assert.equal(gem.scaleX, 0.3);
    assert.equal(gem.scaleY, 0.32);
    assert.equal(scene.events.listenerCount("shutdown"), 0);
});

test("failure during the split cleans up and restores partial gem animations", async () => {
    const { event, source, scene, view, objects, tweens, advance, spriteAt } = fixture();
    const playing = new RocketLaunchEffect().play([event], view, scene);
    advance(55);
    scene.add.sprite = () => { throw new Error("Cannot create sprite"); };
    advance(240);
    await assert.rejects(playing, /Cannot create sprite/);
    assert.ok(objects.every(object => object.destroyed));
    assert.ok(tweens.every(tween => tween.removed));
    assert.equal(source.visible, true);
    assert.equal(spriteAt(4, 3).scaleX, view.tileScale);
    assert.equal(scene.events.listenerCount("shutdown"), 0);
});

test("side rows retain enough spacing throughout launch and return to their cells", async () => {
    for (const orientation of ["horizontal", "vertical"]) {
        const context = fixture(orientation, { x: 5, y: 5 }, 11);
        const playing = new RocketLaunchEffect().play([context.event], context.view, context.scene);
        const horizontal = orientation === "horizontal";
        const axis = horizontal ? "y" : "x";
        for (let elapsed = 5; elapsed < 500; elapsed += 5) {
            context.advance(elapsed);
            for (let along = 0; along <= 4; along++) {
                for (const sign of [-1, 1]) {
                    for (let depth = 1; depth <= 3; depth++) {
                        const at = side => horizontal
                            ? context.spriteAt(5 + along, 5 + sign * side)
                            : context.spriteAt(5 + sign * side, 5 - along);
                        const gap = (at(depth + 1)[axis] - at(depth)[axis]) * sign;
                        assert.ok(gap >= 80 * 0.82 - 1e-8, "side gems must not crowd each other");
                    }
                }
            }
        }
        context.advance(500);
        await playing;
        assert.equal(context.spriteAt(5, 6).y, 520);
        assert.equal(context.spriteAt(6, 5).x, 520);
    }
});

test("launch neighbors receive the strongest push with equal displacement on both axes", async () => {
    const horizontal = fixture("horizontal");
    const vertical = fixture("vertical");
    const playing = [horizontal, vertical].map(context =>
        new RocketLaunchEffect().play([context.event], context.view, context.scene)
    );
    for (const elapsed of [100, 160, 240, 300, 400]) {
        horizontal.advance(elapsed);
        vertical.advance(elapsed);
        for (let distance = 0; distance <= 3; distance++) {
            for (let side = -3; side <= 3; side++) {
                if (side === 0) continue;
                const h = horizontal.spriteAt(3 + distance, 3 + side);
                const v = vertical.spriteAt(3 + side, 3 - distance);
                const hPush = (h.y - (3 + side) * 80 - 40) * Math.sign(side);
                const vPush = (v.x - (3 + side) * 80 - 40) * Math.sign(side);
                assert.ok(Math.abs(hPush - vPush) < 1e-8, "transposed launches have equal push");
                if (distance === 0) assert.ok(hPush > 0, "launch neighbors move on both sides");
            }
        }
        if (elapsed === 240) {
            assert.ok(horizontal.spriteAt(3, 4).y > horizontal.spriteAt(4, 4).y,
                "launch cell has the strongest impact");
        }
    }
    horizontal.advance(500);
    vertical.advance(500);
    await Promise.all(playing);
    assert.equal(horizontal.spriteAt(3, 4).y, 360);
    assert.equal(vertical.spriteAt(4, 3).x, 360);
});

test("zipper profile opens once, closes monotonically without overshoot, and tapers with distance and depth", () => {
    const samples = Array.from({ length: 201 }, (_, i) => waveStrength(1, 1, i / 10, 20));
    const peak = samples.indexOf(Math.max(...samples));
    assert.ok(peak > 0);
    samples.forEach((value, i) => {
        assert.ok(value >= 0);
        if (i > 0) assert.ok(i <= peak ? value >= samples[i - 1] : value <= samples[i - 1]);
    });
    assert.equal(samples.at(-1), 0);
    assert.ok(waveStrength(1, 1, 1.1, 20) > waveStrength(8, 1, 8.1, 20));
    assert.ok(waveStrength(1, 2, 1.1, 20) > waveStrength(8, 2, 8.1, 20));
    assert.ok(waveStrength(1, 1, 1.1, 20) > waveStrength(1, 2, 1.1, 20));
    assert.ok(waveStrength(1, 3, 1.1, 20) > 0);
    assert.equal(waveStrength(1, 4, 1.1, 20), 0);
    assert.equal(waveStrength(8, 1, 6, 20), 0, "no displacement ahead of the rocket");
});

for (const orientation of ["horizontal", "vertical"]) {
    for (const cancel of [false, true]) {
        test(`${orientation} contacts push side neighbors in sequence and restore them on ${cancel ? "shutdown" : "completion"}`, async () => {
            const { event, scene, view, tweens, advance, spriteAt } = fixture(orientation);
            const horizontal = orientation === "horizontal";
            const firstPosition = horizontal ? { x: 4, y: 3 } : { x: 3, y: 2 };
            const axis = horizontal ? "y" : "x";
            const neighbors = [-1, 1].map(side => {
                const position = { ...firstPosition, [axis]: firstPosition[axis] + side };
                return { sprite: spriteAt(position.x, position.y), origin: view.positionToPixel(position), side };
            });
            const nextNeighbor = horizontal ? spriteAt(5, 2) : spriteAt(2, 1);
            const nextOrigin = { x: nextNeighbor.x, y: nextNeighbor.y };
            const channels = new Map();
            scene.cameras = { main: { getPostPipeline: () => ({
                setTrails: (channel, trails) => channels.set(channel, trails),
                clearTrails: channel => channels.delete(channel)
            }) } };
            const playing = new RocketLaunchEffect().play([event], view, scene);
            advance(240);
            neighbors.forEach(({ sprite, origin, side }) => {
                assert.ok((sprite[axis] - origin[axis]) * side > 0);
                assert.equal(sprite.visible, true);
                assert.equal(sprite.scaleX, view.tileScale);
            });
            assert.equal(nextNeighbor.x, nextOrigin.x);
            assert.equal(nextNeighbor.y, nextOrigin.y);
            const impulse = [...channels.values()][0][0];
            assert.deepEqual({ x: impulse.x, y: impulse.y }, view.positionToPixel({ x: 3, y: 3 }));
            assert.equal(impulse.horizontal, horizontal);
            advance(350);
            neighbors.forEach(({ sprite, origin, side }) => {
                assert.ok((sprite[axis] - origin[axis]) * side > 0, "the tail stays outward without bouncing");
            });
            if (cancel) scene.events.emit("shutdown");
            else advance(tweens[0].config.duration);
            await playing;
            neighbors.forEach(({ sprite, origin }) => {
                assert.equal(sprite.x, origin.x);
                assert.equal(sprite.y, origin.y);
                assert.equal(sprite.visible, true);
            });
            assert.equal(channels.size, 0);
        });
    }
}

test("the tail and contact pops settle before gravity starts", async () => {
    const { event, scene, view, objects, tweens, advance, spriteAt } = fixture();
    let complete = false;
    const playing = new RocketLaunchEffect().play([event], view, scene).then(() => { complete = true; });
    advance(410);
    assert.notEqual(spriteAt(0, 2).y, view.positionToPixel({ x: 0, y: 2 }).y);
    await Promise.resolve();
    assert.equal(complete, false);
    advance(tweens[0].config.duration);
    await playing;
    assert.equal(tweens[0].config.duration, 500);
    assert.ok(objects.every(object => object.destroyed));
    assert.ok(event.hitTiles.every(tile => !view.getSprite(tile.tileId).visible));
    assert.equal(spriteAt(0, 2).y, view.positionToPixel({ x: 0, y: 2 }).y);
});

for (const orientation of ["horizontal", "vertical"]) {
    for (const size of [1, 2, 7, 19, 31]) {
        for (const placement of ["start", "center", "end"]) {
            test(`${orientation} ${size}-cell launch at ${placement} always finishes in 500 ms`, async () => {
                const cell = placement === "start" ? 0 : placement === "end" ? size - 1 : Math.floor(size / 2);
                const origin = { x: cell, y: cell };
                const { event, scene, view, objects, tweens, advance } = fixture(orientation, origin, size);
                const playing = new RocketLaunchEffect().play([event], view, scene);
                assert.equal(tweens[0].config.duration, 500);
                advance(59);
                assert.equal(objects.length, 1);
                advance(61);
                assert.equal(objects.length, 2);
                advance(420);
                assert.ok(objects.every(object => object.destroyed));
                advance(500);
                await playing;
                assert.ok(objects.every(object => object.destroyed));
                assert.ok(event.hitTiles.every(tile => !view.getSprite(tile.tileId).visible));
                event.affectedTiles.forEach(tile => {
                    const sprite = view.getSprite(tile.tileId);
                    assert.deepEqual({ x: sprite.x, y: sprite.y }, view.positionToPixel(tile.position));
                });
            });
        }
    }
}

test("a chained rocket stays visible until contact and launches while the first is flying", async () => {
    const { event, board, scene, view, objects, tweens, advance, spriteAt } = fixture();
    const position = { x: 4, y: 3 };
    const source = spriteAt(4, 3);
    const second = board.replaceWithSpecial("rocket", position, { orientation: "vertical" });
    const getSprite = view.getSprite;
    view.getSprite = id => id === second.id ? source : getSprite(id);
    const first = board.get(event.origin).getActivationPlan({ trigger: ActivationTrigger.TAP }, board).effects[0];
    const next = second.getActivationPlan({ trigger: ActivationTrigger.SPECIAL_CLEAR }, board).effects[0];
    const playing = new RocketLaunchEffect().play([first, { ...next, startMs: 141 }], view, scene);
    advance(140);
    assert.equal(source.visible, true);
    assert.equal(objects.length, 2);
    advance(141);
    assert.equal(source.visible, false);
    assert.deepEqual(objects.map(o => o.frame), [7, 7, 8]);
    assert.ok(objects.every(o => !o.destroyed));
    advance(500);
    assert.ok(objects.some(o => o.frame === 8 && !o.destroyed));
    assert.equal(tweens[0].config.duration, 641);
    advance(641);
    await playing;
    assert.ok(objects.every(o => o.destroyed));
});

test("a rocket releases its wake to gravity before the projectile exits", async () => {
    const { event, scene, view, advance, spriteAt } = fixture("horizontal");
    const registry = new EffectRegistry();
    registry.register(event.type, new RocketLaunchEffect());
    const ready = [];
    const falling = spriteAt(3, 2);
    const playing = registry.playChain([[event]], view, scene, x => {
        ready.push(x);
        scene.events.emit("columns-settling", new Set([x]));
    });
    advance(180);
    assert.deepEqual(ready, []);
    assert.notEqual(falling.y, 200);
    advance(191);
    assert.deepEqual(ready, [3]);
    assert.equal(falling.y, 200);
    falling.y = 230;
    advance(300);
    assert.equal(falling.y, 230);
    advance(500);
    await playing;
    assert.equal(falling.y, 230);
    assert.equal(scene.events.listenerCount("columns-settling"), 0);
    assert.deepEqual(ready.sort(), [0, 1, 2, 3, 4, 5, 6]);
});

test("vertical wakes skip busy columns and yield displaced sprites before a new move", async () => {
    const { event, scene, view, advance, spriteAt } = fixture("vertical");
    scene.columnLocks = { isLocked: x => x === 2 || x === 3 };
    const busy = spriteAt(2, 3);
    const free = spriteAt(4, 3);
    const playing = new RocketLaunchEffect().play([event], view, scene);
    advance(220);
    assert.equal(busy.x, 200);
    assert.ok(free.x > 360);
    scene.events.emit("columns-locked", new Set([4]));
    assert.equal(free.x, 360);
    free.x = 385;
    advance(260);
    assert.equal(free.x, 385);
    advance(500);
    await playing;
    assert.equal(free.x, 385);
    assert.equal(scene.events.listenerCount("columns-locked"), 0);
});
