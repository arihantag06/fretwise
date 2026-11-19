import { analyzeSamples, type WorkerRequest, type WorkerResponse } from './songAnalysis';

const post = (message: WorkerResponse) => self.postMessage(message);

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { samples, sampleRate, vocabulary } = e.data;
  const result = analyzeSamples(samples, sampleRate, vocabulary, (value) => post({ type: 'progress', value }));
  post({ type: 'done', result });
};
