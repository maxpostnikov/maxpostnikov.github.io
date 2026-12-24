import Tile, { ActivationTrigger } from "./Tile.js";

export default class CoinTile extends Tile {
    static get frame() { return 9; }

    constructor({ id, position }) {
        super({ id, position, type: "coin", wildcard: true, frame: CoinTile.frame });
    }

    getActivationPlan({ trigger }) {
        if (trigger !== ActivationTrigger.TAP) return null;
        return { sourceTileId: this.id, targets: [{ ...this.position }] };
    }
}
