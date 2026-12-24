import SpriteDisplacements from "../../effects/SpriteDisplacements.js";
import { WAVE_DEPTH, WAVE_PUSH, waveStrength } from "./RocketWaveProfile.js";

/** One continuous wake per projectile, restored before that projectile exits. */
export default class RocketImpactWave {
    constructor(boardView, scene) {
        this.boardView = boardView;
        this.launches = [];
        this.displaced = new SpriteDisplacements(scene);
        this.scene = scene;
        this.channel = {};
        const pipeline = scene.cameras?.main?.getPostPipeline?.("RocketWavePipeline");
        this.pipeline = Array.isArray(pipeline) ? pipeline[0] : pipeline;
    }

    addLaunch(launch, origin, affectedTiles) {
        const axis = launch.horizontal ? "x" : "y";
        const side = launch.horizontal ? "y" : "x";
        // Horizontal launches already own every column. Vertical ones can
        // start while another resolution is playing beside them.
        const neighbors = affectedTiles.filter(tile =>
            launch.horizontal || !this.scene.columnLocks?.isLocked(tile.position.x)
        ).map(tile => ({
            ...tile,
            distance: (tile.position[axis] - origin[axis]) * launch.direction,
            side: tile.position[side] - origin[side]
        })).filter(tile => tile.distance >= 0 && Math.abs(tile.side) >= 1 && Math.abs(tile.side) <= WAVE_DEPTH);
        this.launches.push({ ...launch, neighbors });
    }

    update(elapsed) {
        const offsets = new Map();
        const trails = [];
        this.launches.forEach(launch => {
            const age = elapsed - launch.delay;
            if (age <= 0 || age >= launch.duration) return;
            const cell = launch.horizontal ? this.boardView.tileWidth : this.boardView.tileHeight;
            const axis = launch.horizontal ? "x" : "y";
            const length = Math.abs(launch.endpoint[axis] - launch.origin[axis]) / cell;
            const head = length * (age / launch.duration) ** 2;
            trails.push({
                ...launch.origin, horizontal: launch.horizontal, direction: launch.direction,
                head, length, cellWidth: this.boardView.tileWidth, cellHeight: this.boardView.tileHeight,
                strength: waveStrength(Math.max(1, head - 1), 1, head, length)
            });
            launch.neighbors.forEach(tile => {
                const strength = waveStrength(tile.distance, Math.abs(tile.side), head, length);
                const sprite = this.boardView.getSprite(tile.tileId);
                if (!strength || !sprite?.visible) return;
                if (!this.displaced.claim(sprite, tile.position.x)) return;
                const offset = offsets.get(sprite) ?? { x: 0, y: 0 };
                const sideAxis = launch.horizontal ? "y" : "x";
                const cellSize = launch.horizontal ? this.boardView.tileHeight : this.boardView.tileWidth;
                const push = Math.sign(tile.side) * cellSize * WAVE_PUSH * strength;
                // Stacking wakes would squeeze side rows into their neighbors.
                if (Math.abs(push) > Math.abs(offset[sideAxis])) offset[sideAxis] = push;
                offsets.set(sprite, offset);
            });
        });
        this.displaced.origins.forEach((origin, sprite) => {
            if (!sprite.scene) return;
            const offset = offsets.get(sprite) ?? { x: 0, y: 0 };
            const maxX = this.boardView.tileWidth * WAVE_PUSH;
            const maxY = this.boardView.tileHeight * WAVE_PUSH;
            sprite.x = origin.x + Math.max(-maxX, Math.min(maxX, offset.x));
            sprite.y = origin.y + Math.max(-maxY, Math.min(maxY, offset.y));
        });
        this.pipeline?.setTrails(this.channel, trails);
    }

    finish() {
        this.displaced.finish();
        this.pipeline?.clearTrails(this.channel);
    }
}
