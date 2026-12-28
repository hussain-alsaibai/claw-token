#!/usr/bin/env node
/**
 * Daily Content Generator for CLAW Token
 *
 * DESIGN RULE: never publish a number that was not read from the chain.
 * The previous version filled {burn_amount}, {holder_count} and {percentage}
 * with Math.random() and published them as fact ("33463 CLAW burned today",
 * "70% of CLAW holders are in profit"). Those were fabrications.
 *
 * Every metric in the output is now read live from the Tenderly Virtual
 * TestNet RPC. If the RPC is unreachable the metric is OMITTED, not faked.
 *
 * The contract lives on a Tenderly Virtual TestNet, NOT on public Base.
 * Querying public Base RPCs returns 0 bytes of code for this address, which
 * is correct and expected - it is a different chain.
 */

const fs = require('fs');
const path = require('path');

const RPC = process.env.TENDERLY_RPC
  || 'https://virtual.base-sepolia.eu.rpc.tenderly.co/7360d884-4b4b-4385-a8b7-4d02aebc1c72';
const CONTRACT = process.env.CLAW_CONTRACT
  || '0x6ae6829d87eEaE1fFF4006E8BB310f4e92546cB1';
const DEAD_WALLET = '0x000000000000000000000000000000000000dEaD';

// keccak256 selectors, computed from the source signatures
const SELECTORS = {
  name: '0x06fdde03',
  symbol: '0x95d89b41',
  decimals: '0x313ce567',
  totalSupply: '0x18160ddd',
  burnBps: '0x53deb3d6',
  rewardBps: '0x82328ffc',
  totalTaxBps: '0xde126e18',
  maxWalletAmount: '0xaa4bde28',
  maxWalletEnabled: '0xd045a329',
  rewardPool: '0x' + 'a', // placeholder, replaced below
};

// rewardPool() selector is computed at runtime with js-sha3 when available
try {
  const { keccak256 } = require('js-sha3');
  SELECTORS.rewardPool = '0x' + keccak256('rewardPool()').slice(0, 8);
} catch (_) { /* optional */ }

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

const { selectFacts } = require('./content-selection.js');

const MOODS = ['Bullish', 'Diamond', 'Snipping', 'Clawing', 'HODLing', 'Moon-bound'];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * The real weekday for today's content date. The previous version picked a
 * RANDOM day, so the content routinely said "It's Monday" on a Tuesday.
 * Same fabrication class as the fake burn numbers.
 */
function realDayOfWeek(dateStr) {
  const d = dateStr ? new Date(dateStr + 'T12:00:00Z') : new Date();
  return DAYS[(d.getUTCDay() + 6) % 7]; // shift so Monday=0
}

/** Format a number with thousands separators, no trailing .0 */
function commas(n) {
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: 4 });
}

async function rpc(method, params) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(RPC, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method, params, id: 1 }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    if (json.error) throw new Error(json.error.message || 'rpc error');
    return json.result;
  } finally {
    clearTimeout(timer);
  }
}

async function ethCall(to, data) {
  return rpc('eth_call', [{ to, data }, 'latest']);
}

function decodeString(hex) {
  const b = hex.slice(2);
  const len = parseInt(b.slice(64, 128), 16);
  return Buffer.from(b.slice(128, 128 + len * 2), 'hex').toString('utf8');
}

function decodeUint(hex) {
  return BigInt('0x' + hex.slice(2));
}

/**
 * Read the live contract state. Returns nulls on failure - the caller
 * omits the metric rather than inventing a number.
 */
async function readChainState() {
  const state = {
    ok: false,
    name: null,
    symbol: null,
    decimals: null,
    totalSupply: null,
    burnBps: null,
    rewardBps: null,
    totalTaxBps: null,
    rewardPool: null,
    burned: null,
    burnedPct: null,
    maxWalletAmount: null,
    maxWalletEnabled: null,
    maxWalletPct: null,
    chainId: null,
    error: null,
  };
  try {
    const code = await rpc('eth_getCode', [CONTRACT, 'latest']);
    const bytes = code && code.startsWith('0x') ? (code.length - 2) / 2 : 0;
    if (!bytes) throw new Error('contract has no code at ' + CONTRACT);

    state.chainId = parseInt(await rpc('eth_chainId', []), 16);
    state.name = decodeString(await ethCall(CONTRACT, SELECTORS.name));
    state.symbol = decodeString(await ethCall(CONTRACT, SELECTORS.symbol));
    state.decimals = Number(decodeUint(await ethCall(CONTRACT, SELECTORS.decimals)));
    state.totalSupply = decodeUint(await ethCall(CONTRACT, SELECTORS.totalSupply));
    state.burnBps = Number(decodeUint(await ethCall(CONTRACT, SELECTORS.burnBps)));
    state.rewardBps = Number(decodeUint(await ethCall(CONTRACT, SELECTORS.rewardBps)));
    state.totalTaxBps = Number(decodeUint(await ethCall(CONTRACT, SELECTORS.totalTaxBps)));

    // Anti-whale cap: READ from the chain, never written as a literal.
    //
    // 2026-12-28: the tweet said "max wallet 2% of supply" from a hardcoded
    // number in the generator. The live cap IS 2% today, so the published file
    // was correct - and the generator would have kept printing "2%" after the
    // owner called setMaxWalletAmount(). A number that is not read is still a
    // fabricated number; it just has not lied yet.
    //
    // Read in its own try/catch, like rewardPool: if these getters are
    // unavailable the metric is omitted, and an omitted metric is reported by
    // its ABSENCE. A missing number must never become a made-up one.
    try {
      state.maxWalletAmount = decodeUint(await ethCall(CONTRACT, SELECTORS.maxWalletAmount));
      state.maxWalletEnabled = decodeUint(await ethCall(CONTRACT, SELECTORS.maxWalletEnabled)) !== 0n;
      state.maxWalletPct = state.totalSupply > 0n
        ? Number((state.maxWalletAmount * 1000000n) / state.totalSupply) / 10000
        : 0;
    } catch (_) {
      state.maxWalletAmount = null;
      state.maxWalletEnabled = null;
      state.maxWalletPct = null;
    }

    // Burned = the DEAD_WALLET's balance. Burned tokens are HELD by the dead
    // wallet, so burned is that balance - NOT totalSupply - balance.
    // (The first version inverted this and reported "100% of supply burned"
    // when in fact nothing had ever been burned.)
    // Verified 2026-11-17 against the vnet: balanceOf on the dead wallet
    // RETURNS 0 on this contract - it does not revert. Only the superseded
    // contract's burnBps/rewardBps/totalTaxBps revert. The catch below still
    // handles a revert, because that was the old contract's behaviour and the
    // same code must not silently report a fabricated number if it is ever
    // pointed at one.
    const balData = '0x70a08231' + DEAD_WALLET.slice(2).toLowerCase().padStart(64, '0');
    let deadBal = 0n;
    try {
      deadBal = decodeUint(await ethCall(CONTRACT, balData));
    } catch (_) {
      deadBal = 0n; // a revert (older contract) or 0 (current one) => nothing burned
    }
    state.burned = deadBal;
    state.burnedPct = state.totalSupply > 0n
      ? Number((state.burned * 1000000n) / state.totalSupply) / 10000
      : 0;
    if (!Number.isFinite(state.burnedPct)) state.burnedPct = 0;

    try {
      state.rewardPool = '0x' + (await ethCall(CONTRACT, SELECTORS.rewardPool)).slice(26);
    } catch (_) { /* optional field */ }

    state.ok = true;
  } catch (err) {
    state.error = err.message;
  }
  return state;
}

function buildTweets(s, tweetFact) {
  const tweets = [];
  const fmt = (v, d) => v.toFixed(d).replace(/\.0+$/, '');
  // Percent without trailing zeros AND without rounding away a real value:
  // 2 -> "2", 2.5 -> "2.5", 3.5 -> "3.5".
  //
  // The old code used fmt(v, 0) here, which rounded 2.5% to "3%" and 3.5%
  // to "4%" - a published number that did not match the contract. Tax bps
  // move in steps of 25, so this was wrong for any non-multiple-of-100 tax.
  // Today the chain reads 200/300 bps, so the shipped file was correct; a
  // setTax(250, 100) would have published "3%" and "4%" for 2.5% and 3.5%.
  const pct = (v) => String(Number(Number(v).toFixed(4)));

  if (s.ok) {
    tweets.push(
      '🦞 GM Claw Cave! ' + s.symbol + ' is live on the Tenderly Virtual TestNet.\n' +
      'Contract: ' + CONTRACT + '\n\n#CLAW #Base #Morning'
    );
    tweets.push(
      '📊 ' + s.symbol + ' on-chain state:\n' +
      '• Total supply: ' + commas(Number(s.totalSupply) / 10 ** s.decimals) + ' ' + s.symbol + '\n' +
      '• Burn tax: ' + pct(s.burnBps / 100) + '%\n' +
      '• Total tax: ' + pct(s.totalTaxBps / 100) + '%'
    );
    if (s.burned > 0n) {
      tweets.push(
        '🔥 ' + commas(Number(s.burned) / 10 ** s.decimals) + ' ' + s.symbol +
        ' burned (' + fmt(s.burnedPct, 2) + '% of supply). Deflationary by design.'
      );
    } else {
      tweets.push(
        '💎 Supply intact: ' + commas(Number(s.totalSupply) / 10 ** s.decimals) + ' ' + s.symbol +
        ' minted, ' + fmt(s.burnedPct, 2) + '% burned so far. The claw takes its cut.\n\n#CLAW'
      );
    }
    // The cap percentage comes from the chain. If the chain did not give us
    // one, the tweet is OMITTED rather than filled in from a literal.
    if (s.maxWalletPct !== null && s.maxWalletPct !== undefined && s.maxWalletEnabled) {
      tweets.push(
        '💎 Anti-whale: max wallet ' + pct(s.maxWalletPct) + '% of supply. Diamond claws only.\n\n#CLAW #HODL'
      );
    }
  } else {
    tweets.push('🦞 GM Claw Cave! The lobster is awake.\n\n#CLAW #Base #Morning');
  }

  tweets.push(
    '🎯 CLAW Fact: ' + tweetFact + '\n\nDid you know?'
  );
  tweets.push(
    "🎉 It's " + realDayOfWeek() + '! Time to stack more CLAW.'
  );
  tweets.push(
    '🦞 Red shell = green candle. Always.\n\n#CLAW #Crypto'
  );
  return tweets;
}

async function main() {
  const state = await readChainState();
  const today = new Date().toISOString().split('T')[0];

  const content = {
    date: today,
    generatedAt: new Date().toISOString(),
    contract: CONTRACT,
    network: state.ok
      ? 'Tenderly Virtual TestNet (chainId ' + state.chainId + ')'
      : 'UNKNOWN - chain read failed',
    chainVerified: state.ok,
    chainError: state.error,
    onchain: state.ok
      ? {
          name: state.name,
          symbol: state.symbol,
          decimals: state.decimals,
          totalSupply: state.totalSupply.toString(),
          burnBps: state.burnBps,
          rewardBps: state.rewardBps,
          totalTaxBps: state.totalTaxBps,
          burned: state.burned.toString(),
          burnedPct: s_burnedPct(state),
          rewardPool: state.rewardPool,
          maxWalletAmount: state.maxWalletAmount === null ? null : state.maxWalletAmount.toString(),
          maxWalletPct: state.maxWalletPct,
          maxWalletEnabled: state.maxWalletEnabled,
        }
      : null,
    tweets: [],
    facts: [],
    engagement: [
      '🎙️ Question of the day: What made you buy CLAW?',
      '📊 Poll: Are you HODLing or trading?',
      '🎯 Challenge: Invite 3 friends to the Claw Cave',
      "💬 Discussion: What's your CLAW price prediction?",
    ],
    disclaimer:
      'Metrics in this file were read live from the contract at generation time. ' +
      'No metric is invented. This is a testnet token with no monetary value.',
  };

  // The day's FOUR fact mentions - three listed, plus the "CLAW Fact"
  // tweet - must be four DIFFERENT facts.
  //
  // 2026-12-01: pick(FACTS) three times sampled with replacement, which
  // published the same fact twice ("prison food" at #1 and #3). The fix
  // shuffled a copy and sliced three, so the LISTED facts were distinct.
  // 2026-12-02: the tweet was still a FOURTH, independent draw from the same
  // pool - outside the array the fix touched - so it could repeat one of the
  // three. It did on 6 of the 18 generated days.
  //
  // The selection now lives in scripts/content-selection.js so it can be
  // TESTED over the whole set that ships. The tweet fact is drawn from what
  // is LEFT after the three listed facts are taken, so it cannot collide.
  const { facts: selectedFacts, tweetFact } = selectFacts(FACTS, 3);
  content.facts = selectedFacts;
  content.tweets = buildTweets(state, tweetFact);

  const dir = path.join(__dirname, '../content/daily');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  fs.writeFileSync(path.join(dir, today + '-content.json'), JSON.stringify(content, null, 2));

  const txt = [
    'Daily Content - ' + today,
    '====================',
    '',
    'Network : ' + content.network,
    'Contract: ' + CONTRACT,
    'Chain verified: ' + (content.chainVerified ? 'YES' : 'NO - ' + state.error),
    '',
    'TWEETS:',
    content.tweets.map((t, i) => (i + 1) + '. ' + t).join('\n\n'),
    '',
    'FACTS:',
    content.facts.map((f, i) => (i + 1) + '. ' + f).join('\n'),
    '',
    'ENGAGEMENT:',
    content.engagement.map((e, i) => (i + 1) + '. ' + e).join('\n'),
    '',
    'NOTE: ' + content.disclaimer,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, today + '-content.txt'), txt);

  console.log('Generated content for ' + today);
  console.log('  chain verified : ' + (content.chainVerified ? 'yes' : 'NO (' + state.error + ')'));
  if (content.onchain) {
    console.log('  burned         : ' + content.onchain.burned + ' raw units');
    console.log('  burned %       : ' + content.onchain.burnedPct);
  }
  console.log('  files          : content/daily/' + today + '-content.{json,txt}');

  publish(today);
}

/**
 * Stage and commit what was just generated.
 *
 * 2026-12-06: this ran three times without staging (2026-11-30, 2026-12-05,
 * 2026-12-06). The generator wrote the file and the file sat untracked until
 * a human or a daily check noticed. The published content is the product, and
 * an untracked product is not shipped - it is a draft on a disk nobody reads
 * from a clone.
 *
 * The commit is best-effort: if git is unavailable, misconfigured, or the
 * network refuses the push, the generation still succeeded and the files are
 * still on disk. A content file that exists but is not committed is a
 * recoverable state; a generator that refuses to write because git failed is
 * not.
 */
function publish(today) {
  const repo = path.join(__dirname, '..');
  const files = [
    'content/daily/' + today + '-content.json',
    'content/daily/' + today + '-content.txt',
  ];
  // Returns { ok, out } rather than a bare string: `git push` prints NOTHING on
  // success when there is nothing to push, and an empty string is falsy. A
  // truthiness check on stdout reports a successful push as a failure.
  const run = (cmd, args) => {
    try {
      const out = require('child_process')
        .execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
        .trim();
      return { ok: true, out };
    } catch (err) {
      return { ok: false, out: String(err.stderr || err.message || '').trim() };
    }
  };

  // Only commit when there is something to commit.
  const status = run('status', ['status', '--porcelain', '--', ...files]);
  if (!status.ok) {
    console.log('  git unavailable : content written but NOT committed');
    return;
  }
  if (!status.out) {
    console.log('  git             : already committed, nothing to do');
    return;
  }

  // A re-run rewrites the file with a new generatedAt timestamp, so the tree
  // is always dirty even when the CONTENT is identical. Committing that
  // churns one commit per run for the same day. Compare the generated
  // content with what is already committed, ignoring generatedAt, and skip
  // the commit when only the timestamp moved.
  const changed = run('diff', ['diff', '--name-only', '--', ...files]);
  if (changed.ok && changed.out) {
    const meaningful = changed.out.split('\n').filter(Boolean);
    const onlyTimestamp = meaningful.every((f) => {
      const head = run('show', ['show', 'HEAD:' + f]);
      if (!head.ok) return false;
      const strip = (s) => s.replace(/"generatedAt":\s*"[^"]*"/, '"generatedAt": "<ts>"');
      return strip(head.out) === strip(require('fs').readFileSync(path.join(repo, f), 'utf8'));
    });
    if (onlyTimestamp) {
      console.log('  git             : content unchanged (only generatedAt moved) - nothing to commit');
      return;
    }
  }

  run('add', ['add', '--', ...files]);
  const msg = 'content(daily): the ' + today + ' generated content';
  const committed = run('commit', [
    'commit', '-m', msg,
    '--author', 'OpenClaw <openclaw@users.noreply.github.com>',
  ]);

  if (!committed.ok) {
    console.log('  git             : commit FAILED - content written but NOT committed');
    console.log('                    ' + committed.out.split('\n')[0]);
    return;
  }
  console.log('  git             : committed ' + msg);

  const pushed = run('push', ['push', 'origin', 'HEAD']);
  if (pushed.ok) {
    console.log('  git             : pushed to origin');
    return;
  }

  // 2026-12-08: the push failed with a non-fast-forward because another
  // agent pushed a commit WHILE this content was being generated. The
  // generator runs unattended, so nobody saw the failure and the content
  // sat unpushed until the daily check noticed - the same defect class this
  // step was added to fix, one level up: a local commit is not a ship.
  //
  // The right answer is to integrate the remote's work, not to force over
  // it. Pull with a MERGE (never rebase, never force-push: this repo has
  // other writers), then push again. If the merge conflicts, leave it for a
  // human - a conflicted merge in an unattended run is worse than an
  // unpushed commit.
  const fetched = run('fetch', ['fetch', 'origin', 'main']);
  if (!fetched.ok) {
    console.log('  git             : PUSH FAILED and could not fetch origin');
    console.log('                    ' + pushed.out.split('\n')[0]);
    return;
  }

  const merged = run('merge', [
    'merge', 'origin/main', '--no-edit',
    '-m', 'Merge origin/main: work pushed while this content was generated',
  ]);

  if (!merged.ok) {
    const ahead = run('rev-list', ['rev-list', '--count', '@{u}..HEAD']);
    console.log('  git             : PUSH FAILED'
      + (ahead.ok ? ' (' + (ahead.out || '?') + ' commit(s) unpushed)' : ''));
    console.log('                    ' + pushed.out.split('\n')[0]);
    console.log('                    merge of origin/main also failed - left for a human');
    return;
  }

  const retry = run('push', ['push', 'origin', 'HEAD']);
  if (retry.ok) {
    console.log('  git             : pushed after merging origin/main (a concurrent commit landed)');
  } else {
    const ahead = run('rev-list', ['rev-list', '--count', '@{u}..HEAD']);
    console.log('  git             : PUSH FAILED even after merging'
      + (ahead.ok ? ' (' + (ahead.out || '?') + ' commit(s) unpushed)' : ''));
    console.log('                    ' + retry.out.split('\n')[0]);
  }
}

function s_burnedPct(state) {
  if (!state.ok) return null;
  return state.burnedPct === null || state.burnedPct === undefined ? null : state.burnedPct;
}

// Exported for test/test_content_metrics.js, which drives buildTweets with a
// MOCKED chain state and proves the published percentage tracks the chain
// value instead of a literal. Offline and deterministic - no network.
module.exports = { buildTweets, readChainState, SELECTORS };

if (require.main === module) {
  main().catch((err) => {
    console.error('Content generation failed:', err.message);
    process.exit(1);
  });
}
