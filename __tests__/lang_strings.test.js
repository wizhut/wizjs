const t = require('tap');

const { superstring } = require('../src/lang/strings.js');
const { solve } = require('../src/internal/superstring.js');


// Exact optimum by dynamic programming over subsets, for small instances.
function optimum(words) {
    let ws = [...new Set(words.filter((w) => w.length > 0))];
    ws = ws.filter((w, i) => !ws.some((o, j) => j !== i && o.length > w.length && o.includes(w)));

    if (ws.length === 0) {
        return 0;
    }

    const overlap = (a, b) => {
        for (let k = Math.min(a.length, b.length); k > 0; k--) {
            if (a.endsWith(b.slice(0, k))) {
                return k;
            }
        }
        return 0;
    };

    const n = ws.length;
    const dp = Array.from({ length: 1 << n }, () => new Array(n).fill(Infinity));

    for (let i = 0; i < n; i++) {
        dp[1 << i][i] = ws[i].length;
    }

    for (let mask = 1; mask < 1 << n; mask++) {
        for (let i = 0; i < n; i++) {
            if (dp[mask][i] === Infinity) {
                continue;
            }

            for (let j = 0; j < n; j++) {
                if (!(mask & (1 << j))) {
                    const next = mask | (1 << j);
                    dp[next][j] = Math.min(dp[next][j], dp[mask][i] + ws[j].length - overlap(ws[i], ws[j]));
                }
            }
        }
    }

    return Math.min(...dp[(1 << n) - 1]);
}


function random(seed) {
    return () => {
        seed = (seed + 0x6D2B79F5) | 0;
        let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
}


// Words cut from repetitions of a few short seeds, which exercises the
// periodic machinery (records, requests, cycles of links).
function periodicInstance(rnd) {
    const int = (n) => Math.floor(rnd() * n);
    const alpha = 'abc'.slice(0, 2 + int(2));
    const seeds = Array.from({ length: 1 + int(3) }, () =>
        Array.from({ length: 1 + int(6) }, () => alpha[int(alpha.length)]).join(''));
    const words = [];

    for (let i = 0, n = 2 + int(8); i < n; i++) {
        let w = '';

        for (let part = 0, parts = 1 + int(2); part < parts; part++) {
            const seed = seeds[int(seeds.length)];
            const reps = 1 + int(9);
            const off = int(seed.length);
            w += seed.repeat(reps + 1).slice(off, off + 1 + int(seed.length * reps));
        }

        if (rnd() < 0.3) {
            w += alpha[int(alpha.length)];
        }

        words.push(w.slice(0, 24));
    }

    return words;
}


t.test('strings/superstring basics', (t) => {
    t.equal(superstring([]), '');
    t.equal(superstring(['', '']), '');
    t.equal(superstring(['abc']), 'abc');
    t.equal(superstring(['abc', 'abc', 'b', '']), 'abc');
    t.equal(superstring(['cde', 'abc', 'efg']), 'abcdefg');
    t.equal(superstring(['aaa', 'aa']), 'aaa');

    const emoji = superstring(['😀a😀', 'a😀b', 'b😀😀']);
    t.ok(['😀a😀', 'a😀b', 'b😀😀'].every((w) => emoji.includes(w)));
    t.notOk(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(emoji), 'no split surrogate pairs');

    t.throws(() => superstring('abc'), TypeError);
    t.throws(() => superstring(['a', 1]), TypeError);
    t.throws(() => superstring(null), TypeError);
    t.end();
});


t.test('strings/superstring forced counts', (t) => {
    // The paper's a^h example: the periodic rule forces W = h.
    t.equal(solve(['aaaaa']).lowerBound, 5);
    t.equal(solve(['aaaa', 'b']).lowerBound, 5);
    t.ok(solve(['abab', 'baba']).lowerBound <= 5, 'W never exceeds the optimum');
    t.end();
});


t.test('strings/superstring is within twice the optimum', (t) => {
    const rnd = random(20260924);
    let worst = 0;

    for (let it = 0; it < 1500; it++) {
        const words = it % 2 === 0
            ? periodicInstance(rnd)
            : Array.from({ length: 1 + Math.floor(rnd() * 6) }, () =>
                Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => 'abcd'[Math.floor(rnd() * 4)]).join(''));

        const result = solve(words);
        const opt = optimum(words);
        const label = JSON.stringify(words);

        if (!words.every((w) => result.superstring.includes(w))) {
            t.fail(`missing an input: ${label}`);
        }

        if (result.lowerBound > opt) {
            t.fail(`lower bound above the optimum: ${label}`);
        }

        if (result.superstring.length > 2 * result.lowerBound) {
            t.fail(`longer than 2W: ${label}`);
        }

        if (result.fallback) {
            t.fail(`fell back to round trips: ${label}`);
        }

        worst = Math.max(worst, opt === 0 ? 1 : result.superstring.length / opt);
    }

    t.ok(worst <= 2, `worst ratio ${worst.toFixed(3)} is at most 2`);
    t.end();
});


// The connections of s5 and s6 that random instances reach too rarely to rely
// on. Each input is the smallest one found that takes the path it names.
t.test('strings/superstring rare connections', (t) => {
    const cases = [
        ['a request to a later group, fulfilled by its host layer (s5.4, lemma 4.4)',
            ['aa', 'bbbabbbbb']],
        ['two requesters of one group on the same host',
            ['aaabaaa', 'aaaaaabbaaaaaaaaaaa']],
        ['a fulfilled host whose last contact needs a round trip',
            ['ababbabbab', 'abbabbababbabba']],
        ['layers above a baseline, joined to it by a band (s5.2)',
            ['aaabaaaaabaaaaa', 'bb']],
        ['an individual block and its link (s6)',
            ['aababbaa', 'aaaabaaaaa']],
        ['an individual block as the contact of a cycle of links (lemma 6.2)',
            ['bcbcbcabcbcb', 'cbcbcbcbccbcbcbcbc']]
    ];

    for (const [name, words] of cases) {
        const result = solve(words);

        t.ok(words.every((w) => result.superstring.includes(w)), `${name}: contains every input`);
        t.ok(result.lowerBound <= optimum(words), `${name}: W is at most the optimum`);
        t.ok(result.superstring.length <= 2 * result.lowerBound, `${name}: at most 2W`);
        t.notOk(result.fallback, `${name}: no fallback`);
    }

    t.end();
});


// solve() promises a common superstring even when an internal invariant fails.
// No input is known to break one, so the failure is injected: while `fn` runs,
// Array.prototype.filter answers `steps` for the steps of a closed walk, which
// is where buildLayers reads a walk's up steps.
function withWalkSteps(steps, fn) {
    const filter = Array.prototype.filter;
    const isSteps = (a) => a.length > 0 && typeof a[0] === 'object' && a[0] !== null && 'up' in a[0] && 'to' in a[0];

    Array.prototype.filter = function (...args) {
        return isSteps(this) ? steps() : filter.apply(this, args);
    };

    try {
        return fn();
    } finally {
        Array.prototype.filter = filter;
    }
}


t.test('strings/superstring fallback', (t) => {
    const words = ['aa', 'bbbabbbbb'];
    const expected = solve(words);

    // A closed walk without up steps fails a check: the layers are dropped
    // and the components of the base graph are joined by round trips.
    const result = withWalkSteps(() => [], () => solve(words));

    t.ok(result.fallback, 'reports the fallback');
    t.ok(words.every((w) => result.superstring.includes(w)), 'still contains every input');
    t.equal(result.lowerBound, expected.lowerBound, 'W does not depend on the connections');
    t.notOk(expected.fallback);

    // Anything other than a failed invariant is not swallowed.
    t.throws(() => withWalkSteps(() => { throw new RangeError('injected'); }, () => solve(words)), RangeError);

    t.equal(solve(words).superstring, expected.superstring, 'filter is restored');
    t.end();
});


t.test('strings/superstring larger inputs', (t) => {
    const rnd = random(7);
    const words = Array.from({ length: 60 }, () =>
        Array.from({ length: 15 }, () => 'acgt'[Math.floor(rnd() * 4)]).join(''));
    const result = solve(words);

    t.ok(words.every((w) => result.superstring.includes(w)));
    t.ok(result.superstring.length <= 2 * result.lowerBound);
    t.notOk(result.fallback);
    t.end();
});
