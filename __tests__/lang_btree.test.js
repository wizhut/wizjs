const t = require('tap');

const { BTreeMap, BBTreeMap } = require('../src/lang/btree.js');


// A small deterministic PRNG, so a failing run can be repeated.
function rng(seed) {
    let s = seed >>> 0;

    return () => {
        s += 0x6D2B79F5;
        let x = s;
        x = Math.imul(x ^ (x >>> 15), x | 1);
        x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
}


// Structural invariants of either tree, walked from the root.
function check(map, t, label) {
    const cap = map._cap;
    const isBB = map instanceof BBTreeMap;
    const less = (a, b) => (map._cmp ? map._cmp(a, b) < 0 : a < b);
    const keyAt = (node, i) => (isBB ? map._key(node, i) : node.keys[i]);
    const leaves = [];
    const bases = new Set();
    let count = 0;
    let fail = null;

    const walk = (node, lo, hi, depth, root) => {
        if (fail) {
            return -1;
        }

        if (node.len > cap) {
            fail = `node holds ${node.len} keys, over ${cap}`;
        }

        if (!root && node.len < map._min && !isBB) {
            // BTreeMap keeps std's half-full rule; BBTreeMap's splits may
            // leave a small side on purpose, so only BTreeMap is checked.
            fail = `node holds ${node.len} keys, under ${map._min}`;
        }

        for (let i = 0; i < node.len; i++) {
            const k = keyAt(node, i);

            if (i > 0 && !less(keyAt(node, i - 1), k)) {
                fail = `keys out of order at ${i}`;
            }

            if (lo !== undefined && less(k, lo)) {
                fail = 'key below its lower fence';
            }

            if (hi !== undefined && !less(k, hi)) {
                fail = 'key at or above its upper fence';
            }
        }

        if (isBB) {
            if (bases.has(node.base)) {
                fail = `two nodes share the slice at ${node.base}`;
            }

            if (map._free.includes(node.base)) {
                fail = `a live node's slice ${node.base} is on the free list`;
            }

            if (node.base + map._stride > map._pool.length || node.base % map._stride !== 0) {
                fail = `slice ${node.base} is not a slice of the pool`;
            }

            if ((node.keys === null) !== map._exact) {
                fail = 'a node of a number map keeps a key array, or one of a string map does not';
            }

            bases.add(node.base);

            for (let i = 0; i < node.len; i++) {
                const k = keyAt(node, i);

                if (node.prefixLen !== 0 && !k.startsWith(node.prefix)) {
                    fail = `key ${JSON.stringify(k)} does not share prefix ${JSON.stringify(node.prefix)}`;
                }

                if (node.prefix.length !== node.prefixLen) {
                    fail = 'prefix string and prefixLen disagree';
                }

                if (map._pool[node.base + i] !== map._inline(k, node.prefixLen)) {
                    fail = `inline key ${i} is stale`;
                }
            }
        }

        if (node.leaf) {
            leaves.push(node);
            count += node.len;
            return 1;
        }

        let h = -1;

        for (let i = 0; i <= node.len; i++) {
            const child = node.children[i];

            if (!child) {
                fail = `child ${i} missing`;
                return -1;
            }

            const ch = walk(
                child,
                i === 0 ? lo : keyAt(node, i - 1),
                i === node.len ? hi : keyAt(node, i),
                depth + 1,
                false
            );

            if (h === -1) {
                h = ch;
            } else if (ch !== h) {
                fail = 'leaves at different depths';
            }
        }

        return h + 1;
    };

    walk(map._root, undefined, undefined, 0, true);

    if (!fail) {
        for (let i = 0; i + 1 < leaves.length; i++) {
            if (leaves[i].next !== leaves[i + 1]) {
                fail = `leaf ${i} is not linked to the next`;
            }
        }

        if (leaves.length && leaves[leaves.length - 1].next !== null) {
            fail = 'the last leaf links onward';
        }

        if (isBB && map._last !== leaves[leaves.length - 1]) {
            fail = 'the append hint is not the last leaf';
        }

        if (count !== map.size) {
            fail = `size ${map.size} but ${count} entries`;
        }

        if (isBB && bases.size + map._free.length !== map._top / map._stride) {
            fail = `${bases.size} live slices and ${map._free.length} free ones, but ${map._top / map._stride} allocated`;
        }
    }

    t.equal(fail, null, `${label}: invariants hold`);
    return fail === null;
}


function sortedEntries(model, less) {
    return [...model.entries()].sort((a, b) => (less(a[0], b[0]) ? -1 : less(b[0], a[0]) ? 1 : 0));
}


// Random inserts, updates, deletes and reads against a Map, with the
// invariants checked along the way.
function fuzz(t, make, keyOf, { steps, seed, every, label }) {
    const random = rng(seed);
    const map = make();
    const model = new Map();
    const less = (a, b) => a < b;
    let good = true;

    for (let step = 0; step < steps && good; step++) {
        const key = keyOf(random);
        const roll = random();

        if (roll < 0.55) {
            map.set(key, step);
            model.set(key, step);
        } else if (roll < 0.9) {
            const expected = model.delete(key);
            const got = map.delete(key);

            if (got !== expected) {
                t.fail(`${label}: delete(${JSON.stringify(key)}) returned ${got} at step ${step}`);
                good = false;
            }
        } else {
            const got = map.get(key);
            const expected = model.get(key);

            if (got !== expected) {
                t.fail(`${label}: get(${JSON.stringify(key)}) gave ${got}, expected ${expected} at step ${step}`);
                good = false;
            }
        }

        if (step % every === 0 || step === steps - 1) {
            good = check(map, t, `${label} step ${step}`) && good;
        }
    }

    if (good) {
        t.same([...map.entries()], sortedEntries(model, less), `${label}: entries match the model in order`);

        for (const [k, v] of model) {
            if (map.get(k) !== v) {
                t.fail(`${label}: final get(${JSON.stringify(k)})`);
                break;
            }
        }
    }

    return map;
}


const stringKey = (random) => 'k' + Math.floor(random() * 2000);
const prefixedKey = (random) => '/usr/share/doc/package-' + Math.floor(random() * 40) + '/section/' + Math.floor(random() * 50);
const numberKey = (random) => Math.floor(random() * 3000) - 500;
const floatKey = (random) => Math.round(random() * 1e6) / 1000;


for (const [name, Map_] of [['BTreeMap', BTreeMap], ['BBTreeMap', BBTreeMap]]) {
    t.test(`${name}/Map-like API`, (t) => {
        const m = new Map_();
        t.equal(m.size, 0);
        t.equal(m.get('a'), undefined);
        t.notOk(m.has('a'));
        t.notOk(m.delete('a'));
        t.equal(m.first(), undefined);
        t.equal(m.last(), undefined);
        t.same([...m], []);

        t.equal(m.set('b', 2), m, 'set returns the map');
        m.set('a', 1).set('c', 3);
        t.equal(m.size, 3);
        t.equal(m.get('a'), 1);
        t.ok(m.has('c'));
        t.same([...m.keys()], ['a', 'b', 'c']);
        t.same([...m.values()], [1, 2, 3]);
        t.same([...m.entries()], [['a', 1], ['b', 2], ['c', 3]]);
        t.same(m.first(), ['a', 1]);
        t.same(m.last(), ['c', 3]);

        m.set('b', 20);
        t.equal(m.size, 3, 'updating keeps the size');
        t.equal(m.get('b'), 20);

        m.set('u', undefined);
        t.ok(m.has('u'), 'has tells an undefined value from a missing key');
        t.equal(m.size, 4);

        t.ok(m.delete('b'));
        t.notOk(m.delete('b'));
        t.same([...m.keys()], ['a', 'c', 'u']);

        const seen = [];
        m.forEach(function (v, k, self) {
            seen.push([k, v, self === m, this.tag]);
        }, { tag: 'x' });
        t.same(seen, [['a', 1, true, 'x'], ['c', 3, true, 'x'], ['u', undefined, true, 'x']]);

        t.same(m.getMany(['c', 'zz', 'a']), [3, undefined, 1]);
        m.setMany([['d', 4], ['e', 5]]);
        t.equal(m.size, 5);

        m.clear();
        t.equal(m.size, 0);
        t.same([...m], []);
        t.equal(m.first(), undefined);
        t.equal(m.last(), undefined);
        m.set('z', 26);
        t.same(m.last(), ['z', 26]);
        t.end();
    });

    t.test(`${name}/constructor forms`, (t) => {
        const fromEntries = new Map_([['b', 1], ['a', 2]]);
        t.same([...fromEntries], [['a', 2], ['b', 1]]);

        const fromMap = new Map_(new Map([[2, 'two'], [1, 'one']]));
        t.same([...fromMap.keys()], [1, 2]);

        const optionsOnly = new Map_({ order: 8 });
        t.equal(optionsOnly.order, 8);
        t.equal(optionsOnly.size, 0);

        const both = new Map_([[1, 1]], { order: 6 });
        t.equal(both.order, 6);
        t.equal(both.size, 1);

        t.throws(() => new Map_({ order: 3 }), RangeError);
        t.throws(() => new Map_({ order: 4.5 }), RangeError);
        t.throws(() => new Map_({ order: 8 }, { order: 8 }), TypeError, 'two option objects');
        t.throws(() => new Map_().set(undefined, 1), TypeError);
        t.throws(() => new Map_().set(NaN, 1), TypeError);
        t.throws(() => new Map_().set({}, 1), TypeError);
        t.end();
    });

    t.test(`${name}/range`, (t) => {
        const m = new Map_({ order: 4 });

        for (let i = 0; i < 100; i += 2) {
            m.set(i, String(i));
        }

        t.same([...m.range(10, 20)].map(([k]) => k), [10, 12, 14, 16, 18]);
        t.same([...m.range(11, 17)].map(([k]) => k), [12, 14, 16], 'bounds need not be keys');
        t.same([...m.range(90)].map(([k]) => k), [90, 92, 94, 96, 98], 'open upper bound');
        t.same([...m.range(undefined, 5)].map(([k]) => k), [0, 2, 4], 'open lower bound');
        t.same([...m.range(undefined, undefined)].length, 50);
        t.same([...m.range(200)], [], 'past the end');
        t.same([...m.range(-5, -1)], [], 'before the start');
        t.same([...m.range(20, 10)], [], 'empty when reversed');
        t.same([...m.range(10, 12)], [[10, '10']], 'upper bound excluded');

        t.same(m.first(), [0, '0'], 'first on a tree of several levels');
        t.same(m.last(), [98, '98'], 'last on a tree of several levels');

        let sum = 0;
        m.forEach((v, k) => {
            sum += k;
        });
        t.equal(sum, 2450, 'forEach walks every leaf');
        t.end();
    });

    t.test(`${name}/sequential, reverse and clustered inserts`, (t) => {
        const up = new Map_({ order: 4 });

        for (let i = 0; i < 500; i++) {
            up.set(i, i);
        }

        check(up, t, 'ascending');
        t.same([...up.keys()].slice(-3), [497, 498, 499]);

        const down = new Map_({ order: 4 });

        for (let i = 500; i > 0; i--) {
            down.set(i, i);
        }

        check(down, t, 'descending');
        t.same([...down.keys()].slice(0, 3), [1, 2, 3]);
        t.equal(down.get(250), 250);

        for (let i = 1; i <= 500; i++) {
            t.equal(up.delete(i - 1), true);
            t.equal(down.delete(i), true);
        }

        check(up, t, 'ascending, emptied');
        check(down, t, 'descending, emptied');
        t.equal(up.size, 0);
        t.equal(down.size, 0);
        t.same([...up], []);
        t.end();
    });

    t.test(`${name}/fuzz`, (t) => {
        for (const order of [4, 5, 8, 32]) {
            fuzz(t, () => new Map_({ order }), stringKey, { steps: 6000, seed: 1 + order, every: 97, label: `${name} strings order ${order}` });
            fuzz(t, () => new Map_({ order }), numberKey, { steps: 6000, seed: 2 + order, every: 97, label: `${name} numbers order ${order}` });
            fuzz(t, () => new Map_({ order }), prefixedKey, { steps: 4000, seed: 3 + order, every: 97, label: `${name} prefixed order ${order}` });
        }

        fuzz(t, () => new Map_({ order: 6 }), floatKey, { steps: 3000, seed: 9, every: 101, label: `${name} floats` });
        t.end();
    });

    t.test(`${name}/range after churn`, (t) => {
        const m = fuzz(t, () => new Map_({ order: 5 }), numberKey, { steps: 5000, seed: 77, every: 500, label: `${name} churn` });
        const keys = [...m.keys()];
        const lo = keys[Math.floor(keys.length / 3)];
        const hi = keys[Math.floor(keys.length / 2)];
        t.same([...m.range(lo, hi)].map(([k]) => k), keys.filter((k) => k >= lo && k < hi));
        t.end();
    });
}


t.test('BTreeMap/comparator', (t) => {
    const byLength = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
    const m = new BTreeMap({ order: 4, compare: byLength });

    for (const w of ['pear', 'fig', 'banana', 'kiwi', 'apple', 'plum', 'date']) {
        m.set(w, w.length);
    }

    t.same([...m.keys()], ['fig', 'date', 'kiwi', 'pear', 'plum', 'apple', 'banana']);
    t.equal(m.get('kiwi'), 4);
    t.ok(m.has('plum'));
    t.notOk(m.has('grape'));
    t.same([...m.range('kiwi', 'apple')].map(([k]) => k), ['kiwi', 'pear', 'plum']);
    t.ok(m.delete('pear'));
    check(m, t, 'comparator map');

    const objects = new BTreeMap({ compare: (a, b) => a.id - b.id });
    objects.set({ id: 3 }, 'c').set({ id: 1 }, 'a').set({ id: 2 }, 'b');
    t.equal(objects.get({ id: 2 }), 'b', 'equality comes from the comparator');
    t.equal(objects.get({ id: 9 }), undefined, 'a miss past the last key');
    t.same([...objects.values()], ['a', 'b', 'c']);

    t.throws(() => new BTreeMap({ compare: 'nope' }), TypeError);

    const random = rng(5);
    const model = new Map();
    const fuzzed = new BTreeMap({ order: 4, compare: (a, b) => a - b });

    for (let i = 0; i < 3000; i++) {
        const k = Math.floor(random() * 400);

        if (random() < 0.6) {
            fuzzed.set(k, i);
            model.set(k, i);
        } else {
            t.equal(fuzzed.delete(k), model.delete(k));
        }
    }

    check(fuzzed, t, 'comparator fuzz');
    t.same([...fuzzed.keys()], [...model.keys()].sort((a, b) => a - b));
    t.end();
});


t.test('BBTreeMap/key kinds', (t) => {
    const auto = new BBTreeMap();
    t.equal(auto.keyKind, 'auto');
    auto.set('x', 1);
    t.equal(auto.keyKind, 'string');
    t.throws(() => auto.set(1, 1), TypeError, 'a number key in a string map');
    t.equal(auto.get(1), undefined, 'reads with the wrong kind of key just miss');
    t.notOk(auto.has(1));
    t.notOk(auto.delete(1));
    t.same([...auto.range(1, 2)], []);

    const numbers = new BBTreeMap({ keys: 'number' });
    t.equal(numbers.keyKind, 'number');
    t.throws(() => numbers.set('1', 1), TypeError);
    t.equal(numbers.get('1'), undefined, 'a string read from a number map misses');
    numbers.set(-0, 'zero');
    t.equal(numbers.get(0), 'zero', '-0 and 0 are one key');
    numbers.set(1.5, 'x').set(-1e300, 'tiny').set(1e300, 'huge').set(Number.MAX_SAFE_INTEGER, 'max');
    t.same([...numbers.keys()], [-1e300, 0, 1.5, 9007199254740991, 1e300]);

    const strings = new BBTreeMap({ keys: 'string' });
    t.equal(strings.keyKind, 'string');
    t.throws(() => strings.set(1, 1), TypeError);

    t.throws(() => new BBTreeMap({ keys: 'object' }), TypeError);
    t.throws(() => new BBTreeMap({ search: 'hash' }), TypeError);
    t.throws(() => new BBTreeMap().set(true, 1), TypeError);
    t.end();
});


t.test('BBTreeMap/string edge cases', (t) => {
    const m = new BBTreeMap({ order: 4 });
    const words = ['', 'a', 'aa', 'aaa', 'aaaa', 'aaaaa', 'ab', 'b', 'ba', '\u0000', '\u0000a', 'ÿ', 'ÿÿ', 'αβγ', 'αβ', '日本語', '日本', '😀', '😀😀', 'a😀', 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'];

    words.forEach((w, i) => m.set(w, i));
    check(m, t, 'edge strings');
    t.same([...m.keys()], [...words].sort());
    words.forEach((w, i) => t.equal(m.get(w), i, `get ${JSON.stringify(w)}`));
    t.equal(m.get('aaaaaa'), undefined);
    t.equal(m.get('😀😀😀'), undefined);
    t.equal(m.get('日'), undefined);

    for (const w of words) {
        t.ok(m.delete(w));
    }

    t.equal(m.size, 0);
    check(m, t, 'edge strings, emptied');
    t.end();
});


t.test('BBTreeMap/prefixes', (t) => {
    const m = new BBTreeMap({ order: 4 });
    const base = 'https://example.com/a/very/long/common/prefix/';

    for (let i = 0; i < 300; i++) {
        m.set(base + String(i).padStart(4, '0'), i);
    }

    check(m, t, 'long shared prefix');
    t.ok(m._root.prefixLen > 0 || m._root.len === 0 || !m._root.leaf, 'nodes skip the shared prefix');

    for (let i = 0; i < 300; i++) {
        t.equal(m.get(base + String(i).padStart(4, '0')), i);
    }

    t.equal(m.get('https://example.com/a/very/long/common/prefix/'), undefined, 'the prefix itself is not a key');
    t.equal(m.get('https://example.com/'), undefined);
    t.equal(m.get('zzz'), undefined, 'a key past every prefix');
    t.equal(m.get(''), undefined, 'a key before every prefix');

    // Keys outside the shared prefix shrink it and still work.
    m.set('', 'empty').set('zzz', 'last').set('https://example.com/b', 'sibling');
    check(m, t, 'after keys outside the prefix');
    t.equal(m.get(''), 'empty');
    t.equal(m.get('zzz'), 'last');
    t.equal(m.get('https://example.com/b'), 'sibling');
    t.equal(m.get(base + '0150'), 150);
    t.same(m.first(), ['', 'empty']);
    t.same(m.last(), ['zzz', 'last']);

    // Keys that tie on their first three units past the prefix.
    const tie = new BBTreeMap({ order: 4 });
    const ties = ['abcd1', 'abcd2', 'abcd', 'abcd10', 'abce', 'abc', 'abcd1x', 'abcd1y'];
    ties.forEach((k, i) => tie.set(k, i));
    t.same([...tie.keys()], [...ties].sort());
    ties.forEach((k, i) => t.equal(tie.get(k), i));
    t.equal(tie.get('abcd3'), undefined);
    t.equal(tie.get('abcd1z'), undefined);
    check(tie, t, 'ties');
    t.end();
});


t.test('BBTreeMap/search and prefix options', (t) => {
    for (const search of ['count', 'linear', 'binary']) {
        for (const prefix of [true, false]) {
            const label = `search ${search}, prefix ${prefix}`;
            fuzz(t, () => new BBTreeMap({ order: 8, search, prefix }), prefixedKey, { steps: 3000, seed: 11, every: 250, label });
            fuzz(t, () => new BBTreeMap({ order: 8, search, prefix }), numberKey, { steps: 2000, seed: 12, every: 250, label: `${label}, numbers` });
        }
    }

    const noPrefix = new BBTreeMap({ prefix: false });
    noPrefix.set('aaaa1', 1).set('aaaa2', 2);
    t.equal(noPrefix._root.prefixLen, 0, 'prefix: false keeps nodes at offset 0');
    t.end();
});


t.test('BBTreeMap/append hint', (t) => {
    const m = new BBTreeMap({ order: 8 });

    for (let i = 0; i < 1000; i++) {
        m.set(i * 2, i);
    }

    check(m, t, 'ascending inserts');
    t.equal(m.get(1998), 999);
    m.set(1001, 'odd');
    t.equal(m.get(1001), 'odd');
    check(m, t, 'after an insert in the middle');
    m.set(5000, 'far');
    t.same(m.last(), [5000, 'far']);

    for (let i = 0; i < 1000; i++) {
        m.delete(i * 2);
    }

    check(m, t, 'after deleting the run');
    t.same([...m.keys()], [1001, 5000]);
    m.set(6000, 'x');
    t.same(m.last(), [6000, 'x']);
    check(m, t, 'append after deletes');
    t.end();
});


t.test('BBTreeMap/large', (t) => {
    const m = new BBTreeMap();
    const random = rng(99);
    const keys = [];

    for (let i = 0; i < 200000; i++) {
        const k = Math.floor(random() * 1e12);
        keys.push(k);
        m.set(k, i);
    }

    check(m, t, '200k numbers');

    let ok = true;

    for (let i = 0; i < keys.length; i++) {
        if (!m.has(keys[i])) {
            ok = false;
        }
    }

    t.ok(ok, 'every key is found');

    const sorted = [...new Set(keys)].sort((a, b) => a - b);
    t.same([...m.keys()].slice(0, 1000), sorted.slice(0, 1000));
    t.equal(m.size, sorted.length);

    for (let i = 0; i < keys.length; i += 2) {
        m.delete(keys[i]);
    }

    check(m, t, 'after deleting half');
    t.end();
});
