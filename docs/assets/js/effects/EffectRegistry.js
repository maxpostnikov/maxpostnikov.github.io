export default class EffectRegistry {
    constructor() {
        this.players = new Map();
    }

    register(type, player) {
        if (this.players.has(type)) {
            throw new Error(`Effect type "${type}" is already registered.`);
        }
        this.players.set(type, player);
    }

    async playChain(stages, boardView, scene, onColumnReady) {
        const schedule = stages.length === 1 ? stages[0] : this.scheduleChain(stages);
        if (schedule) return this.play(schedule, boardView, scene, onColumnReady);

        // Preserve sequential playback for plugins without a contact timing model.
        for (const stage of stages) await this.play(stage, boardView, scene);
    }

    scheduleChain(stages) {
        const events = stages.flat();
        const pending = new Map(events.map(event => [event.sourceTileId, event]));
        if (pending.size !== events.length || events.some(event =>
            !event.sourceTileId || !this.players.get(event.type)?.contacts
        )) return null;

        // A longer chain can reach a tile before a distant direct hit.
        // Settle the earliest remaining source, including ties and cycles.
        const starts = new Map(stages[0].map(event => [event.sourceTileId, 0]));
        const scheduled = [];
        while (pending.size) {
            let at = Infinity;
            let source;
            for (const id of pending.keys()) {
                if (starts.get(id) < at) {
                    source = id;
                    at = starts.get(id);
                }
            }
            if (!source) return null;
            const event = pending.get(source);
            pending.delete(source);
            scheduled.push({ ...event, startMs: at });
            for (const { tileId, delay } of this.players.get(event.type).contacts(event)) {
                if (!pending.has(tileId)) continue;
                starts.set(tileId, Math.min(starts.get(tileId) ?? Infinity, at + delay));
            }
        }
        return scheduled;
    }

    async play(effectEvents, boardView, scene, onColumnReady) {
        const eventsByType = new Map();

        effectEvents.forEach(event => {
            if (!eventsByType.has(event.type)) eventsByType.set(event.type, []);
            eventsByType.get(event.type).push(event);
        });

        // Only the first impact owns a gem's disappearance, even when
        // different players cross the same cell at different times.
        const firstHits = new Map();
        const times = new Map();
        const deadlines = new Map();
        for (const event of effectEvents) {
            const player = this.players.get(event.type);
            if (!player?.contacts) {
                onColumnReady = null;
                continue;
            }
            for (const { tileId, delay, position, endDelay } of player.contacts(event)) {
                // Every crossing must pass before gravity, even when a different
                // effect owns the first hit. Each player has its own tween clock.
                if (!position || !Number.isFinite(endDelay)) onColumnReady = null;
                if (onColumnReady) {
                    const x = position.x;
                    if (!deadlines.has(x)) deadlines.set(x, new Map());
                    const byType = deadlines.get(x);
                    const end = (event.startMs ?? 0) + endDelay;
                    byType.set(event.type, Math.max(byType.get(event.type) ?? 0, end));
                }
                const time = (event.startMs ?? 0) + delay;
                if (times.get(tileId) <= time) continue;
                times.set(tileId, time);
                firstHits.set(tileId, event);
            }
        }

        await Promise.all(Array.from(eventsByType, async ([type, events]) => {
            const player = this.players.get(type);
            if (!player) {
                throw new Error(`No effect player is registered for "${type}".`);
            }
            const advance = elapsed => {
                for (const [x, byType] of deadlines) {
                    if (byType.get(type) <= elapsed) byType.delete(type);
                    if (byType.size) continue;
                    deadlines.delete(x);
                    onColumnReady(x);
                }
            };
            await player.play(events, boardView, scene, effectEvents, firstHits,
                onColumnReady ? advance : undefined);
        }));
    }
}
