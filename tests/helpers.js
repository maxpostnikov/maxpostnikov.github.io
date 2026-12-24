import BoardModel from "../docs/assets/js/model/BoardModel.js";
import SpecialTileRegistry from "../docs/assets/js/model/SpecialTileRegistry.js";
import EffectRegistry from "../docs/assets/js/effects/EffectRegistry.js";
import registerBombPlugin from "../docs/assets/js/specials/bomb/registerBombPlugin.js";
import registerRocketPlugin from "../docs/assets/js/specials/rocket/registerRocketPlugin.js";

export function createRegistry() {
    const registry = new SpecialTileRegistry();
    const effects = new EffectRegistry();
    registerBombPlugin(registry, effects);
    registerRocketPlugin(registry, effects);
    return registry;
}

export function createEmptyBoard(rows, cols, registry = createRegistry()) {
    let randomIndex = 0;
    const board = new BoardModel({
        rows,
        cols,
        specialTileRegistry: registry,
        random: () => (randomIndex++ % 6) / 6
    });
    board.removeTiles(board.getAllTiles());
    return board;
}

export function createBoardFromRows(rows, registry = createRegistry()) {
    const board = createEmptyBoard(rows.length, rows[0].length, registry);

    rows.forEach((row, y) => {
        row.forEach((value, x) => {
            if (value === null) return;
            if (value === "C") {
                board.createCoinTile({ x, y });
            } else if (value === "B") {
                board.createSpecialTile("bomb", { x, y });
            } else if (value === "H" || value === "V") {
                board.createSpecialTile("rocket", { x, y }, {
                    orientation: value === "H" ? "horizontal" : "vertical"
                });
            } else {
                board.createNormalTile({ x, y }, value);
            }
        });
    });
    return board;
}

export function tilePositions(event) {
    return event.tiles
        .map(tile => `${tile.position.x},${tile.position.y}`)
        .sort();
}
