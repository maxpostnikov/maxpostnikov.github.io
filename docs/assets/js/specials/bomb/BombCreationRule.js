const samePosition = (left, right) => left.x === right.x && left.y === right.y;

/** L/T matches (including larger intersections) create one bomb per cluster. */
export default class BombCreationRule {
    constructor({ priority = 100 } = {}) {
        this.priority = priority;
    }

    evaluate(matchCluster, context = {}) {
        const horizontal = matchCluster.runs.filter(run =>
            run.orientation === "horizontal" && run.length >= 3
        );
        const vertical = matchCluster.runs.filter(run =>
            run.orientation === "vertical" && run.length >= 3
        );
        const intersections = horizontal.flatMap(row =>
            vertical
                .filter(column => column.matchKey === row.matchKey)
                .flatMap(column => row.positions.filter(position =>
                    column.positions.some(other => samePosition(position, other))
                ))
        );
        if (intersections.length === 0) return null;

        const preferred = context.cascadeDepth === 0 && context.swap
            ? [context.swap.toA, context.swap.toB].find(position =>
                matchCluster.positions.some(other => samePosition(position, other))
            )
            : null;

        return {
            position: { ...(preferred ?? intersections[0]) }
        };
    }
}
