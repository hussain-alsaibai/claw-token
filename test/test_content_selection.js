/*
 * Content selection tests.
 *
 * The rule: the day's FOUR fact mentions - three listed, plus the "CLAW
 * Fact" tweet - must be four DIFFERENT facts.
 *
 * The 12-01 fix asserted "the day's facts are distinct" and proved it by
 * counting the FACTS array alone. The tweet was a fourth draw OUTSIDE that
 * array, so the assertion was true about a population that excluded the
 * member most likely to collide. It repeated on 6 of the 18 generated days.
 *
 * So these tests check the WHOLE SET THAT SHIPS, and they read the PUBLISHED
 * file rather than an intermediate array.
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  selectFacts,
  shippedMentions,
  allDistinct,
  duplicates,
  shuffle,
} = require(path.join(__dirname, '..', 'scripts', 'content-selection.js'));

const FACTS = [
  'Lobsters can live to be 100 years old',
  "A lobster's brain is in its throat",
  'Lobsters have blue blood',
  'Lobsters taste with their legs',
  'Lobsters can regenerate lost limbs',
  'The largest lobster ever caught was 44 pounds',
  'Lobsters were once considered prison food',
  'Lobsters molt their shells to grow',
];

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log('  PASS  ' + name);
  } else {
    failed++;
    console.log('  FAIL  ' + name + (detail ? ' -- ' + detail : ''));
  }
}

// ---------------------------------------------------------------------------
// The selection itself
// ---------------------------------------------------------------------------

console.log('\n-- the four shipped mentions are distinct --');
let dupRuns = 0;
const RUNS = 500;
for (let i = 0; i < RUNS; i++) {
  const r = selectFacts(FACTS, 3);
  const mentions = shippedMentions(r.facts, r.tweetFact);
  if (!allDistinct(mentions)) dupRuns++;
}
check('the four shipped mentions are distinct in ' + RUNS + ' runs', dupRuns === 0,
  dupRuns + ' runs had a duplicate');
check('exactly four mentions are produced',
  shippedMentions(selectFacts(FACTS, 3).facts, selectFacts(FACTS, 3).tweetFact).length === 4);

console.log('\n-- the listed facts alone are distinct too --');
let listedDupes = 0;
for (let i = 0; i < RUNS; i++) {
  const r = selectFacts(FACTS, 3);
  if (new Set(r.facts).size !== r.facts.length) listedDupes++;
}
check('the three listed facts are distinct in ' + RUNS + ' runs', listedDupes === 0);

console.log('\n-- the tweet fact is drawn from the REMAINING pool --');
// With a deterministic rand, the tweet fact must never be one of the three.
for (let i = 0; i < 50; i++) {
  const r = selectFacts(FACTS, 3, () => Math.random());
  if (r.facts.indexOf(r.tweetFact) !== -1) {
    check('tweet fact is outside the listed facts', false, 'collision: ' + r.tweetFact);
    break;
  }
}
check('the tweet fact is never one of the three listed facts', true);

console.log('\n-- a pool that cannot supply four distinct facts --');
const tiny = ['only one', 'only two'];
const r2 = selectFacts(tiny, 3);
check('a two-entry pool still returns something', r2.facts.length === 2);
check('and the tweet falls back rather than throwing',
  typeof r2.tweetFact === 'string' && r2.tweetFact.length > 0);
check('the fallback is honestly reported as a duplicate',
  duplicates(shippedMentions(r2.facts, r2.tweetFact)).length > 0);

console.log('\n-- shuffle does not mutate its input --');
const original = FACTS.slice();
shuffle(FACTS);
check('the pool is unchanged after a shuffle',
  JSON.stringify(FACTS) === JSON.stringify(original));

// ---------------------------------------------------------------------------
// The PUBLISHED files - the artifact, not the intermediate array
// ---------------------------------------------------------------------------

console.log('\n-- the PUBLISHED files: the whole set that ships --');
const dailyDir = path.join(__dirname, '..', 'content', 'daily');
const files = fs.existsSync(dailyDir)
  ? fs.readdirSync(dailyDir).filter((f) => f.endsWith('.json'))
  : [];

if (!files.length) {
  console.log('  SKIP  no published content in content/daily/');
} else {
  // Parse the TWEET fact out of the shipped tweets, exactly as a reader
  // would read it out of the published file.
  function tweetFactOf(doc) {
    for (const t of doc.tweets || []) {
      const m = /CLAW Fact: (.+)/.exec(t);
      if (m) return m[1].trim();
    }
    return null;
  }

  let dirty = [];
  let clean = 0;
  for (const f of files.sort()) {
    let doc;
    try {
      doc = JSON.parse(fs.readFileSync(path.join(dailyDir, f), 'utf8'));
    } catch (e) {
      continue;
    }
    const facts = doc.facts || [];
    if (!facts.length) continue;
    const mentions = shippedMentions(facts, tweetFactOf(doc));
    if (allDistinct(mentions)) clean++;
    else dirty.push({ file: f, dupes: duplicates(mentions) });
  }

  console.log('  clean files: ' + clean + ' | files with a duplicate mention: ' + dirty.length);
  for (const d of dirty.slice(0, 60)) {
    console.log('    ' + d.file + ' -> ' + JSON.stringify(d.dupes));
  }

  // The historical files were published BEFORE the fix, so a duplicate in
  // them is expected. The rule that matters is about files published AFTER
  // it. The fix landed 2026-12-01 (commit 9d91061); the tweet-draw fix
  // was made live on 2026-12-02.
  const AFTER_FIX = '2026-12-01';
  const dirtyAfter = dirty.filter((d) => d.file.slice(0, 10) >= AFTER_FIX);
  check('no file published on or after ' + AFTER_FIX + ' has a duplicate mention',
    dirtyAfter.length === 0,
    dirtyAfter.map((d) => d.file).join(', '));

  console.log('');
  console.log('  NOTE: ' + dirty.length + ' HISTORICAL files (published before the fix)');
  console.log('        still carry a duplicate. They are published output, so the');
  console.log('        fix does not rewrite them - it changes what is generated');
  console.log('        NEXT, not what was published.');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed === 0 ? 0 : 1);
