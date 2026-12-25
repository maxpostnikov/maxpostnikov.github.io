import { ActivationTrigger } from "./Tile.js";
import { collectEventColumns } from "./BoardEventColumns.js";

export default class ResolutionEngine {
    constructor({ board, matchAnalyzer, specialTileRegistry, maxCascades = 100 }) {
        this.board = board;
        this.coins = 0;
        this.matchAnalyzer = matchAnalyzer;
        this.specialTileRegistry = specialTileRegistry;
        this.maxCascades = maxCascades;
    }

    // On a settled board every new run passes through a swapped cell.
    findHint(random = Math.random) {
        const matches = [];
        const specials = [];
        for (const fromA of this.board.positions()) {
            const tileA = this.board.get(fromA);
            if (!tileA || tileA.isSpecial) continue;
            const { x, y } = fromA;
            for (const fromB of [{ x: x + 1, y }, { x, y: y + 1 }]) {
                const tileB = this.board.get(fromB);
                if (!tileB || tileB.isSpecial || tileA.matchKey === tileB.matchKey) continue;

                this.board.swap(fromA, fromB);
                try {
                    const analysis = this.matchAnalyzer.analyze(this.board, {
                        through: [fromA, fromB]
                    });
                    const clusters = analysis.clusters.filter(cluster =>
                        cluster.tiles.includes(tileA) || cluster.tiles.includes(tileB)
                    );
                    if (!clusters.length) continue;
                    const context = {
                        trigger: ActivationTrigger.SWAP,
                        cascadeDepth: 0,
                        analysis,
                        swap: {
                            tileAId: tileA.id, tileBId: tileB.id,
                            fromA, fromB, toA: fromB, toB: fromA
                        }
                    };
                    const createsSpecial = clusters.some(cluster =>
                        this.specialTileRegistry.evaluateCreation(cluster, context)
                    );
                    const pool = createsSpecial ? specials : matches;
                    pool.push([tileA.id, tileB.id]);
                } finally {
                    this.board.swap(fromA, fromB);
                }
            }
        }
        const pool = specials.length ? specials : matches;
        return pool.length ? pool[Math.floor(random() * pool.length)] : null;
    }

    dispatchSwap(positionA, positionB, context = {}) {
        const fromA = { ...positionA };
        const fromB = { ...positionB };
        const tileA = this.board.get(fromA);
        const tileB = this.board.get(fromB);
        const blockedColumns = context.blockedColumns ?? new Set();

        if (
            !tileA ||
            !tileB ||
            blockedColumns.has(fromA.x) ||
            blockedColumns.has(fromB.x) ||
            !this.board.areAdjacent(fromA, fromB)
        ) {
            return { accepted: false, events: [] };
        }

        this.board.swap(fromA, fromB);
        const events = [{
            type: "swap",
            moves: [
                { tileId: tileA.id, from: fromA, to: { ...tileA.position } },
                { tileId: tileB.id, from: fromB, to: { ...tileB.position } }
            ]
        }];
        const actionContext = {
            ...context,
            trigger: ActivationTrigger.SWAP,
            blockedColumns,
            swap: {
                tileAId: tileA.id,
                tileBId: tileB.id,
                fromA,
                fromB,
                toA: { ...tileA.position },
                toB: { ...tileB.position }
            },
            cascadeDepth: 0
        };

        const comboPlan = this.specialTileRegistry.evaluateCombo(
            tileA,
            tileB,
            { ...actionContext, trigger: ActivationTrigger.COMBO },
            this.board
        );
        const directActivations = comboPlan
            ? [{ tile: null, plan: comboPlan, trigger: ActivationTrigger.COMBO }]
            : this.getDirectSwapActivations(tileA, tileB, actionContext);

        if (directActivations.length > 0) {
            const resolutionEvents = this.resolveActivationPlans(directActivations, actionContext);
            if (resolutionEvents.length === 0) {
                // A chain/effect reaches busy columns. Restore the tentative swap
                // without consuming tiles, random values, or presentation state.
                this.board.swap(tileA.position, tileB.position);
                return { accepted: false, events: [] };
            }
            events.push(...resolutionEvents);
            return { accepted: true, events };
        }

        if (blockedColumns.size && tileA.matchKey !== tileB.matchKey) {
            // The model already contains the landing positions. Check the whole
            // match before masking busy columns, including a possible fourth
            // gem or an intersecting run that would change special creation.
            const full = this.matchAnalyzer.analyze(this.board);
            const matches = full.clusters.filter(cluster =>
                cluster.tiles.includes(tileA) || cluster.tiles.includes(tileB)
            );
            if (matches.length) {
                const { removedTiles } = this.planWave({
                    initialTiles: matches.flatMap(cluster => cluster.tiles),
                    seedActivations: [],
                    context: { ...actionContext, analysis: full }
                });
                if (removedTiles.some(tile => blockedColumns.has(tile.position.x))) {
                    this.board.swap(tileA.position, tileB.position);
                    const required = new Set([tileA, tileB, ...removedTiles]);
                    return {
                        accepted: false,
                        events: [],
                        deferred: {
                            from: fromA, to: fromB,
                            required: Array.from(required, tile => ({
                                id: tile.id, position: { ...tile.position }
                            }))
                        }
                    };
                }
            }
        }

        const analysis = this.matchAnalyzer.analyze(this.board, {
            blockedColumns
        });
        // An initial or deferred match elsewhere cannot validate this swap.
        if (tileA.matchKey !== tileB.matchKey && analysis.runs.some(run =>
            run.tiles.includes(tileA) || run.tiles.includes(tileB)
        )) {
            const resolutionEvents = this.resolveMatchCascades(analysis, actionContext);
            if (resolutionEvents.length > 0) {
                events.push(...resolutionEvents);
                return { accepted: true, events };
            }
        }

        const revertFromA = { ...tileA.position };
        const revertFromB = { ...tileB.position };
        this.board.swap(revertFromA, revertFromB);
        events.push({
            type: "revert",
            moves: [
                { tileId: tileA.id, from: revertFromA, to: { ...tileA.position } },
                { tileId: tileB.id, from: revertFromB, to: { ...tileB.position } }
            ]
        });
        return { accepted: false, events };
    }

    dispatchTap(position, actionContext = {}) {
        const tile = this.board.get(position);
        const blockedColumns = actionContext.blockedColumns ?? new Set();
        if (!tile || blockedColumns.has(position.x)) {
            return { accepted: false, events: [] };
        }

        const context = {
            ...actionContext,
            trigger: ActivationTrigger.TAP,
            blockedColumns,
            position: { ...position },
            cascadeDepth: 0
        };
        const plan = tile.getActivationPlan(context, this.board);
        if (!plan) return { accepted: false, events: [] };

        const events = this.resolveActivationPlans([
            { tile, plan, trigger: ActivationTrigger.TAP }
        ], context);
        return { accepted: events.length > 0, events };
    }

    dispatchGeneric(plans, context = {}) {
        const actionContext = {
            ...context,
            trigger: context.trigger ?? ActivationTrigger.GENERIC,
            cascadeDepth: context.cascadeDepth ?? 0
        };
        const events = this.resolveActivationPlans(
            plans.map(plan => ({
                tile: null,
                plan,
                trigger: actionContext.trigger
            })),
            actionContext
        );
        return { accepted: plans.length > 0 && events.length > 0, events };
    }

    resolveCurrentMatches(context = {}) {
        const actionContext = {
            ...context,
            trigger: context.trigger ?? "board-check",
            cascadeDepth: context.cascadeDepth ?? 0
        };
        return this.resolveMatchCascades(
            this.matchAnalyzer.analyze(this.board, {
                blockedColumns: actionContext.blockedColumns
            }),
            actionContext
        );
    }

    resolveActivationPlans(activations, context) {
        const events = this.executeWave({
            initialTiles: [],
            seedActivations: activations,
            spawnCandidates: [],
            context
        });
        if (events.length === 0) return events;
        const nextAnalysis = this.matchAnalyzer.analyze(this.board, {
            blockedColumns: context.blockedColumns
        });
        if (nextAnalysis.clusters.length > 0) {
            events.push(...this.resolveMatchCascades(nextAnalysis, {
                ...context,
                trigger: "cascade",
                cascadeDepth: (context.cascadeDepth ?? 0) + 1
            }));
        }
        return events;
    }

    playableClusters(clusters, context) {
        if (!context.blockedColumns?.size || clusters.length < 2) return clusters;

        // Include neighboring coins and chain targets before mutating the board.
        // Shared gravity makes every cluster using a deferred column dependent too.
        const deferred = new Set(context.blockedColumns);
        const footprints = clusters.map(cluster => {
            const { events } = this.planWave({
                initialTiles: cluster.tiles, seedActivations: [], context
            });
            return [...collectEventColumns(events)];
        });
        let previousSize;
        do {
            previousSize = deferred.size;
            for (const columns of footprints) {
                if (columns.some(x => deferred.has(x))) {
                    columns.forEach(x => deferred.add(x));
                }
            }
        } while (deferred.size !== previousSize);

        return clusters.filter((_, i) => !footprints[i].some(x => deferred.has(x)));
    }

    resolveMatchCascades(initialAnalysis, context) {
        const events = [];
        let analysis = initialAnalysis;
        let cascadeDepth = context.cascadeDepth ?? 0;
        let cascadeCount = 0;

        while (analysis.clusters.length > 0) {
            if (cascadeCount++ >= this.maxCascades) {
                throw new Error("Match resolution exceeded the cascade safety limit.");
            }

            const matchContext = {
                ...context,
                trigger: cascadeDepth === 0 ? context.trigger : "cascade",
                cascadeDepth,
                analysis
            };
            const initialTiles = new Map();
            const spawnCandidates = [];

            const clusters = this.playableClusters(analysis.clusters, matchContext);
            if (!clusters.length) break;
            // An unrelated playable match must never commit a blocked swap.
            if (cascadeDepth === 0 && context.swap && !clusters.some(cluster =>
                cluster.tiles.some(tile => tile.id === context.swap.tileAId || tile.id === context.swap.tileBId)
            )) break;

            clusters.forEach(cluster => {
                cluster.tiles.forEach(tile => initialTiles.set(tile.id, tile));
                const candidate = this.specialTileRegistry.evaluateCreation(
                    cluster,
                    matchContext
                );
                if (candidate) spawnCandidates.push(candidate);
            });

            const waveEvents = this.executeWave({
                initialTiles: Array.from(initialTiles.values()),
                seedActivations: [],
                spawnCandidates,
                context: matchContext
            });
            // Leave blocked matches for the board check after column unlock.
            if (waveEvents.length === 0) break;
            events.push(...waveEvents);

            cascadeDepth++;
            analysis = this.matchAnalyzer.analyze(this.board, {
                blockedColumns: context.blockedColumns
            });
        }

        return events;
    }

    planWave({ initialTiles, seedActivations, context }) {
        const clearTiles = new Map();
        const activationQueue = [];
        const queuedIds = new Set();
        const activatedIds = new Set();
        const stages = [];

        const addClearTile = (tile, trigger, depth) => {
            if (!tile) return;
            clearTiles.set(tile.id, tile);
            if (
                tile.isSpecial &&
                !queuedIds.has(tile.id) &&
                !activatedIds.has(tile.id)
            ) {
                activationQueue.push({ tile, trigger, depth });
                queuedIds.add(tile.id);
            }
        };

        const addPlan = (tile, plan, trigger, depth) => {
            if (!plan) return;
            if (plan.sourceTileId && activatedIds.has(plan.sourceTileId)) return;
            if (plan.sourceTileId) activatedIds.add(plan.sourceTileId);
            // Combo participants are consumed together and must not fire again
            // as ordinary specials when the combined blast reaches them.
            (plan.consumedTileIds ?? []).forEach(id => {
                activatedIds.add(id);
                const consumed = this.board.getById(id);
                if (consumed) clearTiles.set(id, consumed);
            });
            const stage = stages[depth] ??= { activations: [], effects: [] };
            stage.activations.push({
                tileId: plan.sourceTileId ?? tile?.id ?? null,
                trigger,
                consumedTileIds: [...(plan.consumedTileIds ?? [])]
            });
            stage.effects.push(...(plan.effects ?? []));
            (plan.targets ?? []).forEach(position => {
                addClearTile(this.board.get(position), ActivationTrigger.SPECIAL_CLEAR, depth + 1);
            });
        };

        initialTiles.forEach(tile => {
            addClearTile(tile, ActivationTrigger.MATCH_CLEAR, 0);
            const { x, y } = tile.position;
            for (const position of [{ x: x - 1, y }, { x: x + 1, y }, { x, y: y - 1 }, { x, y: y + 1 }]) {
                const neighbor = this.board.get(position);
                if (neighbor?.type === "coin") clearTiles.set(neighbor.id, neighbor);
            }
        });
        seedActivations.forEach(({ tile, plan, trigger }) => {
            addPlan(tile, plan, trigger, 0);
        });

        for (let index = 0; index < activationQueue.length; index++) {
            const { tile, trigger, depth } = activationQueue[index];
            if (activatedIds.has(tile.id)) continue;

            const plan = tile.getActivationPlan({
                ...context,
                trigger
            }, this.board);
            addPlan(tile, plan, trigger, depth);
            activatedIds.add(tile.id);
        }

        const events = [];
        stages.forEach(stage => {
            events.push({ type: "activate", activations: stage.activations });
            if (stage.effects.length > 0) {
                events.push({ type: "effects", effects: stage.effects });
            }
        });

        const removedTiles = Array.from(clearTiles.values());
        if (removedTiles.length > 0) {
            events.push({
                type: "clear",
                tiles: removedTiles.map(tile => tile.snapshot())
            });
        }
        return { events, removedTiles };
    }

    executeWave({ initialTiles, seedActivations, spawnCandidates, context }) {
        // Plan the entire chain against one board before any mutation or refill.
        const { events, removedTiles } = this.planWave({
            initialTiles, seedActivations, context
        });
        const blockedColumns = context.blockedColumns ?? new Set();
        if (Array.from(collectEventColumns(events)).some(x => blockedColumns.has(x))) {
            return [];
        }
        if (removedTiles.length === 0) return events;

        const affectedColumns = new Set(
            removedTiles.map(tile => tile.position.x)
        );
        this.coins += this.board.removeTiles(removedTiles).filter(tile => tile.type === "coin").length;

        const spawned = [];
        spawnCandidates.forEach(candidate => {
            if (!this.board.get(candidate.position)) {
                const tile = this.board.createSpecialTile(
                    candidate.type,
                    candidate.position,
                    candidate.options
                );
                spawned.push(tile.snapshot());
            }
        });
        if (spawned.length > 0) {
            events.push({ type: "spawn-special", tiles: spawned });
        }

        const moves = this.board.collapseColumns(affectedColumns);
        if (moves.length > 0) {
            events.push({ type: "drop", moves });
        }

        const added = this.board.refillColumns(affectedColumns);
        if (added.length > 0) {
            events.push({ type: "refill", tiles: added });
        }
        return events;
    }

    getDirectSwapActivations(tileA, tileB, context) {
        const activations = [];
        const planA = tileA.getActivationPlan({
            ...context,
            otherTile: tileB
        }, this.board);
        const planB = tileB.getActivationPlan({
            ...context,
            otherTile: tileA
        }, this.board);

        if (planA) {
            activations.push({
                tile: tileA,
                plan: planA,
                trigger: ActivationTrigger.SWAP
            });
        }
        if (planB) {
            activations.push({
                tile: tileB,
                plan: planB,
                trigger: ActivationTrigger.SWAP
            });
        }
        return activations;
    }
}
