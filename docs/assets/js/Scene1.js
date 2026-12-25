import EffectRegistry from "./effects/EffectRegistry.js";
import BoardModel from "./model/BoardModel.js";
import { lastEventByColumn } from "./model/BoardEventColumns.js";
import ColumnLockManager from "./model/ColumnLockManager.js";
import MatchAnalyzer from "./model/MatchAnalyzer.js";
import ResolutionEngine from "./model/ResolutionEngine.js";
import SpecialTileRegistry from "./model/SpecialTileRegistry.js";
import { ActivationTrigger } from "./model/Tile.js";
import registerBombPlugin from "./specials/bomb/registerBombPlugin.js";
import registerRocketPlugin from "./specials/rocket/registerRocketPlugin.js";
import PhaserBoardView from "./view/PhaserBoardView.js";
import { configureCamera } from "./view/DisplayMetrics.js";

const HINT_DELAY_MS = 6000;
const WRONG_SWAP_LIMIT = 3;

class Scene1 extends Phaser.Scene {
    constructor() {
        super("bootGame");
        this.pendingSwaps = [];
    }

    preload() {
        this.load.image("background", "assets/images/background.png");
        this.load.spritesheet("gems", "assets/images/gems.png", {
            frameWidth: 256,
            frameHeight: 256
        });
    }

    create() {
        const displayMetrics = this.game.displayMetrics;
        configureCamera(this.cameras.main, displayMetrics);
        this.tileWidth = 80;
        this.tileHeight = 80;
        this.tileScale = this.tileWidth / 256;
        this.tileVisibilityThreshold = 1 / 3;
        this.columnLocks = new ColumnLockManager();
        this.pendingSwaps.length = 0;
        this.activeResolutions = 0;
        this.hintIdleMs = 0;
        this.wrongSwaps = 0;
        this.resizeInProgress = false;
        this.pendingGameSize = null;
        this.pendingBoardCheck = false;
        this.pendingBoardCheckTrigger = "initial";
        this.flushingPendingWork = false;

        this.background = this.add.tileSprite(
            0,
            0,
            displayMetrics.width,
            displayMetrics.height,
            "background"
        ).setOrigin(0, 0);

        this.specialTileRegistry = new SpecialTileRegistry();
        this.effectRegistry = new EffectRegistry();
        registerBombPlugin(this.specialTileRegistry, this.effectRegistry);
        registerRocketPlugin(this.specialTileRegistry, this.effectRegistry);

        const boardSize = this.getBoardSize(displayMetrics);
        this.board = new BoardModel({
            ...boardSize,
            reservedTopCells: 2,
            specialTileRegistry: this.specialTileRegistry,
            random: () => Phaser.Math.RND.frac()
        });
        this.matchAnalyzer = new MatchAnalyzer();
        this.resolutionEngine = new ResolutionEngine({
            board: this.board,
            matchAnalyzer: this.matchAnalyzer,
            specialTileRegistry: this.specialTileRegistry
        });
        this.boardView = new PhaserBoardView({
            scene: this,
            board: this.board,
            effectRegistry: this.effectRegistry,
            tileWidth: this.tileWidth,
            tileHeight: this.tileHeight,
            tileScale: this.tileScale
        });
        this.boardView.createCoinCounter();
        this.boardView.createInitialTiles();

        this.swipeMinDistance = 20;
        this.swipeMaxTime = 1000;
        this.swipeStartTime = 0;
        this.swipeStartX = 0;
        this.swipeStartY = 0;
        this.pointerGesture = null;

        this.input.on("pointerdown", this.handlePointerDown, this);
        this.input.on("pointerup", this.handlePointerUp, this);
        this.input.on("pointerupoutside", this.cancelPointerGesture, this);
        this.scale.on("resize", this.onResize, this);

        this.cameras.main.setPostPipeline("WavePipeline");
        this.cameras.main.setPostPipeline("ExplosionPipeline");
        this.cameras.main.setPostPipeline("RocketWavePipeline");

        this.time.delayedCall(500, () => {
            this.requestBoardCheck("initial");
        });
    }

    update(time, delta) {
        if (this.pointerGesture || this.activeResolutions || this.flushingPendingWork ||
            this.resizeInProgress || this.pendingGameSize || this.pendingBoardCheck) return;

        this.hintIdleMs += delta;
        if (this.hintIdleMs < HINT_DELAY_MS && this.wrongSwaps < WRONG_SWAP_LIMIT) return;

        this.hintIdleMs = 0;
        this.wrongSwaps = 0;
        const hint = this.resolutionEngine.findHint();
        if (hint) this.boardView.showHint(hint);
    }

    handleTileTap(tileId) {
        if (this.resizeInProgress) return;
        const tile = this.board.getById(tileId);
        if (!tile || this.columnLocks.isLocked(tile.position.x)) return;

        const selectedTileId = this.boardView.selectedTileId;
        if (tile.type === "coin" || selectedTileId === tile.id) {
            void this.runTap(tile.position);
            return;
        }

        const selectedTile = this.board.getById(selectedTileId);
        if (
            selectedTile &&
            !this.columnLocks.isLocked(selectedTile.position.x) &&
            this.board.areAdjacent(selectedTile.position, tile.position)
        ) {
            void this.runSwap(selectedTile.position, tile.position);
        } else if (tile.getActivationPlan({ trigger: ActivationTrigger.TAP }, this.board)) {
            void this.runTap(tile.position);
        } else {
            this.boardView.select(tile.id);
        }
    }

    async runSwap(positionA, positionB) {
        if (
            this.resizeInProgress ||
            this.columnLocks.isLocked(positionA.x) ||
            this.columnLocks.isLocked(positionB.x)
        ) {
            return;
        }

        const blockedColumns = this.columnLocks.snapshot();
        this.boardView.clearSelection();
        const result = this.resolutionEngine.dispatchSwap(
            positionA,
            positionB,
            { blockedColumns }
        );
        if (result.deferred) {
            // Keep one intent per pair, even if the player repeats the swipe.
            const usesEndpoint = cell => [positionA, positionB].some(pos =>
                pos.x === cell.x && pos.y === cell.y
            );
            this.pendingSwaps = this.pendingSwaps.filter(({ from, to }) =>
                !usesEndpoint(from) && !usesEndpoint(to));
            this.pendingSwaps.push(result.deferred);
            return;
        }
        if (result.accepted) this.wrongSwaps = 0;
        else if (result.events.some(event => event.type === "revert")) this.wrongSwaps++;
        await this.playResolutionEvents(result.events);
    }

    retryPendingSwaps() {
        if (this.resizeInProgress || this.pendingGameSize || !this.pendingSwaps.length) return;
        const pending = this.pendingSwaps;
        this.pendingSwaps = [];
        for (const swap of pending) {
            if (swap.required.some(tile => this.board.get(tile.position)?.id !== tile.id)) continue;
            if (swap.required.some(tile => this.columnLocks.isLocked(tile.position.x))) {
                this.pendingSwaps.push(swap);
                continue;
            }
            void this.runSwap(swap.from, swap.to);
        }
    }

    async runTap(position) {
        if (
            this.resizeInProgress ||
            this.columnLocks.isLocked(position.x)
        ) {
            return;
        }

        const result = this.resolutionEngine.dispatchTap(position, {
            blockedColumns: this.columnLocks.snapshot()
        });
        this.boardView.clearSelection();
        if (result.accepted) {
            this.wrongSwaps = 0;
            await this.playResolutionEvents(result.events);
        }
    }

    requestBoardCheck(trigger) {
        this.pendingBoardCheck = true;
        this.pendingBoardCheckTrigger = trigger;
        void this.flushPendingWork();
    }

    handlePointerDown(pointer) {
        this.hintIdleMs = 0;
        this.boardView.clearHint();
        if (this.resizeInProgress || this.pointerGesture) return;
        const position = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
        const cell = {
            x: Math.floor(position.x / this.tileWidth),
            y: Math.floor(position.y / this.tileHeight)
        };
        const tile = this.board.get(cell);
        if (!tile || this.columnLocks.isLocked(cell.x)) return;

        this.pointerGesture = { pointerId: pointer.id, tileId: tile.id, cell };
        this.swipeStartX = position.x;
        this.swipeStartY = position.y;
        this.swipeStartTime = pointer.time;
    }

    handlePointerUp(pointer) {
        const gesture = this.pointerGesture;
        if (!gesture || gesture.pointerId !== pointer.id) return;
        this.pointerGesture = null;
        if (this.resizeInProgress || pointer.wasCanceled) return;
        const swipeTime = pointer.time - this.swipeStartTime;
        if (swipeTime > this.swipeMaxTime) return;

        const position = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
        const dx = position.x - this.swipeStartX;
        const dy = position.y - this.swipeStartY;
        const start = gesture.cell;
        if (this.board.get(start)?.id !== gesture.tileId) return;
        if (this.columnLocks.isLocked(start.x)) return;

        if (Math.sqrt(dx * dx + dy * dy) < this.swipeMinDistance) {
            if (
                Math.floor(position.x / this.tileWidth) === start.x &&
                Math.floor(position.y / this.tileHeight) === start.y
            ) {
                this.handleTileTap(gesture.tileId);
            }
            return;
        }

        const direction = this.getSwipeDirection(dx, dy);

        const neighbor = this.getNeighborPosition(start, direction);
        if (!neighbor || !this.board.get(neighbor)) return;
        if (
            this.columnLocks.isLocked(start.x) ||
            this.columnLocks.isLocked(neighbor.x)
        ) {
            return;
        }

        this.boardView.clearSelection();
        void this.runSwap(start, neighbor);
    }

    cancelPointerGesture(pointer) {
        if (this.pointerGesture?.pointerId === pointer.id) {
            this.pointerGesture = null;
        }
    }

    getSwipeDirection(dx, dy) {
        if (Math.abs(dx) > Math.abs(dy)) {
            return dx > 0 ? "right" : "left";
        }
        return dy > 0 ? "down" : "up";
    }

    getNeighborPosition(position, direction) {
        const neighbor = { ...position };
        switch (direction) {
        case "left":
            neighbor.x--;
            break;
        case "right":
            neighbor.x++;
            break;
        case "up":
            neighbor.y--;
            break;
        case "down":
            neighbor.y++;
            break;
        default:
            return null;
        }
        return this.board.isValid(neighbor) ? neighbor : null;
    }

    onResize() {
        this.pendingSwaps = [];
        this.hintIdleMs = 0;
        this.wrongSwaps = 0;
        this.boardView.clearHint();
        this.pointerGesture = null;
        const gameSize = this.game.displayMetrics;
        configureCamera(this.cameras.main, gameSize);
        if (this.background) {
            this.background.setSize(gameSize.width, gameSize.height);
        }
        this.pendingGameSize = {
            width: gameSize.width,
            height: gameSize.height
        };
        void this.flushPendingWork();
    }

    async applyResize(gameSize) {
        const boardSize = this.getBoardSize(gameSize);
        const changes = this.board.resize(boardSize.rows, boardSize.cols);
        await this.boardView.playResize(changes);
        const events = this.resolutionEngine.resolveCurrentMatches({
            trigger: "resize",
            blockedColumns: new Set()
        });
        await this.playResolutionEvents(events, {
            requestBoardCheck: false
        });
    }

    getBoardSize(gameSize) {
        return {
            rows: Math.floor(
                gameSize.height / this.tileHeight +
                (1 - this.tileVisibilityThreshold)
            ),
            cols: Math.floor(
                gameSize.width / this.tileWidth +
                (1 - this.tileVisibilityThreshold)
            )
        };
    }

    async playResolutionEvents(events, { requestBoardCheck = true } = {}) {
        if (events.length === 0) {
            if (requestBoardCheck) this.requestBoardCheck("column-unlock");
            return;
        }

        const remaining = lastEventByColumn(events);
        const columns = new Set(remaining.keys());
        this.columnLocks.lock(columns);
        this.events.emit("columns-locked", columns);
        this.activeResolutions++;

        const selectedTile = this.board.getById(this.boardView.selectedTileId);
        if (
            this.boardView.selectedTileId &&
            (!selectedTile || columns.has(selectedTile.position.x))
        ) {
            this.boardView.clearSelection();
        }

        const releaseFinished = (completedCount, settledColumn) => {
            const finished = new Set();
            for (const [column, lastIndex] of remaining) {
                if (settledColumn !== undefined && column !== settledColumn) continue;
                if (lastIndex >= completedCount) continue;
                finished.add(column);
                remaining.delete(column);
            }
            if (!finished.size) return;
            this.columnLocks.unlock(finished);
            this.retryPendingSwaps();
            this.events.emit("columns-unlocked", finished);
            if ((remaining.size || settledColumn !== undefined) && !this.pendingBoardCheck) {
                // Combine simultaneous releases and scan against the latest lock set.
                this.pendingBoardCheck = true;
                this.pendingBoardCheckTrigger = "column-unlock";
                queueMicrotask(() => {
                    if (this.pendingBoardCheck) void this.flushPendingWork();
                });
            }
        };

        try {
            await this.boardView.playEvents(events, releaseFinished);
        } catch (error) {
            console.error(error);
        } finally {
            // A newer action may already own a column released during playback.
            releaseFinished(events.length);
            this.activeResolutions--;
            if (requestBoardCheck) {
                this.pendingBoardCheck = true;
                this.pendingBoardCheckTrigger = "column-unlock";
            }
        }
        void this.flushPendingWork();
    }

    async flushPendingWork() {
        if (this.flushingPendingWork) return;
        this.flushingPendingWork = true;

        try {
            while (true) {
                if (this.pendingGameSize) {
                    // The last active resolution will resume both the resize and board check.
                    if (this.activeResolutions > 0) return;

                    const gameSize = this.pendingGameSize;
                    this.pendingGameSize = null;
                    this.resizeInProgress = true;
                    this.boardView.clearSelection();
                    await this.applyResize(gameSize);
                    this.resizeInProgress = false;
                    this.pendingBoardCheck = true;
                    this.pendingBoardCheckTrigger = "resize";
                    continue;
                }

                if (this.pendingBoardCheck) {
                    const trigger = this.pendingBoardCheckTrigger;
                    this.pendingBoardCheck = false;
                    const events = this.resolutionEngine.resolveCurrentMatches({
                        trigger,
                        blockedColumns: this.columnLocks.snapshot()
                    });

                    if (events.length > 0) {
                        // Playback locks its columns synchronously. Let other unlocks
                        // start independent matches while this animation is running.
                        void this.playResolutionEvents(events);
                    }
                }

                break;
            }
        } catch (error) {
            this.resizeInProgress = false;
            console.error(error);
        } finally {
            this.flushingPendingWork = false;
        }
    }
}

export default Scene1;
