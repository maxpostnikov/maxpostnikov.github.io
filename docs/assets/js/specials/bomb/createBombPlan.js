/** Square blast footprint, including the source, plus nearby visual displacement. */
export default function createBombPlan({ sourceTileId, origin, radius = 2, consumedTileIds = [] }, board) {
    const targets = [];
    const hitTiles = [];
    const affectedTiles = [];
    const effectRadius = radius + 2;

    for (let dy = -effectRadius; dy <= effectRadius; dy++) {
        for (let dx = -effectRadius; dx <= effectRadius; dx++) {
            const position = { x: origin.x + dx, y: origin.y + dy };
            const tile = board.get(position);
            if (!tile) continue;

            const distance = Math.max(Math.abs(dx), Math.abs(dy));
            const snapshot = { tileId: tile.id, position };
            if (distance <= radius) {
                targets.push(position);
                hitTiles.push(snapshot);
            }
            if (distance > 0) affectedTiles.push(snapshot);
        }
    }

    return {
        sourceTileId,
        consumedTileIds,
        targets,
        effects: [{
            type: "bomb-explosion",
            sourceTileId,
            origin: { ...origin },
            radius,
            hitTiles,
            consumedTileIds,
            affectedTiles
        }]
    };
}
