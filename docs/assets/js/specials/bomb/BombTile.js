import { ActivationTrigger, SpecialTile } from "../../model/Tile.js";
import createBombPlan from "./createBombPlan.js";

export default class BombTile extends SpecialTile {
    constructor({ id, position }) {
        super({
            id,
            position,
            type: "bomb",
            frame: 6
        });
    }

    getActivationPlan(context, board) {
        if (
            context.trigger !== ActivationTrigger.TAP &&
            context.trigger !== ActivationTrigger.SWAP &&
            context.trigger !== ActivationTrigger.MATCH_CLEAR &&
            context.trigger !== ActivationTrigger.SPECIAL_CLEAR
        ) {
            return null;
        }

        return createBombPlan({
            sourceTileId: this.id,
            origin: this.position
        }, board);
    }
}
