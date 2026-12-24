import RocketImpactWave from "./RocketImpactWave.js";

const LAUNCH_DURATION_MS = 500;
const WINDUP_MS = 60;
const FLIGHT_MS = 360;
const HIT_DURATION_MS = 130;
// The visible art occupies about 80% of a cell, excluding transparent padding.
const CONTACT_EXTENT = 0.8;
const easeInOut = progress => (1 - Math.cos(Math.PI * progress)) / 2;

// Invert the quadratic flight curve for both contacts and edge exits.
function travelTime(line, axis, cells) {
    const reach = 1 + Math.max(line.to[axis] - line.origin[axis], line.origin[axis] - line.from[axis]);
    return FLIGHT_MS * Math.sqrt(cells / reach);
}

function hitScale(progress) {
    if (progress < 1 / 3) return 1 + 0.22 * easeInOut(progress * 3);
    return 1.22 * (1 - easeInOut((progress - 1 / 3) * 1.5));
}

// Four tapered points, drawn in one shared graphics layer for the whole volley.
function glint(graphics, x, y, size, color, alpha) {
    const waist = size * 0.26;
    graphics.fillStyle(color, alpha);
    for (const sign of [-1, 1]) {
        graphics.fillTriangle(x - waist, y, x + waist, y, x, y + sign * size);
        graphics.fillTriangle(x, y - waist, x, y + waist, x + sign * size * 0.8, y);
    }
}

/** Windup, travel, displacement and contact pops share one animation clock. */
export default class RocketLaunchEffect {
    *contacts(event) {
        for (const line of event.lines) {
            const horizontal = line.orientation === "horizontal";
            const axis = horizontal ? "x" : "y";
            const side = horizontal ? "y" : "x";
            for (const tile of event.hitTiles) {
                if (tile.position[side] !== line.origin[side]) continue;
                const distance = Math.abs(tile.position[axis] - line.origin[axis]);
                const delay = WINDUP_MS + travelTime(line, axis, Math.max(0, distance - CONTACT_EXTENT));
                yield { ...tile, horizontal, delay };
            }
        }
    }

    async play(events, boardView, scene, waveEvents = events) {
        const objects = new Set();
        const savedSprites = new Map();
        const launches = [];
        const hits = new Map();
        const wave = new RocketImpactWave(boardView, scene);
        let tween;
        let onShutdown;
        let completed = false;

        const remember = sprite => {
            if (!savedSprites.has(sprite)) {
                savedSprites.set(sprite, {
                    visible: sprite.visible, scaleX: sprite.scaleX, scaleY: sprite.scaleY
                });
            }
            return savedSprites.get(sprite);
        };

        try {
            const sources = new Map();
            for (const event of events) {
                const start = event.startMs ?? 0;
                for (const id of [event.sourceTileId, ...(event.consumedTileIds ?? [])]) {
                    sources.set(id, start);
                }
                for (const { tileId, delay, horizontal, isSpecial } of this.contacts(event)) {
                    const at = start + delay;
                    if (isSpecial || hits.get(tileId)?.at <= at) continue;
                    hits.set(tileId, {
                        tileId, at, horizontal,
                        duration: Math.min(HIT_DURATION_MS, LAUNCH_DURATION_MS - delay)
                    });
                }
            }

            const graphics = scene.add.graphics().setDepth(2);
            objects.add(graphics);
            const paths = events.flatMap(event => event.lines.map(line => ({ event, line })));
            // Yield side displacement to other effects sharing this wave.
            const targets = new Set(waveEvents.flatMap(event =>
                (event.type === "rocket-launch" ? event.hitTiles : event.affectedTiles ?? []).map(tile => tile.tileId)
            ));
            paths.forEach(({ event, line }) => {
                const horizontal = line.orientation === "horizontal";
                const axis = horizontal ? "x" : "y";
                const cellSize = horizontal ? boardView.tileWidth : boardView.tileHeight;
                const origin = boardView.positionToPixel(line.origin);
                const neighbors = event.affectedTiles.filter(tile => !targets.has(tile.tileId));
                const directions = horizontal ? [1, -1] : [-1, 1];
                directions.forEach((direction, index) => {
                    const endpoint = boardView.positionToPixel(direction < 0 ? line.from : line.to);
                    endpoint[axis] += direction * cellSize;
                    const length = Math.abs(endpoint[axis] - origin[axis]) / cellSize;
                    const launch = {
                        horizontal, origin, endpoint, direction, start: event.startMs ?? 0,
                        delay: (event.startMs ?? 0) + WINDUP_MS,
                        duration: travelTime(line, axis, length), primary: index === 0, sprite: null
                    };
                    launches.push(launch);
                    wave.addLaunch(launch, line.origin, neighbors);
                });
            });

            const duration = Math.max(...sources.values()) + LAUNCH_DURATION_MS;

            const render = elapsed => {
                graphics.clear();
                sources.forEach((start, id) => {
                    if (elapsed < start) return;
                    const sprite = boardView.getSprite(id);
                    if (sprite) {
                        remember(sprite);
                        sprite.setVisible(false);
                    }
                    sources.delete(id);
                });
                launches.forEach(launch => {
                    const age = elapsed - launch.delay;
                    if (elapsed < launch.start || (age <= 0 && !launch.primary)) return;
                    if (age >= launch.duration) {
                        if (launch.sprite) {
                            launch.sprite.destroy();
                            objects.delete(launch.sprite);
                            launch.sprite = null;
                        }
                        return;
                    }
                    if (!launch.sprite) {
                        const sprite = scene.add.sprite(
                            launch.origin.x, launch.origin.y, "gems", launch.horizontal ? 7 : 8
                        );
                        objects.add(sprite);
                        launch.sprite = sprite;
                        sprite.setScale(boardView.tileScale).setDepth(3);
                        sprite.setFlipX(launch.horizontal && launch.direction < 0);
                        sprite.setFlipY(!launch.horizontal && launch.direction > 0);
                    }
                    const progress = (Math.max(0, age) / launch.duration) ** 2;
                    const charge = Math.min(1, 1 + age / WINDUP_MS);
                    const squeeze = Math.sin(charge * Math.PI / 2) * Math.max(0, 1 - Math.max(0, age) / 65);
                    const stretch = Math.min(1, progress * 5);
                    const along = 1 - 0.18 * squeeze + 0.14 * stretch;
                    const across = 1 + 0.14 * squeeze - 0.09 * stretch;
                    launch.sprite.setScale(
                        boardView.tileScale * (launch.horizontal ? along : across),
                        boardView.tileScale * (launch.horizontal ? across : along)
                    );
                    if (launch.primary && age >= 0 && age < 160) {
                        const t = age / 160;
                        graphics.lineStyle(4 * (1 - t), 0xffe6a3, (1 - t) ** 2);
                        graphics.strokeCircle(launch.origin.x, launch.origin.y, 17 + 42 * (1 - (1 - t) ** 2));
                    }
                    launch.sprite.x = launch.origin.x + (launch.endpoint.x - launch.origin.x) * progress;
                    launch.sprite.y = launch.origin.y + (launch.endpoint.y - launch.origin.y) * progress;
                    const { x, y } = launch.sprite;
                    const separation = Math.hypot(x - launch.origin.x, y - launch.origin.y);
                    if (!launch.primary) launch.sprite.alpha = Math.min(1, separation / 25);
                    // Soft concentric highlights keep the silhouette legible over a gem.
                    for (let i = 0; i < 5; i++) {
                        graphics.fillStyle(0xffcb55, 0.075 * launch.sprite.alpha * charge);
                        graphics.fillCircle(x, y, 48 - i * 5);
                    }
                });

                hits.forEach(hit => {
                    if (elapsed < hit.at) return;
                    const sprite = boardView.getSprite(hit.tileId);
                    // Earlier chain stages may already have visually cleared this gem.
                    if (!sprite || !sprite.visible) return;
                    const saved = remember(sprite);
                    const progress = elapsed >= duration ? 1 : Math.min(1, (elapsed - hit.at) / hit.duration);
                    const size = 13 * Math.sin(progress * Math.PI);
                    for (const sign of [-1, 1]) {
                        const side = sign * (18 + 24 * progress);
                        const along = sign * (12 - 16 * progress);
                        glint(graphics, sprite.x + (hit.horizontal ? along : side),
                            sprite.y + (hit.horizontal ? side : along), size,
                            sign > 0 ? 0xffc75c : 0xfff9df, 1 - progress ** 2);
                    }
                    const scale = hitScale(progress);
                    sprite.setScale(saved.scaleX * scale, saved.scaleY * scale);
                    if (progress === 1) sprite.setVisible(false);
                });
                wave.update(elapsed);
            };

            completed = await new Promise((resolve, reject) => {
                onShutdown = () => resolve(false);
                scene.events.once("shutdown", onShutdown);
                const clock = { elapsed: 0 };
                const update = () => {
                    try {
                        render(clock.elapsed);
                    } catch (error) {
                        reject(error);
                    }
                };
                render(0);
                tween = scene.tweens.add({
                    targets: clock,
                    elapsed: duration,
                    duration,
                    ease: "Linear",
                    onUpdate: update,
                    onComplete: () => {
                        clock.elapsed = duration;
                        update();
                        resolve(true);
                    },
                    onStop: onShutdown
                });
            });
        } finally {
            if (onShutdown) scene.events.off("shutdown", onShutdown);
            tween?.remove();
            objects.forEach(object => object.destroy());
            wave.finish();
            if (!completed) {
                savedSprites.forEach((saved, sprite) => {
                    if (!sprite.scene) return;
                    sprite.setVisible(saved.visible);
                    sprite.setScale(saved.scaleX, saved.scaleY);
                });
            }
        }
    }
}
