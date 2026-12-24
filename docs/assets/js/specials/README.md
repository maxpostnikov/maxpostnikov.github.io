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
   batch. Players implementing `contacts(event)` yield `{ tileId, delay }` in
   milliseconds. For a chain of these players the registry computes each
   source's earliest hit across all paths and passes `startMs` relative to the
   wave start. The optional fourth argument contains all effects in that wave.
   Other players retain sequential stages. For per-column gravity, include
   `position` and `endDelay` on every direct contact, including the source.
   Measure both delays from that effect's start. After rendering each frame,
   call the optional sixth argument `onFrame?.(elapsed)` with milliseconds
   since the wave began. Gravity waits for every player hitting that column
   to finish its last impact. Untimed waves retain full-wave playback.
   Effects list all displaced tiles in `affectedTiles`. By default these columns
   are locked. Effects that provide `hitTiles` lock only direct hits for their
   effect, and must yield side motion to busy columns and to `columns-locked`
   and `columns-settling` events. Moves, clears and refills always lock their own columns.
5. Export one registration function that registers the tile class and its rules
   with `SpecialTileRegistry`, then registers effect players with
   `EffectRegistry`. Call that function once from `Scene1.create()`.
6. Add all new runtime modules to `docs/sw.js` and increment its cache version.

`BombTile`, `BombCreationRule`, `BombComboRule`, `BombExplosionEffect`, and
`registerBombPlugin` are the reference implementation.

## Bomb rules

Intersecting same-color horizontal and vertical runs (L/T shapes of at least
five gems, including larger intersections) create one bomb. This rule has priority
100 and outranks rocket creation. On a player swap, creation prefers the moved matching
gem, then the other moved matching gem;
cascades use the first intersection in analyzer order. Creation precedes gravity.

A bomb is not a color wildcard. A tap on release, a swap with an adjacent tile,
or another special's clear activates a 5×5 square centered on the bomb. Swapping
two bombs consumes them in one 9×9 blast centered on the swap destination. Bombs
caught by either blast trigger ordinary 5×5 explosions on contact. Each square
ring reaches its targets 30 ms after the preceding ring. The outer two rings
only displace tiles and yield to moves outside the blast columns. Footprints include diagonal
corners and clip at board edges. Newly created bombs survive their creation wave.

Each bomb consumes its source sprites on detonation. The burst lasts 432 ms.
A cleared gem pops outward for 198 ms from first contact, even where rocket
and bomb paths intersect. Surviving neighbors move at most 10 CSS pixels and
return to their original centers. Up to eight simultaneous shader ripples
are shown, with individual bursts for all detonations.

## Rocket rules

Straight runs of four or more same-color gems create one rocket with the same
orientation as the run (creation priority 50). `RocketTile` requires an
`orientation` option of `horizontal` or `vertical`, retains it in snapshots, and
uses spritesheet frame 7 or 8 respectively. Rockets are not color wildcards.
On a player swap, creation prefers the moved matching gem, then the other moved
matching gem. Cascades use the upper/left-middle gem of the run. A new rocket
survives its creation wave, then falls with gravity.

A tap, swap, or another special's clear activates the rocket's entire row or
column. Its orientation stays fixed, and swaps activate from its new position.
Swapping two rockets of any orientations consumes them in a cross centered on
the player's destination (`context.swap.toA`). A rocket plus a bomb consumes both
and clears the three rows and three columns through that destination. All lines
clip at board edges. Hit specials chain individually, once each; only swaps form
combinations. All chain stages complete before gravity and refill.

`rocket-launch` effects capture line origins/endpoints, `hitTiles`, and all visually
`affectedTiles` in the pure plan, including whether each tile is special. Each launch
finishes in 500 ms. After a 60 ms windup, the two halves accelerate together
from a gold ring. The longer arm flies for 360 ms. The shorter one exits early.
Contact times use the inverse of the flight curve. Ordinary gems pop with two
glints over up to 130 ms and stay hidden until cleanup. Overlapping paths use
the first contact. Hit specials activate on the same contact curve as ordinary gem pops.
Only off-path gems move sideways, by up to 18% of a cell, tapering across three
neighboring rows or columns.
Overlapping wakes use the strongest push rather than adding their displacement.
Adjacent side rows retain at least 94% of their normal spacing. The launch
cell's side neighbors receive the strongest push. Early cells produce a stronger,
deeper opening; later cells produce a shallower one. The wake
closes smoothly without oscillation and fades fully over the last two cells of
flight. The distortion shader uses the same profile and centers a soft lens on
each displaced gem, stretching it across the wake and gently bowing its face.
Displacement provides the main impact; shader distortion is restrained to 6 CSS pixels.
Overlapping side lenses blend smoothly rather than switching at cell boundaries.
The warp fades with displacement, uses CSS pixels, and avoids the launch line.
Side gems
are never cleared or activated by the wake. Contact pops are shortened near the
edge so all motion finishes before gravity. Temporary objects, displacements,
and shader channels are cleaned up on completion, failure, or scene shutdown.
A vertical rocket locks its own column. Its side wave yields to other moves, so
adjacent vertical rockets can fire concurrently. Chains and cascades can lock
additional columns. Horizontal launches and rocket combos span all columns.
