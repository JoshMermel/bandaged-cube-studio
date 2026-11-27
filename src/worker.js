// Module Web Worker executing cubeshape shortest-path and Solving Guide synthesis.

import { buildGuideData } from './guide.js';
import { findShortestPath } from './solver.js';

self.onmessage = (event) => {
  const { id, type, payload } = event.data;

  try {
    if (type === 'cubeshape') {
      const cube1 = BigInt(payload.cube1);
      const cube2 = BigInt(payload.cube2);
      const result = findShortestPath(cube1, cube2, {
        maxNodes: payload.maxNodes,
        onProgress: (progress) => {
          self.postMessage({ id, type: 'progress', progress });
        },
      });
      self.postMessage({ id, type: 'result', result });
    } else if (type === 'guide') {
      const cube = BigInt(payload.cube);
      const result = buildGuideData(cube, {
        depth: payload.depth || 'deep',
        onProgress: (progress) => {
          self.postMessage({ id, type: 'progress', progress });
        },
      });
      self.postMessage({ id, type: 'result', result });
    } else {
      self.postMessage({ id, type: 'error', error: `Unknown request type: ${type}` });
    }
  } catch (err) {
    self.postMessage({
      id,
      type: 'error',
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
