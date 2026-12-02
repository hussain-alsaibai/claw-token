/*
 * Content selection - the part of the generator that decides WHICH facts a
 * day shows.
 *
 * It lives in its own module because the rule it implements is the one that
 * keeps breaking: the day's four fact mentions must be four DIFFERENT facts.
 *
 * 2026-12-01: `content.facts` was drawn by shuffling FACTS and slicing three,
 * which made the three LISTED facts distinct. The "CLAW Fact" tweet was a
 * FOURTH, independent draw from the same pool - outside the array the fix
 * touched - so it could repeat one of the three. It did on 6 of the 18
 * generated days. The 12-01 fix asserted "the day's facts are distinct" and
 * proved it by counting the FACTS array alone: a count over a population that
 * excluded the member most likely to collide.
 *
 * 2026-12-02: the tweet is now drawn from the REMAINING pool. This module
 * makes that claim testable over the whole set that SHIPS - four mentions -
 * and the test reads the published file, not an intermediate array.
 *
 * Zero dependencies. Pure functions, so the selection can be tested without
 * a network, a clock, or a filesystem.
 */

'use strict';

/** Shuffle a COPY of arr. The original is never touched. */
function shuffle(arr, rand) {
  const out = arr.slice();
  const r = rand || Math.random;
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Pick one element. */
function pick(arr, rand) {
  const r = rand || Math.random;
  return arr[Math.floor(r() * arr.length)];
}

/**
 * Choose the day's facts: three listed plus one tweet fact.
 *
 * Returns { facts, tweetFact } where the FOUR mentions are distinct
 * whenever the pool has at least 4 entries.
 *
 * `factCount` is the number of LISTED facts. The tweet fact is drawn from
 * what is LEFT, so it cannot collide with any of them.
 */
function selectFacts(pool, factCount, rand) {
  const count = Math.min(factCount || 3, pool.length);
  const shuffled = shuffle(pool, rand);
  const facts = shuffled.slice(0, count);
  // The remaining pool is what the tweet draws from. When the pool is
  // exhausted (fewer than count+1 entries), fall back to the listed facts -
  // a repetition is then unavoidable, and pretending otherwise would be a
  // claim about a set that does not exist.
  const remaining = shuffled.slice(count);
  const tweetFact = remaining.length ? pick(remaining, rand) : pick(facts, rand);
  return { facts, tweetFact };
}

/**
 * The whole set that SHIPS: the listed facts plus the tweet fact.
 *
 * The check must be over THIS, not over `facts` alone - that is the exact
 * mistake the 12-01 fix made.
 */
function shippedMentions(facts, tweetFact) {
  return (facts || []).concat(tweetFact ? [tweetFact] : []);
}

/** Are all the shipped mentions distinct? */
function allDistinct(mentions) {
  const seen = new Set();
  for (const m of mentions) {
    if (seen.has(m)) return false;
    seen.add(m);
  }
  return true;
}

/** The duplicates in a set of mentions, if any. */
function duplicates(mentions) {
  const counts = new Map();
  for (const m of mentions) counts.set(m, (counts.get(m) || 0) + 1);
  const out = [];
  for (const [m, n] of counts) if (n > 1) out.push(m);
  return out;
}

module.exports = {
  shuffle,
  pick,
  selectFacts,
  shippedMentions,
  allDistinct,
  duplicates,
};
