import { PITCH_SHIFT_PROCESSOR, PitchShifter, semitoneRatio, shifterSize } from './pitchShift';

declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class PitchShiftProcessor extends AudioWorkletProcessor {
  static parameterDescriptors = [{ name: 'semitones', defaultValue: 0, minValue: -12, maxValue: 12, automationRate: 'k-rate' }];
  private shifters: PitchShifter[] = [];
  private shifting = false;

  process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>) {
    const input = inputs[0];
    const output = outputs[0];
    const semitones = Math.round(parameters.semitones[0]);
    if (semitones === 0) {
      if (this.shifting) this.shifters.forEach((s) => s.reset());
      this.shifting = false;
      output.forEach((ch, c) => (input[c] ? ch.set(input[c]) : ch.fill(0)));
      return true;
    }
    this.shifting = true;
    const ratio = semitoneRatio(semitones);
    output.forEach((ch, c) => {
      const shifter = (this.shifters[c] ??= new PitchShifter(shifterSize(sampleRate), 8));
      if (input[c]) shifter.process(input[c], ch, ratio);
      else ch.fill(0);
    });
    return true;
  }
}

registerProcessor(PITCH_SHIFT_PROCESSOR, PitchShiftProcessor);
