import { comparePairs } from './core/compare';
import type { Pair } from './core/pair';
import { readDocument } from './core/preview';
import type { WorkerRequest, WorkerResponse } from './core/types';

/** Giữ lại lần so gần nhất để mở được cả file không đổi. */
let latest: { id: number; pairs: Pair[] } = { id: 0, pairs: [] };
const reply = (message: WorkerResponse) => self.postMessage(message);

self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
  if ('compare' in data) {
    latest = { id: data.compare.id, pairs: [] };
    const { response, pairs } = comparePairs(data.compare);
    latest.pairs = pairs;
    reply({ compared: response });
  } else if (data.id === latest.id) reply({ id: data.id, preview: readDocument(latest.pairs, data.side, data.path) });
};
