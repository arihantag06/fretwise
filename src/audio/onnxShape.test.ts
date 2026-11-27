import { describe, expect, it } from 'vitest';
import { setTimeFrames } from './onnxShape';

/** The end of the model file: weights, then the input and output shapes [batch, 4, 3072, 256]. */
const shape = [0x0a, 0x02, 0x08, 0x04, 0x0a, 0x03, 0x08, 0x80, 0x18, 0x0a, 0x03, 0x08, 0x80, 0x02];
/** The same shape with 64 frames, as a two-byte varint (0xC0 0x00). */
const shape64 = [...shape.slice(0, -2), 0xc0, 0x00];

describe('setTimeFrames', () => {
  it('changes the time axis of the input and output in place', () => {
    const model = new Uint8Array([1, 2, 3, ...shape, 9, 9, ...shape, 7]);
    expect(setTimeFrames(model, 64)).toBe(2);
    expect([...model]).toEqual([1, 2, 3, ...shape64, 9, 9, ...shape64, 7]);
  });

  it('only patches the last two matches, leaving anything earlier alone', () => {
    const model = new Uint8Array([...shape, 0, ...shape, 0, ...shape]);
    expect(setTimeFrames(model, 64)).toBe(2);
    expect([...model.subarray(0, shape.length)]).toEqual(shape);
  });

  it('encodes 256 exactly as the file does', () => {
    const model = new Uint8Array(shape);
    setTimeFrames(model, 256);
    expect([...model]).toEqual(shape);
  });

  it('reports a model without the expected shape', () => {
    expect(setTimeFrames(new Uint8Array([1, 2, 3]), 64)).toBe(0);
  });
});
