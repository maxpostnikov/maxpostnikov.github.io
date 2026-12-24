import SpriteDisplacements from "../../effects/SpriteDisplacements.js";
import playEffectClock from "../../effects/playEffectClock.js";

const RING_MS = 30;
const BURST_MS = 432;
const POP_MS = 198;
const PUSH_MS = 228;

function ring(origin, position) {
    return Math.max(Math.abs(position.x - origin.x), Math.abs(position.y - origin.y));
}

// Deterministic rays keep the burst stable between frames, including slow motion.
function drawBurst(graphics, { x, y }, radius, age, cell) {
    const t = age / BURST_MS;
    const reach = cell * (radius + 0.5);
    const spread = 1 - (1 - t) ** 3;
    const fade = (1 - t) ** 2;
    const count = radius === 4 ? 22 : 14;
    const size = cell * (radius === 4 ? 1.45 : 1);
    const core = Math.max(0, 1 - age / 228);

    for (let i = 0; i < count; i++) {
        const angle = (i + 0.25) * 2 * Math.PI / count;
        const dx = Math.cos(angle);
        const dy = Math.sin(angle);
        const travel = reach * (0.50 + 0.44 * ((i * 7) % 11) / 10);
        const distance = 16 + travel * spread;
        const px = x + dx * distance;
        const py = y + dy * distance + t * t * 32;
        const width = (i % 2 ? 3 : 5) * (1 - t);
        const tail = Math.min(distance, size * 0.64 * (1 - t));
        graphics.fillStyle(i % 2 ? 0xffb134 : 0xfff3bd, 1 - t * t);
        graphics.fillTriangle(px - dy * width, py + dx * width,
            px + dy * width, py - dx * width, px - dx * tail, py - dy * tail);
        graphics.fillCircle(px, py, width);
    }
    if (core) {
        const r = size * Math.sqrt(core);
        for (let i = 1; i <= 8; i++) {
            graphics.fillStyle(0xff9d24, 0.18 * core);
            graphics.fillCircle(x, y, r * (1.7 - 0.17 * i));
        }
        graphics.fillStyle(0xfff9d5, Math.sqrt(core));
        for (let i = 0; i < 8; i++) {
            const angle = i * Math.PI / 4 + t * 0.45;
            const dx = Math.cos(angle);
            const dy = Math.sin(angle);
            const tip = r * (i % 2 ? 0.58 : 1);
            graphics.fillTriangle(x - dy * r * 0.25, y + dx * r * 0.25,
                x + dy * r * 0.25, y - dx * r * 0.25, x + dx * tip, y + dy * tip);
        }
        graphics.fillCircle(x, y, r * 0.26);
    }

    // The front meets each tile center at the same instant as contacts().
    const extent = Math.min(age / RING_MS * cell, reach + 12 * spread);
    return { x, y, extent, fade };
}

export default class BombExplosionEffect {
    *contacts(event) {
        for (const tile of event.hitTiles) {
            const delay = ring(event.origin, tile.position) * RING_MS;
            yield { ...tile, delay, endDelay: delay + POP_MS };
        }
    }

    async play(events, boardView, scene, waveEvents = events, firstHits, onFrame) {
        const fixed = new Set(waveEvents.flatMap(event => [
            event.sourceTileId, ...(event.consumedTileIds ?? [])
        ]));
        const blastColumns = new Set(events.flatMap(event => event.hitTiles.map(tile => tile.position.x)));
        const motions = new Map();
        const blasts = events.map(event => ({
            event, start: event.startMs ?? 0, center: boardView.positionToPixel(event.origin)
        }));
        const duration = Math.max(...blasts.map(blast => blast.start)) + BURST_MS;
        for (const { event, start } of blasts) {
            for (const id of [event.sourceTileId, ...(event.consumedTileIds ?? [])]) {
                motions.set(id, { at: start, consumed: true });
            }
            for (const { tileId, position } of event.affectedTiles) {
                if (fixed.has(tileId)) continue;
                const distance = ring(event.origin, position);
                const at = start + distance * RING_MS;
                const clear = distance <= event.radius;
                if (!blastColumns.has(position.x) && scene.columnLocks?.isLocked(position.x)) continue;
                const owner = firstHits?.get(tileId);
                if (owner && owner !== event) continue;
                // A single impulse per sprite prevents stacked blasts throwing
                // surviving gems across the board. Clears take priority.
                const prior = motions.get(tileId);
                if (prior && (prior.clear === clear ? prior.at <= at : prior.clear)) continue;
                const dx = position.x - event.origin.x;
                const dy = position.y - event.origin.y;
                const travel = clear ? 16 : 10 / (distance - event.radius);
                const force = travel / Math.hypot(dx, dy);
                motions.set(tileId, { at, clear, column: position.x, dx: dx * force, dy: dy * force });
            }
        }

        const pipeline = scene.cameras?.main?.getPostPipeline?.("ExplosionPipeline");
        const shader = Array.isArray(pipeline) ? pipeline[0] : pipeline;
        const graphics = scene.add.graphics().setDepth(2);
        const saved = new Map();
        const neighbors = new SpriteDisplacements(scene);
        let completed = false;
        const render = elapsed => {
            graphics.clear();
            const waves = [];
            for (const { event, start, center } of blasts) {
                const age = elapsed - start;
                if (age < 0 || age >= BURST_MS) continue;
                waves.push(drawBurst(graphics, center, event.radius, age, boardView.tileWidth));
            }
            shader?.channels.set(graphics, waves);

            motions.forEach(({ at, consumed, clear, column, dx, dy }, id) => {
                if (elapsed < at) return;
                const sprite = boardView.getSprite(id);
                if (!sprite?.visible) return;
                // Only direct hits own their sprites until the burst finishes.
                if (!clear && !consumed) {
                    const origin = neighbors.claim(sprite, column);
                    if (!origin) return;
                    const t = Math.min(1, (elapsed - at) / PUSH_MS);
                    const strength = Math.sin(t * Math.PI) ** 2;
                    sprite.setPosition(origin.x + dx * strength, origin.y + dy * strength);
                    return;
                }
                if (sprite.isCoin) return;
                if (!saved.has(sprite)) {
                    const { x, y, scaleX, scaleY } = sprite;
                    saved.set(sprite, { x, y, scaleX, scaleY });
                }
                const original = saved.get(sprite);
                const t = Math.min(1, (elapsed - at) / POP_MS);
                if (consumed || t === 1) {
                    sprite.setVisible(false);
                    return;
                }
                const strength = 1 - (1 - t) ** 3;
                sprite.setPosition(original.x + dx * strength, original.y + dy * strength);
                const scale = (1 + 0.2 * Math.sin(Math.PI * t)) * (1 - t * t);
                sprite.setScale(original.scaleX * scale, original.scaleY * scale);
            });
            onFrame?.(elapsed);
        };
        try {
            completed = await playEffectClock(scene, duration, render);
        } finally {
            neighbors.finish();
            shader?.channels.delete(graphics);
            graphics.destroy();
            saved.forEach(({ x, y, scaleX, scaleY }, sprite) => {
                if (!sprite.scene) return;
                sprite.setPosition(x, y);
                sprite.setScale(scaleX, scaleY);
                if (!completed) sprite.setVisible(true);
            });
        }
    }
}
