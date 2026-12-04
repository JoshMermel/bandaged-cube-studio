// Module Web Worker executing cubeshape shortest-path and Solving Guide synthesis
// for 3x3x3, 4x4x4, and 5x5x5 bandaged cubes (with progressive fast -> deep
// streaming for 4x4x4 and 5x5x5 guides).

import { buildGuideData } from './guide.js';
import { findShortestPath } from './solver.js';
import { buildGuideData4 } from './4x4/guide4.js';
import { findShortestPath4 } from './4x4/solver4.js';
import { buildGuideData5 } from './5x5/guide5.js';
import { findShortestPath5 } from './5x5/solver5.js';
import { findTargetAlgorithms } from './alg-finder.js';

self.onmessage = (event) => {
  const { id, type, payload } = event.data;
  const puzzle = payload?.puzzle || '3x3';
  const is4x4 = puzzle === '4x4';
  const is5x5 = puzzle === '5x5';

  try {
    if (type === 'cubeshape') {
      const cube1 = BigInt(payload.cube1);
      const cube2 = BigInt(payload.cube2);
      const onProgress = (progress) => {
        self.postMessage({ id, type: 'progress', progress });
      };
      const result = is5x5
        ? findShortestPath5(cube1, cube2, {
            maxNodes: payload.maxNodes,
            onProgress,
          })
        : is4x4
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
      if ((is4x4 || is5x5) && payload.progressive) {
        const buildFn = is5x5 ? buildGuideData5 : buildGuideData4;
        const fast = buildFn(cube, { depth: 'fast', onProgress });
        if (fast.status === 'locked' || fast.status === 'trivial') {
          self.postMessage({ id, type: 'result', result: fast });
          return;
        }
        if (fast.status === 'ready') {
          self.postMessage({ id, type: 'partial', result: fast });
        }
        const deep = buildFn(cube, { depth: 'deep', onProgress });
        self.postMessage({ id, type: 'result', result: deep });
        return;
      }

      const result = is5x5
        ? buildGuideData5(cube, {
            depth: payload.depth || 'deep',
            onProgress,
          })
        : is4x4
          ? buildGuideData4(cube, {
              depth: payload.depth || 'deep',
              onProgress,
            })
          : buildGuideData(cube, {
              depth: payload.depth || 'deep',
              onProgress,
            });
      self.postMessage({ id, type: 'result', result });
    } else if (type === 'find_alg') {
      const cube = BigInt(payload.cube);
      const onProgress = (progress) => {
        self.postMessage({ id, type: 'progress', progress });
      };
      const result = findTargetAlgorithms(
        puzzle,
        cube,
        payload.guideData,
        payload.targetSpec,
        {
          onProgress,
          maxResults: payload.maxResults || 6,
          deep: Boolean(payload.deep),
        },
      );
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
