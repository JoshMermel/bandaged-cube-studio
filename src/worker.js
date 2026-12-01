// Module Web Worker executing cubeshape shortest-path and Solving Guide synthesis
// for both 3x3x3 and 4x4x4 bandaged cubes (with progressive fast -> deep streaming
// for 4x4x4 guides).

import { buildGuideData } from './guide.js';
import { findShortestPath } from './solver.js';
import { buildGuideData4 } from './4x4/guide4.js';
import { findShortestPath4 } from './4x4/solver4.js';

self.onmessage = (event) => {
  const { id, type, payload } = event.data;
  const is4x4 = payload?.puzzle === '4x4';

  try {
    if (type === 'cubeshape') {
      const cube1 = BigInt(payload.cube1);
      const cube2 = BigInt(payload.cube2);
      const onProgress = (progress) => {
        self.postMessage({ id, type: 'progress', progress });
      };
      const result = is4x4
        ? findShortestPath4(cube1, cube2, {
            ignoreOrientation: payload.ignoreOrientation !== false,
            maxNodes: payload.maxNodes,
            onProgress,
          })
        : findShortestPath(cube1, cube2, {
            maxNodes: payload.maxNodes,
            onProgress,
          });
      self.postMessage({ id, type: 'result', result });
    } else if (type === 'guide') {
      const cube = BigInt(payload.cube);
      const onProgress = (progress) => {
        self.postMessage({ id, type: 'progress', progress });
      };
      if (is4x4 && payload.progressive) {
        const fast = buildGuideData4(cube, { depth: 'fast', onProgress });
        if (fast.status !== 'ready') {
          self.postMessage({ id, type: 'result', result: fast });
          return;
        }
        self.postMessage({ id, type: 'partial', result: fast });
        const deep = buildGuideData4(cube, { depth: 'deep', onProgress });
        self.postMessage({ id, type: 'result', result: deep });
        return;
      }

      const result = is4x4
        ? buildGuideData4(cube, {
            depth: payload.depth || 'deep',
            onProgress,
          })
        : buildGuideData(cube, {
            depth: payload.depth || 'deep',
            onProgress,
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
