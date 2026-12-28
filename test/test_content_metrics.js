/*
 * Content METRIC tests - every number that ships must come from the chain.
 *
 * The rule: no metric may be a literal in the generator. The 2026-11-17
 * defect was invented burn numbers (\"33463 CLAW burned today\" - which
 * Math.random produced); the 2026-12-28 defect was the same class again:
 * the anti-whale tweet printed a hardcoded 2% instead of reading
 * maxWalletAmount() off the contract. The published file was CORRECT that
 * day - the live cap really was 2% - so no reader could tell. It would
 * have kept printing 2% after the owner called setMaxWalletAmount().
 *
 * So these tests drive buildTweets() with a MOCKED chain state and assert
 * the published number TRACKS the mocked value. If the number comes from a
 * literal, changing the mock changes nothing and the test fails.
 *
 * Offline and deterministic: no network, no clock, no filesystem.
 */

'use strict';

const assert = require('assert');
const path = require('path');

const { buildTweets } = require(path.join(__dirname, '..', 'scripts', 'daily-content-generator.js'));

/** A chain state with the live values, overridable per test. */
function state(over) {
  return Object.assign({
    ok: true,
    symbol: 'CLAW',
    decimals: 18,
    totalSupply: 1000000000000000000000000000n,
    burnBps: 200,
    rewardBps: 100,
    totalTaxBps: 300,
    burned: 0n,
    burnedPct: 0,
    rewardPool: '0x000000000000000000000000000000000000dead',
    maxWalletAmount: 20000000000000000000000000n,
    maxWalletEnabled: true,
    maxWalletPct: 2,
    chainId: 84532,
  }, over || {});
}

function antiWhaleTweet(s) {
  return (buildTweets(s, 'a fact').find((t) => t.includes('max wallet')) || '');
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('anti-whale tweet publishes the chain percentage, not a literal', () => {
  const t = antiWhaleTweet(state({ maxWalletPct: 2 }));
  assert.ok(t.includes('max wallet 2%'), 'expected 2%, got: ' + t);
  assert.ok(!t.includes('max wallet 1%'), 'literal leaked: ' + t);
});

test('anti-whale tweet FOLLOWS a changed chain cap (the 2026-12-28 defect)', () => {
  // If the generator hardcoded 2%, this assertion fails and the tweet is
  // proven to be reading the chain instead.
  const t = antiWhaleTweet(state({ maxWalletPct: 7.5 }));
  assert.ok(t.includes('max wallet 7.5%'), 'expected 7.5% from mocked chain, got: ' + t);
  assert.ok(!t.includes('2%'), 'hardcoded 2% leaked: ' + t);
});

test('anti-whale tweet tracks a sub-1% cap', () => {
  const t = antiWhaleTweet(state({ maxWalletPct: 0.25 }));
  assert.ok(t.includes('max wallet 0.25%'), 'expected 0.25%, got: ' + t);
});

test('anti-whale tweet is OMITTED when the chain gives no cap (never invented)', () => {
  const t = antiWhaleTweet(state({ maxWalletPct: null }));
  assert.strictEqual(t, '', 'tweet must be omitted, not defaulted: ' + t);
});

test('anti-whale tweet is OMITTED when the cap is disabled on chain', () => {
  const t = antiWhaleTweet(state({ maxWalletEnabled: false }));
  assert.strictEqual(t, '', 'tweet must be omitted when disabled: ' + t);
});

test('supply tweet follows the chain supply', () => {
  const t = buildTweets(state({ totalSupply: 1000000000000000000000000000n }), 'f')
    .find((x) => x.includes('Supply intact'));
  assert.ok(t.includes('1,000,000,000'), 'expected supply 1,000,000,000, got: ' + t);
});

test('burn tweet follows the chain burn amount', () => {
  const t = buildTweets(state({ burned: 5000000000000000000n, burnedPct: 0.0000005 }), 'f')
    .find((x) => x.includes('burned'));
  assert.ok(t, 'expected a burned tweet when burned > 0');
  assert.ok(!t.includes('0 CLAW burned'), 'burned must not be reported as zero: ' + t);
});

test('taxes in the on-chain tweet come from the chain', () => {
  const t = buildTweets(state({ burnBps: 250, totalTaxBps: 350 }), 'f')
    .find((x) => x.includes('on-chain state'));
  assert.ok(t.includes('Burn tax: 2.5%'), 'expected 2.5%, got: ' + t);
  assert.ok(t.includes('Total tax: 3.5%'), 'expected 3.5%, got: ' + t);
});

test('no tweet contains an unfetched metric when the chain read failed', () => {
  const t = buildTweets(state({ ok: false }), 'f');
  const joined = t.join('\n');
  assert.ok(!joined.includes('max wallet'), 'must not claim a cap on a failed read');
  assert.ok(!joined.includes('burned'), 'must not claim a burn on a failed read');
});

let failed = 0;
for (const { name, fn } of tests) {
  try { fn(); console.log('  ok   ' + name); }
  catch (err) { failed++; console.log('  FAIL ' + name + '\n       ' + err.message); }
}
console.log((tests.length - failed) + '/' + tests.length + ' content metric tests passed');
process.exit(failed ? 1 : 0);
