import data from '../data/critical-reference-v2.json';
import type { Review } from './critical';
import { EXPERIMENTAL_VARIABLES, featuresFromInputs, positionInputs, prediction, type PositionInputs } from './criticalFeatures';
import { compatibleModel, supportedRating } from './criticalPeers';

const compatible = compatibleModel(data, EXPERIMENTAL_VARIABLES);

export function experimentalProbability(inputs: PositionInputs) {
  if (!compatible || !supportedRating(inputs[0], data.bands)) return null;
  const x = featuresFromInputs(inputs);
  return x.every(Number.isFinite) ? prediction(data.beta, x) : null;
}

// The caller already gates the comparison on the full standard-budget review.
export function experimentalMatch(r: Review) {
  const inputs = r.critical && positionInputs(r);
  return inputs ? experimentalProbability(inputs) : null;
}
