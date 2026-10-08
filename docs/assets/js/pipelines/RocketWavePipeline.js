import { WAVE_DEPTH, WAVE_PUSH, waveProfileGLSL } from "../specials/rocket/RocketWaveProfile.js";

const MAX_TRAILS = 6;

/** Local space distortion centered on the gems displaced by each zipper wake. */
export default class RocketWavePipeline extends Phaser.Renderer.WebGL.Pipelines.PostFXPipeline {
    constructor(game) {
        super({
            game,
            name: "RocketWavePipeline",
            fragShader: `
                precision mediump float;
                uniform sampler2D uMainSampler;
                uniform vec2 uResolution;
                uniform float uCount;
                uniform vec4 uTrails[${MAX_TRAILS}];
                uniform vec4 uGeometry[${MAX_TRAILS}];
                varying vec2 outTexCoord;
                ${waveProfileGLSL}

                void main(void) {
                    vec2 uv = outTexCoord;
                    vec2 px = vec2(uv.x, 1.0 - uv.y) * uResolution;
                    vec2 offset = vec2(0.0);
                    for (int i = 0; i < ${MAX_TRAILS}; i++) {
                        if (float(i) >= uCount) break;
                        vec4 trail = uTrails[i];
                        vec4 geometry = uGeometry[i];
                        float horizontal = 1.0 - step(1.5, abs(trail.z));
                        vec2 delta = (px - trail.xy) / geometry.yz;
                        float along = mix(delta.y, delta.x, horizontal) * sign(trail.z);
                        float side = mix(delta.x, delta.y, horizontal);
                        float cellAlong = floor(along + 0.5);
                        if (cellAlong < 0.0 || abs(side) < 0.5) continue;
                        // Sum smooth lenses at every displaced side-cell center.
                        // Selecting a single cell cuts the lens at rounding boundaries.
                        for (int depth = 1; depth <= ${WAVE_DEPTH}; depth++) {
                            float cellSide = float(depth) * sign(side);
                            float strength = waveStrength(cellAlong, float(depth), trail.w, geometry.x);
                            float centerSide = cellSide + sign(side) * ${WAVE_PUSH} * strength;
                            vec2 local = vec2(along - cellAlong, side - centerSide);

                            // Each contribution reaches zero before an along-cell
                            // boundary; overlapping side lenses blend continuously.
                            float lens = 1.0 - smoothstep(0.28, 0.5, length(local));
                            vec2 warp = vec2(
                                -local.x * 0.08,
                                local.y * 0.22 + sign(side) * local.x * local.x * 0.28
                            ) * strength * lens;
                            warp.x *= sign(trail.z);
                            offset += mix(warp.yx, warp.xy, horizontal) * geometry.yz;
                        }
                    }
                    offset = clamp(offset, vec2(-6.0), vec2(6.0));
                    vec2 sampleUV = uv - vec2(offset.x, -offset.y) / uResolution;
                    gl_FragColor = texture2D(uMainSampler, clamp(sampleUV, vec2(0.0), vec2(1.0)));
                }
            `
        });
        this.channels = new Map();
        this.trailUniforms = new Float32Array(MAX_TRAILS * 4);
        this.geometryUniforms = new Float32Array(MAX_TRAILS * 4);
    }

    setTrails(channel, trails) {
        this.channels.set(channel, trails);
    }

    clearTrails(channel) {
        this.channels.delete(channel);
    }

    onBoot() {
        this.set1f("uCount", 0);
    }

    onPreRender() {
        const { width, height } = this.game.displayMetrics;
        this.set2f("uResolution", width, height);
        // Twelve vec4s plus resolution/count/sampler fit WebGL 1's minimum budget.
        // All projectiles still displace sprites; only the extra warp is capped.
        const trails = Array.from(this.channels.values()).flat()
            .sort((a, b) => b.strength - a.strength).slice(0, MAX_TRAILS);
        this.set1f("uCount", trails.length);
        if (trails.length === 0) return;
        this.trailUniforms.fill(0);
        this.geometryUniforms.fill(0);
        trails.forEach((trail, index) => {
            this.trailUniforms.set([
                trail.x, trail.y, (trail.horizontal ? 1 : 2) * trail.direction, trail.head
            ], index * 4);
            this.geometryUniforms.set([trail.length, trail.cellWidth, trail.cellHeight, 0], index * 4);
        });
        this.set4fv("uTrails", this.trailUniforms);
        this.set4fv("uGeometry", this.geometryUniforms);
    }
}
