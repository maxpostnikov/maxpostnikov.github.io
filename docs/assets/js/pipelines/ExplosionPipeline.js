// One vec4 per active shockwave keeps the shader within WebGL 1 limits.
const MAX_BLASTS = 8;

export default class ExplosionPipeline extends Phaser.Renderer.WebGL.Pipelines.PostFXPipeline {
    constructor(game) {
        super({
            game,
            name: "ExplosionPipeline",
            fragShader: `
                precision mediump float;
                uniform sampler2D uMainSampler;
                uniform vec2 uResolution;
                uniform float uCount;
                uniform vec4 uBlasts[${MAX_BLASTS}];
                varying vec2 outTexCoord;

                void main() {
                    vec2 uv = outTexCoord;
                    vec2 pixel = vec2(uv.x, 1.0 - uv.y) * uResolution;
                    vec2 offset = vec2(0.0);
                    float glow = 0.0;
                    for (int i = 0; i < ${MAX_BLASTS}; i++) {
                        if (float(i) >= uCount) break;
                        vec4 blast = uBlasts[i];
                        vec2 delta = pixel - blast.xy;
                        float extent = blast.z;
                        float fade = blast.w;
                        vec2 d = abs(delta);
                        if (max(d.x, d.y) > extent + 60.0) continue;
                        // Rounded corners follow the square clear footprint.
                        float corner = extent * 0.48;
                        vec2 q = d - (extent - corner);
                        float edge = length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - corner;
                        float rim = 1.0 - smoothstep(0.0, 9.0, abs(edge));
                        float wave = 1.0 - smoothstep(0.0, 54.0, abs(edge));
                        offset += delta / max(1.0, length(delta)) * wave * fade * 7.0;
                        glow = max(glow, fade * (0.46 * rim + 0.17 * wave +
                            0.75 * (1.0 - smoothstep(0.0, 100.0, length(delta)))));
                    }
                    vec2 shift = clamp(offset, vec2(-9.0), vec2(9.0)) / uResolution;
                    vec4 color = texture2D(uMainSampler, uv - vec2(shift.x, -shift.y));
                    color.rgb += vec3(1.0, 0.68, 0.28) * glow;
                    gl_FragColor = color;
                }
            `
        });
        this.channels = new Map();
        this.blastUniforms = new Float32Array(MAX_BLASTS * 4);
    }

    onPreRender() {
        const { width, height } = this.game.displayMetrics;
        this.set2f("uResolution", width, height);
        const blasts = Array.from(this.channels.values()).flat()
            .sort((a, b) => b.fade - a.fade).slice(0, MAX_BLASTS);
        this.set1f("uCount", blasts.length);
        if (!blasts.length) return;
        blasts.forEach(({ x, y, extent, fade }, i) => {
            this.blastUniforms.set([x, y, extent, fade], i * 4);
        });
        this.set4fv("uBlasts", this.blastUniforms);
    }
}
