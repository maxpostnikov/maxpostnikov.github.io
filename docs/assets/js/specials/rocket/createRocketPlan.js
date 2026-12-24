import { WAVE_DEPTH } from "./RocketWaveProfile.js";

/** Capture complete line footprints and visual endpoints before the board changes. */
export default function createRocketPlan({
    sourceTileId,
    origin,
    orientations,
    radius = 0,
    consumedTileIds = []
}, board) {
    const lines = [];
    const targets = new Map();
    const hitTiles = new Map();
    const affectedTiles = new Map();

    orientations.forEach(orientation => {
        const horizontal = orientation === "horizontal";
        for (let offset = -radius; offset <= radius; offset++) {
            const lineOrigin = {
                x: origin.x + (horizontal ? 0 : offset),
                y: origin.y + (horizontal ? offset : 0)
            };
            // A combo line can start in the counter cutout and still hit playable cells.
            if (lineOrigin.x < 0 || lineOrigin.x >= board.cols ||
                lineOrigin.y < 0 || lineOrigin.y >= board.rows) continue;

            const from = horizontal ? { x: 0, y: lineOrigin.y } : { x: lineOrigin.x, y: 0 };
            const to = horizontal
                ? { x: board.cols - 1, y: lineOrigin.y }
                : { x: lineOrigin.x, y: board.rows - 1 };
            lines.push({ orientation, origin: lineOrigin, from, to });

            const length = horizontal ? board.cols : board.rows;
            for (let index = 0; index < length; index++) {
                const position = horizontal
                    ? { x: index, y: lineOrigin.y }
                    : { x: lineOrigin.x, y: index };
                const tile = board.get(position);
                if (tile) {
                    targets.set(tile.id, position);
                    const snapshot = {
                        tileId: tile.id, position: { ...position }, isSpecial: tile.isSpecial
                    };
                    hitTiles.set(tile.id, snapshot);
                    affectedTiles.set(tile.id, snapshot);
                }
                // Side neighbors only move visually; they are never clear targets.
                for (let side = -WAVE_DEPTH; side <= WAVE_DEPTH; side++) {
                    if (side === 0) continue;
                    const neighborPosition = {
                        x: position.x + (horizontal ? 0 : side),
                        y: position.y + (horizontal ? side : 0)
                    };
                    const neighbor = board.get(neighborPosition);
                    if (!neighbor) continue;
                    affectedTiles.set(neighbor.id, {
                        tileId: neighbor.id, position: neighborPosition, isSpecial: neighbor.isSpecial
                    });
                }
            }
        }
    });

    return {
        sourceTileId,
        consumedTileIds: [...consumedTileIds],
        targets: Array.from(targets.values()),
        effects: [{
            type: "rocket-launch",
            sourceTileId,
            consumedTileIds: [...consumedTileIds],
            origin: { ...origin },
            lines,
            hitTiles: Array.from(hitTiles.values()),
            affectedTiles: Array.from(affectedTiles.values())
        }]
    };
}
