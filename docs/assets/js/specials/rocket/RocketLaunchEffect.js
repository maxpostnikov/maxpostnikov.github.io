import RocketImpactWave from "./RocketImpactWave.js";

const LAUNCH_DURATION_MS = 500;
const EDGE_EXIT_MS = 100;
const HIT_DURATION_MS = 300;
// The visible art occupies about 80% of a cell, excluding transparent padding.
const CONTACT_EXTENT = 0.8;
const easeInOut = progress => (1 - Math.cos(Math.PI * progress)) / 2;

function hitScale(progress) {
    if (progress < 1 / 3) return 1 + 0.22 * easeInOut(progress * 3);
    return 1.22 * (1 - easeInOut((progress - 1 / 3) * 1.5));
}

/** Travel, contact pops, and delayed opposing launches share one animation clock. */
export default class RocketLaunchEffect {
    async play(events, boardView, scene) {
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
            const consumedIds = new Set(events.flatMap(event =>
                [event.sourceTileId, ...(event.consumedTileIds ?? [])]
            ));
            consumedIds.forEach(id => {
                const sprite = boardView.getSprite(id);
                if (!sprite) return;
                remember(sprite);
                sprite.setVisible(false);
            });

            events.forEach(event => event.lines.forEach(line => {
                const horizontal = line.orientation === "horizontal";
                const axis = horizontal ? "x" : "y";
                const cellSize = horizontal ? boardView.tileWidth : boardView.tileHeight;
                const origin = boardView.positionToPixel(line.origin);
                // Start in the direction the existing artwork points: right or up.
                const directions = horizontal ? [1, -1] : [-1, 1];
                const firstEndpoint = directions[0] < 0 ? line.from : line.to;
                const firstDistance = Math.abs(firstEndpoint[axis] - line.origin[axis]) + 1;
                // A projectile already at the outward edge only needs to leave its
                // cell; it must not hold up the rocket crossing the actual board.
                const firstDuration = firstDistance === 1 ? EDGE_EXIT_MS : LAUNCH_DURATION_MS;
                const reverseDelay = firstDuration / firstDistance;

                directions.forEach((direction, index) => {
                    const delay = index === 0 ? 0 : reverseDelay;
                    const endpoint = boardView.positionToPixel(direction < 0 ? line.from : line.to);
                    // Travel fully off the board before removing the projectile.
                    endpoint[axis] += direction * cellSize;
                    const duration = index === 0 ? firstDuration : LAUNCH_DURATION_MS - delay;
                    const distanceInCells = Math.abs(endpoint[axis] - origin[axis]) / cellSize;
                    const cellTravelMs = duration / distanceInCells;
                    const launch = { horizontal, origin, endpoint, direction, delay, duration, sprite: null };
                    launches.push(launch);
                    wave.addLaunch(launch, line.origin, event.affectedTiles);

                    event.hitTiles.forEach(tile => {
                        if (consumedIds.has(tile.tileId)) return;
                        const onLine = horizontal ? tile.position.y === line.origin.y : tile.position.x === line.origin.x;
                        const distance = (tile.position[axis] - line.origin[axis]) * direction;
                        if (!onLine || distance < 0) return;
                        const at = delay + Math.max(0, distance - CONTACT_EXTENT) * cellTravelMs;
                        if (tile.isSpecial) return;
                        const existing = hits.get(tile.tileId);
                        if (existing && existing.at <= at) return;
                        hits.set(tile.tileId, {
                            tileId: tile.tileId, at,
                            duration: Math.min(HIT_DURATION_MS, delay + duration - at)
                        });
                    });
                });
            }));

            const duration = Math.max(...launches.map(launch => launch.delay + launch.duration));

            const render = elapsed => {
                launches.forEach(launch => {
                    const age = elapsed - launch.delay;
                    if (age < 0) return;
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
                    const progress = age / launch.duration;
                    launch.sprite.x = launch.origin.x + (launch.endpoint.x - launch.origin.x) * progress;
                    launch.sprite.y = launch.origin.y + (launch.endpoint.y - launch.origin.y) * progress;
                });

                hits.forEach(hit => {
                    if (elapsed < hit.at) return;
                    const sprite = boardView.getSprite(hit.tileId);
                    // Earlier chain stages may already have visually cleared this gem.
                    if (!sprite || !sprite.visible) return;
                    const saved = remember(sprite);
                    const progress = Math.min(1, (elapsed - hit.at) / hit.duration);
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
