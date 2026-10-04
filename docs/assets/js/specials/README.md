# Adding a Special Tile

A special-tile plugin connects pure gameplay logic to optional Phaser effects. It
must not add type-specific branches to `BoardModel`, `ResolutionEngine`, or
`Scene1`.

1. Create a logical tile class extending `SpecialTile`.
   `getActivationPlan(context, board)` may react to `ActivationTrigger` values
   and returns `{ sourceTileId, targets, effects, consumedTileIds? }` or `null`.
   Include the source position in `targets` if it should disappear. Plans must be
   pure: the engine previews the complete chain before mutating the board. Keep
   this class independent of Phaser. Tiles with no match key and no wildcard
   break color matches.
2. Create one or more creation-rule classes. A rule exposes a numeric `priority`
   and `evaluate(matchCluster, context)`, returning `{ position, options? }` or
   `null`. The highest-priority matching rule wins for each connected cluster.
3. For pair-specific behavior, add combo rules with
   `evaluate(tileA, tileB, context, board)`. Tiles are already swapped when the
   rule runs; `context.swap.toA` is the player's destination. Use
   `consumedTileIds` for participants that should disappear without activating
   independently.
4. If the activation emits visual effects, create an effect player implementing
   `async play(events, boardView, scene)`. Players receive same-type events as a
   batch for each chain depth. All chain stages play before clearing, gravity,
   and refill; each special activates once and each tile clears once per wave.
   Effects must list all displaced tiles in `affectedTiles` so column locking
   includes their visual reach. Actions whose full chain overlaps a busy column
   are rejected without mutation; the player can retry after it unlocks.
5. Export one registration function that registers the tile class and its rules
   with `SpecialTileRegistry`, then registers effect players with
   `EffectRegistry`. Call that function once from `Scene1.create()`.
6. Add all new runtime modules to `docs/sw.js` and increment its cache version.

`BombTile`, `BombCreationRule`, `BombComboRule`, `BombExplosionEffect`, and
`registerBombPlugin` are the reference implementation.

## Bomb rules

Intersecting same-color horizontal and vertical runs (L/T shapes of at least
five gems, including larger intersections) create one bomb. Straight four/five
matches clear normally. On a player swap, creation prefers the moved matching
gem, then the other moved matching gem;
cascades use the first intersection in analyzer order. Creation precedes gravity.

A bomb is not a color wildcard. A tap on release, a swap with an adjacent tile,
or another special's clear activates a 5×5 square centered on the bomb. Swapping
two bombs consumes them in one 9×9 blast centered on the swap destination. Bombs
caught by either blast trigger ordinary 5×5 explosions in successive chain
stages, with no gravity or refill between them. Footprints include diagonal
corners and clip at board edges. Newly created bombs survive their creation wave.
