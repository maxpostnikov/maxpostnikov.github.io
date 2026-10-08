import createRocketPlan from "./createRocketPlan.js";

export default class RocketComboRule {
    evaluate(tileA, tileB, context, board) {
        const rockets = Number(tileA.type === "rocket") + Number(tileB.type === "rocket");
        const hasBomb = tileA.type === "bomb" || tileB.type === "bomb";
        if (rockets !== 2 && !(rockets === 1 && hasBomb)) return null;

        return createRocketPlan({
            sourceTileId: tileA.id,
            origin: context.swap.toA,
            orientations: ["horizontal", "vertical"],
            radius: hasBomb ? 1 : 0,
            consumedTileIds: [tileA.id, tileB.id]
        }, board);
    }
}
