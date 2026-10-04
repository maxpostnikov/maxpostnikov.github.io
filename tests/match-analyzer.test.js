import assert from "node:assert/strict";
import test from "node:test";
import MatchAnalyzer from "../docs/assets/js/model/MatchAnalyzer.js";
import { createBoardFromRows } from "./helpers.js";

test("returns oriented runs and combines intersections into one cluster", () => {
    const board = createBoardFromRows([
        [0, 1, 2, 3, 4],
        [1, 2, 0, 4, 5],
        [2, 0, 0, 0, 1],
        [3, 4, 0, 1, 2],
        [4, 5, 1, 2, 3]
    ]);

    const analysis = new MatchAnalyzer().analyze(board);

    assert.equal(analysis.runs.length, 2);
    assert.deepEqual(
        analysis.runs.map(run => run.orientation),
        ["horizontal", "vertical"]
    );
    assert.equal(analysis.clusters.length, 1);
    assert.equal(analysis.clusters[0].tiles.length, 5);
});

test("bombs break color runs even at the start of a line or next to other bombs", () => {
    for (const row of [[2, 2, "B"], ["B", 2, 2], [2, "B", 2], ["B", "B", "B"]]) {
        const board = createBoardFromRows([row]);
        const analysis = new MatchAnalyzer().analyze(board);
        assert.equal(analysis.runs.length, 0);
    }
});

test("empty cells break a possible run", () => {
    const board = createBoardFromRows([[2, null, 2, 2]]);
    const analysis = new MatchAnalyzer().analyze(board);

    assert.equal(analysis.runs.length, 0);
    assert.equal(analysis.clusters.length, 0);
});
