export const WAVE_DEPTH = 3;
// Three side rows share the shove, retaining at least 82% of cell spacing.
export const WAVE_PUSH = 0.54;
const smooth = value => {
    const t = Math.max(0, Math.min(1, value));
    return t * t * (3 - 2 * t);
};

/** Continuous zipper opening with an exponential wake; never oscillates. */
export function waveStrength(distance, depth, head, length) {
    if (distance < 0 || depth > WAVE_DEPTH + 0.5 || head <= 0 || head >= length) return 0;
    const behind = head - distance + 0.8;
    const strength = smooth(head / 0.9) * (1 + 0.2 * (1 - smooth(distance))) * smooth(behind / 0.9) *
        Math.exp(-Math.max(0, behind - 0.9) / 5) *
        Math.exp(-Math.max(0, distance - 1) / 8) *
        smooth((length - head) / 2);
    return Math.min(1, strength) * Math.max(0, Math.min(1, (WAVE_DEPTH + 1 - depth) / WAVE_DEPTH));
}

// The shader samples the same continuous field between sprite centers.
export const waveProfileGLSL = `
    float waveStrength(float distance, float depth, float head, float length) {
        if (distance < 0.0 || head <= 0.0 || head >= length) return 0.0;
        float behind = head - distance + 0.8;
        float strength = smoothstep(0.0, 0.9, head) *
            (1.0 + 0.2 * (1.0 - smoothstep(0.0, 1.0, distance))) * smoothstep(0.0, 0.9, behind) *
            exp(-max(0.0, behind - 0.9) / 5.0) *
            exp(-max(0.0, distance - 1.0) / 8.0) *
            smoothstep(0.0, 2.0, length - head);
        return min(1.0, strength) * clamp((${WAVE_DEPTH}.0 + 1.0 - depth) / ${WAVE_DEPTH}.0, 0.0, 1.0);
    }
`;
