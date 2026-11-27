/**
 * The model file declares its time axis as exactly 256 frames, but nothing inside the network
 * depends on it, so shorter chunks run fine and need proportionally less memory.
 *
 * In the protobuf, the input and output shapes end with the dimensions 4, 3072 and 256, the last
 * being `dim_value: 256` (bytes 08 80 02). Writing the new size as a two-byte varint keeps the same
 * length, so no enclosing message lengths change and the bytes can be patched in place. The shape
 * stays fixed rather than symbolic: with a known size, ONNX Runtime plans its GPU memory up front,
 * and a symbolic one made the WebGPU backend use about twice as much.
 */
const SHAPE_TAIL = [0x0a, 0x02, 0x08, 0x04, 0x0a, 0x03, 0x08, 0x80, 0x18, 0x0a, 0x03, 0x08, 0x80, 0x02];

/** Sets the time axis to `frames` (1–16383); returns how many shapes were patched (2: input and output). */
export function setTimeFrames(model: Uint8Array, frames: number): number {
  let patched = 0;
  // The graph's inputs and outputs are written after its weights, so search from the end.
  outer: for (let i = model.length - SHAPE_TAIL.length; i >= 0; i--) {
    for (let k = 0; k < SHAPE_TAIL.length; k++) if (model[i + k] !== SHAPE_TAIL[k]) continue outer;
    model.set([0x80 | (frames & 0x7f), frames >> 7], i + SHAPE_TAIL.length - 2);
    if (++patched === 2) break;
  }
  return patched;
}
