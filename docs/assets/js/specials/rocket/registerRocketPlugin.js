import RocketTile from "./RocketTile.js";
import RocketCreationRule from "./RocketCreationRule.js";
import RocketComboRule from "./RocketComboRule.js";
import RocketLaunchEffect from "./RocketLaunchEffect.js";

export default function registerRocketPlugin(specialTileRegistry, effectRegistry) {
    specialTileRegistry.register({
        type: "rocket",
        TileClass: RocketTile,
        creationRules: [new RocketCreationRule()],
        comboRules: [new RocketComboRule()]
    });
    effectRegistry.register("rocket-launch", new RocketLaunchEffect());
}
