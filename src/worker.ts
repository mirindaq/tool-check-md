import { compare } from './core/compare';
import type { CompareRequest } from './core/types';

self.onmessage = (event: MessageEvent<CompareRequest>) => self.postMessage(compare(event.data));
