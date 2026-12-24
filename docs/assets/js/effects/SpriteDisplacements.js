// Overlapping visual waves must never both write the same sprite's position.
const moving = new WeakSet();

export default class SpriteDisplacements {
    constructor(scene) {
        this.scene = scene;
        this.origins = new Map();
        this.released = new Set();
        this.releaseColumns = columns => {
            columns.forEach(x => this.released.add(x));
            this.origins.forEach((origin, sprite) => {
                if (columns.has(origin.column)) this.restore(sprite, origin);
            });
        };
        scene.events.on("columns-locked", this.releaseColumns);
        scene.events.on("columns-settling", this.releaseColumns);
    }

    claim(sprite, column) {
        if (this.origins.has(sprite)) return this.origins.get(sprite);
        if (this.released.has(column) || moving.has(sprite)) return null;
        const origin = { x: sprite.x, y: sprite.y, column };
        moving.add(sprite);
        this.origins.set(sprite, origin);
        return origin;
    }

    restore(sprite, origin) {
        this.origins.delete(sprite);
        moving.delete(sprite);
        if (sprite.scene) {
            sprite.x = origin.x;
            sprite.y = origin.y;
        }
    }

    finish() {
        this.scene.events.off("columns-locked", this.releaseColumns);
        this.scene.events.off("columns-settling", this.releaseColumns);
        this.origins.forEach((origin, sprite) => this.restore(sprite, origin));
    }
}
