const samePosition = (left, right) => left.x === right.x && left.y === right.y;

/** Bomb intersections take priority; straight runs of four or more make rockets. */
export default class RocketCreationRule {
    constructor({ priority = 50 } = {}) {
        this.priority = priority;
    }

    evaluate(matchCluster, context = {}) {
        const run = matchCluster.runs.find(run => run.length >= 4);
        if (!run) return null;

        const preferred = context.cascadeDepth === 0 && context.swap
            ? [context.swap.toA, context.swap.toB].find(position =>
                run.positions.some(other => samePosition(position, other))
            )
            : null;

        return {
            position: { ...(preferred ?? run.positions[Math.floor((run.length - 1) / 2)]) },
            options: { orientation: run.orientation }
        };
    }
}
