import CoinTile from "../model/CoinTile.js";

// Only the front and rim are visible within the idle turn's range.
export default function createCoinMesh(scene, x, y) {
    const coin = scene.add.mesh(x, y, "gems", CoinTile.frame);
    const frame = coin.frame;
    coin.setSize(frame.width, frame.height);
    coin.setOrtho(frame.width, frame.height);

    const vertices = [];
    const uvs = [];
    const indices = [];
    const alphas = [];
    function vertex(x, y, z, u, v, alpha = 1) {
        alphas.push(alpha);
        vertices.push(x, y, z);
        uvs.push((frame.cutX + u) / frame.source.width, (frame.cutY + v) / frame.source.height);
    }

    // The painted face is slightly left of center. Sample the gold side
    // separately so it appears on the correct side as the coin turns.
    const segments = 64;
    // Fade across 1.5 board pixels (one counter pixel) centered on the silhouette.
    const inner = 104 - 2.4;
    const outer = 104 + 2.4;
    vertex(0, 0, 16, 122, 127);
    for (let i = 0; i <= segments; i++) {
        const angle = 2 * Math.PI * i / segments;
        const u = Math.cos(angle);
        const v = Math.sin(angle);
        const face = alphas.length;
        const faceU = 122 + 90 * u;
        const faceV = 127 + 99 * v;
        const sideV = 128 + 38 * v;
        vertex(inner * u, -inner * v, 16, faceU, faceV);
        vertex(outer * u, -outer * v, 16, faceU, faceV, 0);
        vertex(inner * u, -inner * v, 16, 216, sideV);
        vertex(inner * u, -inner * v, -16, 221, sideV);
        vertex(outer * u, -outer * v, -16, 221, sideV, 0);
        if (i === segments) break;

        const next = alphas.length;
        indices.push(0, face, next);
        // Both lips need a soft edge since the exposed side changes with yaw.
        for (const offset of [0, 2, 3]) {
            const a = face + offset;
            const b = next + offset;
            indices.push(a, a + 1, b, a + 1, b + 1, b);
        }
    }
    coin.addVertices(vertices, uvs, indices, true, undefined, 0xffffff, alphas);
    return coin;
}
