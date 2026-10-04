import createBombPlan from "./createBombPlan.js";

export default class BombComboRule {
    evaluate(tileA, tileB, context, board) {
        if (tileA.type !== "bomb" || tileB.type !== "bomb") return null;

        return {
            ...createBombPlan({
                sourceTileId: tileA.id,
                origin: context.swap.toA,
                radius: 4
            }, board),
            consumedTileIds: [tileA.id, tileB.id]
        };
    }
}
