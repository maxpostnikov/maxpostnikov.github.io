function addPosition(columns, position) {
    if (position && Number.isInteger(position.x)) {
        columns.add(position.x);
    }
}

// The model has already applied every cascade. A column is safe for input
// once playback has caught up with its last change, even across gaps.
export function lastEventByColumn(events) {
    const last = new Map();
    events.forEach((event, index) => {
        for (const column of collectEventColumns([event])) last.set(column, index);
    });
    return last;
}

export function collectEventColumns(events) {
    const columns = new Set();

    events.forEach(event => {
        (event.moves ?? []).forEach(move => {
            addPosition(columns, move.from);
            addPosition(columns, move.to);
        });

        (event.tiles ?? []).forEach(entry => {
            addPosition(columns, entry.position ?? entry.tile?.position);
        });

        (event.effects ?? []).forEach(effect => {
            addPosition(columns, effect.origin);
            // Effects with interruptible side motion only reserve direct hits.
            (effect.hitTiles ?? effect.affectedTiles ?? []).forEach(tile => {
                addPosition(columns, tile.position);
            });
        });
    });

    return columns;
}
