import { ActivationTrigger, SpecialTile } from "../../model/Tile.js";
import createRocketPlan from "./createRocketPlan.js";

export default class RocketTile extends SpecialTile {
    constructor({ id, position, orientation }) {
        if (orientation !== "horizontal" && orientation !== "vertical") {
            throw new Error(`Invalid rocket orientation "${orientation}".`);
        }
        super({ id, position, type: "rocket", frame: orientation === "horizontal" ? 7 : 8 });
        this.orientation = orientation;
    }

    snapshot() {
        return { ...super.snapshot(), orientation: this.orientation };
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
        return createRocketPlan({
            sourceTileId: this.id,
            origin: this.position,
            orientations: [this.orientation]
        }, board);
    }
}
