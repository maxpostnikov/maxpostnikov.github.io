// On mobile GPUs mediump UVs can skip rows or columns in a dense render
// buffer. Keep the interpolator and sampling math at the same precision.
const precision = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
    #else
        precision mediump float;
    #endif
`;

export const screenVertexShader = `
    ${precision}
    attribute vec2 inPosition;
    attribute vec2 inTexCoord;
    varying vec2 outTexCoord;

    void main() {
        outTexCoord = inTexCoord;
        gl_Position = vec4(inPosition, 0.0, 1.0);
    }
`;

export const screenFragmentHeader = `
    ${precision}
    uniform sampler2D uMainSampler;
    uniform vec2 uResolution;
    varying vec2 outTexCoord;
`;
