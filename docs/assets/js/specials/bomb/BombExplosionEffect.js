import SpriteDisplacements from "../../effects/SpriteDisplacements.js";

const RING_MS = 25;
const PULSE_MS = 200;

function ring(origin, position) {
    return Math.max(Math.abs(position.x - origin.x), Math.abs(position.y - origin.y));
}

/** Each blast expands one square ring at a time, including diagonal contacts. */
export default class BombExplosionEffect {
    *contacts(event) {
        for (const tile of event.hitTiles) {
            const distance = ring(event.origin, tile.position);
            if (distance > 0) yield { tileId: tile.tileId, delay: distance * RING_MS };
        }
    }

    async play(events, boardView, scene, waveEvents = events) {
        const fixed = new Set(waveEvents.flatMap(event => [
            event.sourceTileId,
            ...(event.type === "rocket-launch" ? event.hitTiles : []).map(tile => tile.tileId)
        ]));
        const blastColumns = new Set(events.flatMap(event => event.hitTiles.map(tile => tile.position.x)));
        const motions = new SpriteDisplacements(scene);
        const blasts = events.map(event => ({
            event, start: event.startMs ?? 0, center: boardView.positionToPixel(event.origin)
        }));
        let duration = 0;
        for (const { event, start } of blasts) {
            duration = Math.max(duration, start + PULSE_MS);
            for (const { tileId, position } of event.affectedTiles) {
                if (fixed.has(tileId)) continue;
                const sprite = boardView.getSprite(tileId);
                if (!sprite) continue;
                if (!blastColumns.has(position.x) && scene.columnLocks?.isLocked(position.x)) continue;
                const motion = motions.claim(sprite, position.x);
                if (!motion) continue;
                const distance = ring(event.origin, position);
                const at = start + distance * RING_MS;
                const dx = position.x - event.origin.x;
                const dy = position.y - event.origin.y;
                const force = Math.pow(2.5, 5 - distance) * event.radius / Math.hypot(dx, dy);
                motion.pulses ??= [];
                motion.pulses.push({ at, x: dx * force, y: dy * force });
                duration = Math.max(duration, at + PULSE_MS);
            }
        }

        const graphics = scene.add.graphics().setDepth(2);
        const clock = { elapsed: 0 };
        const render = () => {
            graphics.clear();
            for (const blast of blasts) {
                const age = clock.elapsed - blast.start;
                if (age < 0 || age >= PULSE_MS) continue;
                if (!blast.started) {
                    blast.started = true;
                    this.startShader(blast.event.origin, boardView, scene);
                }
                // The camera shader has a single center. Keep each simultaneous
                // detonation visible even when another takes over the shader.
                const t = age / PULSE_MS;
                graphics.fillStyle(0xffdf8c, (1 - t) ** 2);
                graphics.fillCircle(blast.center.x, blast.center.y, 24 + 44 * t);
            }
            motions.origins.forEach(({ x, y, pulses }, sprite) => {
                if (!sprite.scene) return;
                sprite.x = x;
                sprite.y = y;
                for (const pulse of pulses) {
                    const t = (clock.elapsed - pulse.at) / PULSE_MS;
                    if (t <= 0 || t >= 1) continue;
                    const strength = 1 - Math.abs(2 * t - 1) ** 3;
                    sprite.x += pulse.x * strength;
                    sprite.y += pulse.y * strength;
                }
            });
        };
        try {
            render();
            await boardView.tween({ targets: clock, elapsed: duration, duration, onUpdate: render });
        } finally {
            graphics.destroy();
            motions.finish();
        }
    }

    startShader(origin, boardView, scene) {
        if (!origin) return;
        const pipeline = scene.cameras.main.getPostPipeline("ExplosionPipeline");
        if (!pipeline) return;

        const center = boardView.positionToPixel(origin);
        pipeline.set2f("uCenter", center.x, center.y);
        pipeline.set1f("uActive", 1.0);

        if (scene.explosionShaderTween) {
            scene.explosionShaderTween.stop();
        }

        const shaderData = { time: 0.0 };
        scene.explosionShaderTween = scene.tweens.add({
            targets: shaderData,
            time: 1.0,
            duration: 600,
            onUpdate: () => {
                pipeline.set1f("uTime", shaderData.time);
            },
            onComplete: () => {
                pipeline.set1f("uActive", 0.0);
                scene.explosionShaderTween = null;
            }
        });
    }
}
