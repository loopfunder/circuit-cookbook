// Twenty-four logarithmic intervals per decade, with integer angular frequencies.
import { compareGain, solveNetwork } from './network.mjs';

export const cornerGrid = Object.freeze([...new Set(Array.from({length:217}, (_, i) => Math.round(10 ** (i / 24))))]);

// Endpoints and midpoint choices depend only on the measured circuit and direction.
// A response with several crossings still has one reproducible reference interval.
export function cornerBand(data, direction, math) {
  const above = omega => compareGain(solveNetwork(data, omega, math).voltage, 707107) >= 0;
  const lowPass = direction === 'low-pass';
  let left = 0, right = cornerGrid.length - 1;
  if (above(cornerGrid[left]) !== lowPass || above(cornerGrid[right]) === lowPass) return null;
  while (right - left > 1) {
    const middle = Math.floor((left + right) / 2);
    if (above(cornerGrid[middle]) === lowPass) left = middle;
    else right = middle;
  }
  return cornerGrid[left];
}
