import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mean, median, relativeScores, rfmBand, scoreDistribution } from '../src/reports/customer-analytics.js';

describe('customer LTV/RFM calculations', () => {
  it('uses relative quintiles, reverses recency, and keeps ties together', () => {
    assert.deepEqual(relativeScores([10, 20, 30, 40, 50]), [1, 2, 3, 4, 5]);
    assert.deepEqual(relativeScores([10, 0, 20, 0, 30], false), [3, 4, 2, 4, 1]);
    assert.deepEqual(relativeScores([4, 4, 4]), [3, 3, 3]);
    assert.deepEqual(relativeScores([]), []);
  });

  it('has transparent combined bands and safe empty aggregates', () => {
    assert.equal(rfmBand(15).key, 'high');
    assert.equal(rfmBand(12).key, 'good');
    assert.equal(rfmBand(7).key, 'middle');
    assert.equal(rfmBand(3).key, 'low');
    assert.deepEqual(scoreDistribution([1, 1, 5]), [2, 0, 0, 0, 1]);
    assert.equal(mean([]), 0);
    assert.equal(median([]), 0);
    assert.equal(median([1, 2, 8, 9]), 5);
  });
});
