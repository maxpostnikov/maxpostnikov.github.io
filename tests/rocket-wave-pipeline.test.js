import assert from "node:assert/strict";
import test from "node:test";

globalThis.Phaser = { Renderer: { WebGL: { Pipelines: { PostFXPipeline: class {
    constructor({ game }) { this.game = game; this.uniforms = new Map(); }
    set1f(name, value) { this.uniforms.set(name, value); }
    set2f(name, x, y) { this.uniforms.set(name, [x, y]); }
    set4fv(name, value) { this.uniforms.set(name, Array.from(value)); }
} } } } };

test("rocket shader keeps CSS coordinates at every density and independent playback channels", async () => {
    const { default: RocketWavePipeline } = await import("../docs/assets/js/pipelines/RocketWavePipeline.js");
    for (const density of [1, 2, 3]) {
        const pipeline = new RocketWavePipeline({
            displayMetrics: { width: 400, height: 800 },
            canvas: { width: 400 * density, height: 800 * density }
        });
        const first = {};
        const second = {};
        pipeline.setTrails(first, [{ x: 120, y: 280, horizontal: true, direction: 1, head: 1, length: 10, cellWidth: 80, cellHeight: 80, strength: 1 }]);
        pipeline.setTrails(second, [{ x: 280, y: 440, horizontal: false, direction: -1, head: 2, length: 8, cellWidth: 80, cellHeight: 80, strength: 0.5 }]);
        pipeline.onPreRender();
        assert.deepEqual(pipeline.uniforms.get("uResolution"), [400, 800]);
        assert.equal(pipeline.uniforms.get("uCount"), 2);
        assert.deepEqual(pipeline.uniforms.get("uTrails").slice(0, 8), [120, 280, 1, 1, 280, 440, -2, 2]);
        pipeline.clearTrails(first);
        pipeline.onPreRender();
        assert.equal(pipeline.uniforms.get("uCount"), 1);
        assert.deepEqual(pipeline.uniforms.get("uTrails").slice(0, 4), [280, 440, -2, 2]);
        pipeline.clearTrails(second);
        pipeline.onPreRender();
        assert.equal(pipeline.uniforms.get("uCount"), 0);
    }
});

test("large combos keep the strongest shader impulses within the WebGL uniform budget", async () => {
    const { default: RocketWavePipeline } = await import("../docs/assets/js/pipelines/RocketWavePipeline.js");
    const pipeline = new RocketWavePipeline({ displayMetrics: { width: 800, height: 800 } });
    pipeline.setTrails({}, Array.from({ length: 30 }, (_, index) => ({
        x: index, y: 40, horizontal: true, direction: 1, head: 1, length: 40, cellWidth: 80, cellHeight: 80, strength: index / 32
    })));
    pipeline.onPreRender();
    assert.equal(pipeline.uniforms.get("uCount"), 6);
    assert.equal(pipeline.uniforms.get("uTrails").length, 24);
    assert.equal(pipeline.uniforms.get("uTrails")[0], 29);
    assert.equal(pipeline.uniforms.get("uTrails")[20], 24);
});
