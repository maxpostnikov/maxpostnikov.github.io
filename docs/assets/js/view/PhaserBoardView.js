import createCoinMesh from "./createCoinMesh.js";

// Gravity never moves a tile sideways. Preserve the engine's event order and
// refill entry indices while giving each column its own landing animation.
function splitByColumn(events) {
    const columns = new Map();
    for (const event of events) {
        const key = event.type === "drop" ? "moves" : "tiles";
        const parts = new Map();
        for (const entry of event[key]) {
            const x = (entry.to ?? entry.tile?.position ?? entry.position).x;
            if (!parts.has(x)) parts.set(x, []);
            parts.get(x).push(entry);
        }
        for (const [x, entries] of parts) {
            if (!columns.has(x)) columns.set(x, []);
            columns.get(x).push({ ...event, [key]: entries });
        }
    }
    return columns;
}

async function playEffectWave(view, stages, events, start, onProgress) {
    if (events[start]?.type !== "clear") {
        await view.effectRegistry.playChain(stages, view, view.scene);
        return start;
    }
    let end = start + 1;
    if (events[end]?.type === "spawn-special") end++;
    if (events[end]?.type === "drop") end++;
    if (events[end]?.type === "refill") end++;

    let columns;
    const landings = [];
    let failure;
    const settle = x => {
        columns ??= splitByColumn(events.slice(start, end));
        const steps = columns.get(x);
        if (!steps) return;
        columns.delete(x);
        view.scene.events.emit("columns-settling", new Set([x]));
        // Observe errors immediately, even if other effects are still running.
        landings.push(view.playEvents(steps)
            .then(() => onProgress?.(end, x))
            .catch(error => { failure ??= error; }));
    };
    try {
        await view.effectRegistry.playChain(stages, view, view.scene, settle);
        // Untimed players leave the whole wave for the normal playback loop.
        if (!columns) return start;
        for (const x of columns.keys()) settle(x);
    } finally {
        await Promise.all(landings);
    }
    if (failure) throw failure;
    return end;
}

/** Renders logical board events with Phaser sprites and tweens. */
export default class PhaserBoardView {
    constructor({
        scene,
        board,
        effectRegistry,
        tileWidth,
        tileHeight,
        tileScale
    }) {
        this.scene = scene;
        this.board = board;
        this.effectRegistry = effectRegistry;
        this.tileWidth = tileWidth;
        this.tileHeight = tileHeight;
        this.tileScale = tileScale;
        this.group = scene.add.group();
        this.sprites = new Map();
        this.selectedTileId = null;
        this.wiggleTween = null;
        this.hintTween = null;
    }

    createCoinCounter() {
        // Canvas antialiases the curves even when the WebGL framebuffer has no MSAA.
        const textures = this.scene.textures;
        const density = Math.ceil(this.scene.cameras.main.zoom);
        const key = `coin-panel-${density}`;
        if (!textures.exists(key)) {
            const panel = textures.createCanvas(key, 144 * density, 54 * density);
            const ctx = panel.getContext();
            ctx.scale(density, density);
            ctx.beginPath();
            ctx.roundRect(2, 2, 140, 50, 25);
            ctx.fillStyle = "rgba(48, 25, 20, 0.9)";
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = "rgba(233, 169, 87, 0.8)";
            ctx.stroke();
            panel.refresh();
        }
        this.scene.add.image(80, 40, key).setDisplaySize(144, 54).setDepth(5);
        this.coinIcon = createCoinMesh(this.scene, 36, 40).setDepth(6);
        this.coinIcon.setScale(52 / this.coinIcon.frame.width);
        this.coinLabel = this.scene.add.text(100, 40, "0", {
            fontFamily: "Arial, sans-serif", fontStyle: "bold", fontSize: "28px",
            color: "#fff2cc", resolution: this.scene.cameras.main.zoom
        }).setOrigin(0.5).setDepth(6);
        this.displayedCoins = 0;
    }

    flyCoin(sprite) {
        // The flight owns this mesh now. Board cleanup and input can move on.
        this.sprites.delete(sprite.tileId);
        this.group.remove(sprite);
        sprite.disableInteractive();
        sprite.idleTilt.stop();
        sprite.setDepth(7);
        const { x, y, rotateY, scaleX } = sprite;
        const dx = x - this.coinIcon.x;
        const dy = y - this.coinIcon.y;
        const distance = Math.hypot(dx, dy);
        // Bow horizontal paths downward and vertical paths to the right.
        const bend = (dx > dy ? -1 : 1) * Math.min(0.32, 150 / distance);
        const flight = { progress: 0 };
        this.scene.tweens.add({
            targets: flight,
            progress: 1,
            duration: 480 + Math.min(160, distance * 0.2),
            ease: "Cubic.easeInOut",
            onUpdate: () => {
                const t = flight.progress;
                const arc = 4 * bend * t * (1 - t);
                sprite.setPosition(x - dx * t + dy * arc, y - dy * t - dx * arc);
                sprite.rotateY = rotateY * (1 - t);
                sprite.setScale(scaleX + (this.coinIcon.scaleX - scaleX) * t);
            },
            onComplete: () => {
                sprite.destroy();
                this.coinLabel.setText(String(++this.displayedCoins));
                this.coinLabel.setScale(Math.min(1, 76 / this.coinLabel.width));
            }
        });
    }

    createInitialTiles() {
        this.board.getAllTiles().forEach(tile => {
            this.createSprite(tile.snapshot());
        });
    }

    createSprite(tile, { scale = this.tileScale } = {}) {
        const pixel = this.positionToPixel(tile.position);
        const sprite = tile.type === "coin"
            ? createCoinMesh(this.scene, pixel.x, pixel.y)
            : this.scene.add.sprite(pixel.x, pixel.y, tile.appearance.texture, tile.appearance.frame);
        sprite.setScale(scale);
        sprite.setInteractive();
        sprite.tileId = tile.id;
        sprite.isCoin = tile.type === "coin";
        if (sprite.isCoin) {
            const tilt = tile.position.x % 2 ? 24 : -24;
            sprite.idleTilt = this.scene.tweens.add({
                targets: sprite,
                rotateY: { from: -tilt, to: tilt },
                duration: 1800 + (tile.position.y % 4) * 100,
                ease: "Sine.easeInOut",
                yoyo: true,
                repeat: -1
            });
        }
        this.group.add(sprite);
        this.sprites.set(tile.id, sprite);
        return sprite;
    }

    getSprite(tileId) {
        return this.sprites.get(tileId) ?? null;
    }

    getTileId(sprite) {
        return this.group.contains(sprite) ? sprite.tileId : null;
    }

    positionToPixel({ x, y }) {
        return {
            x: x * this.tileWidth + this.tileWidth / 2,
            y: y * this.tileHeight + this.tileHeight / 2
        };
    }

    async playEvents(events, onProgress) {
        for (let i = 0; i < events.length;) {
            const event = events[i++];
            if (event.type !== "effects") {
                if (event.type === "spawn-special" || event.type === "drop") {
                    // Spawn creates sprites synchronously. Scale and position can
                    // animate together, and refills follow the same fall curve.
                    const landing = [this.playEvent(event)];
                    if (event.type === "spawn-special" && events[i]?.type === "drop") {
                        landing.push(this.playEvent(events[i++]));
                    }
                    if (events[i]?.type === "refill") landing.push(this.playEvent(events[i++]));
                    await Promise.all(landing);
                } else {
                    await this.playEvent(event);
                }
                onProgress?.(i);
                continue;
            }

            // Chain depth describes discovery order, not animation barriers.
            // Never look past the clear into a subsequent cascade.
            const stages = [event.effects];
            while (events[i]?.type === "activate" || events[i]?.type === "effects") {
                const next = events[i++];
                if (next.type === "effects") stages.push(next.effects);
            }
            i = await playEffectWave(this, stages, events, i, onProgress);
            onProgress?.(i);
        }
    }

    async playEvent(event) {
        switch (event.type) {
        case "swap":
        case "drop":
            await this.moveSprites(event.moves, event.type === "swap" ? 200 : 400);
            break;
        case "revert":
            await this.playRevert(event.moves);
            break;
        case "activate":
            break;
        case "effects":
            await this.effectRegistry.play(event.effects, this, this.scene);
            break;
        case "clear":
            await this.clearTiles(event.tiles);
            break;
        case "spawn-special":
            await this.spawnSpecialTiles(event.tiles);
            break;
        case "refill":
            await this.refillTiles(event.tiles);
            break;
        default:
            throw new Error(`Unknown board event "${event.type}".`);
        }
    }

    async moveSprites(moves, duration) {
        await Promise.all(moves.map(move => {
            const sprite = this.getSprite(move.tileId);
            if (!sprite) return Promise.resolve();
            const pixel = this.positionToPixel(move.to);
            return this.tween({
                targets: sprite,
                x: pixel.x,
                y: pixel.y,
                duration,
                ease: duration === 400 ? "Bounce.easeOut" : "Linear"
            });
        }));
    }

    async playRevert(moves) {
        const sprites = moves
            .map(move => this.getSprite(move.tileId))
            .filter(Boolean);

        if (sprites.length > 0) {
            await this.tween({
                targets: sprites,
                x: "+=4",
                yoyo: true,
                repeat: 2,
                duration: 50
            });
        }
        await this.moveSprites(moves, 200);
    }

    async clearTiles(tiles) {
        if (tiles.some(tile => tile.id === this.selectedTileId)) {
            this.clearSelection();
        }
        await Promise.all(tiles.map(tile => {
            const sprite = this.getSprite(tile.id);
            if (sprite?.isCoin) {
                this.flyCoin(sprite);
                return;
            }
            // Effects can finish a tile's disappearance before this final cleanup.
            if (!sprite || !sprite.visible) return Promise.resolve();
            return this.tween({
                targets: sprite,
                scale: 0,
                duration: 200
            });
        }));

        tiles.forEach(tile => this.destroySprite(tile.id));
    }

    async spawnSpecialTiles(tiles) {
        await Promise.all(tiles.map(tile => {
            const sprite = this.createSprite(tile, { scale: 0 });
            return this.tween({
                targets: sprite,
                scale: this.tileScale,
                duration: 400,
                ease: "Back.out"
            });
        }));
    }

    async refillTiles(entries) {
        await Promise.all(entries.map(entry => {
            const sprite = this.createSprite(entry.tile);
            const target = this.positionToPixel(entry.tile.position);
            const top = this.board.firstRow(entry.tile.position.x) * this.tileHeight;
            sprite.y = top - this.tileHeight * (entry.entryIndex + 1);
            const drop = {
                targets: sprite,
                y: target.y,
                duration: 400,
                ease: "Bounce.easeOut"
            };

            if (top > 0) {
                const revealStart = top + this.tileHeight * 0.1;
                const revealDistance = this.tileHeight * 0.4;
                sprite.alpha = 0;
                drop.onUpdate = () => {
                    // Keep the tile opaque through the landing bounce.
                    if (sprite.alpha === 1 || sprite.y <= revealStart) return;
                    sprite.alpha = Math.min(1, (sprite.y - revealStart) / revealDistance);
                };
            }
            return this.tween(drop);
        }));
    }

    async playResize({ removed, moves, added }) {
        this.clearSelection();
        removed.forEach(tile => this.destroySprite(tile.id));
        await this.moveSprites(moves, 400);
        await this.refillTiles(added);
    }

    showHint(tileIds) {
        this.clearHint();
        const [a, b] = tileIds.map(id => this.getSprite(id));
        if (!a || !b) return;
        const dx = (b.x - a.x) * 0.1;
        const dy = (b.y - a.y) * 0.1;
        const ax = a.x, ay = a.y, bx = b.x, by = b.y;
        const nudge = amount => {
            a.setPosition(ax + dx * amount, ay + dy * amount);
            b.setPosition(bx - dx * amount, by - dy * amount);
        };
        this.hintTween = this.scene.tweens.addCounter({
            from: 0, to: 1, duration: 150, ease: "Sine.easeInOut",
            yoyo: true, repeat: 2,
            onUpdate: tween => nudge(tween.getValue()),
            onStop: () => nudge(0),
            onComplete: () => {
                nudge(0);
                this.hintTween = null;
            }
        });
    }

    clearHint() {
        if (this.hintTween) {
            this.hintTween.stop();
            this.hintTween = null;
        }
    }

    select(tileId) {
        this.clearSelection();
        const sprite = this.getSprite(tileId);
        if (!sprite) return;

        this.selectedTileId = tileId;
        sprite.setScale(this.tileScale * 1.1);
        this.wiggleTween = this.scene.tweens.add({
            targets: sprite,
            angle: { from: -5, to: 5 },
            duration: 200,
            yoyo: true,
            repeat: -1
        });
    }

    clearSelection() {
        if (this.wiggleTween) {
            this.wiggleTween.stop();
            this.wiggleTween = null;
        }
        if (this.selectedTileId) {
            const sprite = this.getSprite(this.selectedTileId);
            if (sprite) {
                sprite.angle = 0;
                sprite.setScale(this.tileScale);
            }
        }
        this.selectedTileId = null;
    }

    destroySprite(tileId) {
        const sprite = this.getSprite(tileId);
        if (!sprite) return;
        sprite.idleTilt?.stop();
        sprite.destroy();
        this.sprites.delete(tileId);
    }

    tween(config) {
        return new Promise(resolve => {
            this.scene.tweens.add({
                ...config,
                onComplete: resolve
            });
        });
    }
}
