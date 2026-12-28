const t = require('tap');

const sorting = require('../src/lang/sorting.js');


// `sizes`: every length from 0 to this one is tried. `big`: the length of the
// patterned inputs. `stable`: equal elements keep their order.
const COMPARISON = {
    bubbleSort: { sizes: 64, big: 300, stable: true },
    cocktailSort: { sizes: 64, big: 300, stable: true },
    oddEvenSort: { sizes: 64, big: 300, stable: true },
    combSort: { sizes: 96, big: 4000, stable: false },
    gnomeSort: { sizes: 64, big: 300, stable: true },
    circleSort: { sizes: 96, big: 4000, stable: false },
    insertionSort: { sizes: 64, big: 300, stable: true },
    binaryInsertionSort: { sizes: 64, big: 300, stable: true },
    shellSort: { sizes: 96, big: 4000, stable: false },
    treeSort: { sizes: 96, big: 2000, stable: true },
    patienceSort: { sizes: 96, big: 4000, stable: false },
    selectionSort: { sizes: 64, big: 300, stable: false },
    cycleSort: { sizes: 64, big: 300, stable: false },
    pancakeSort: { sizes: 64, big: 300, stable: false },
    heapSort: { sizes: 96, big: 4000, stable: false },
    smoothSort: { sizes: 200, big: 4000, stable: false },
    tournamentSort: { sizes: 96, big: 4000, stable: true },
    mergeSort: { sizes: 96, big: 4000, stable: true },
    bottomUpMergeSort: { sizes: 96, big: 4000, stable: true },
    naturalMergeSort: { sizes: 96, big: 4000, stable: true },
    timSort: { sizes: 200, big: 4000, stable: true },
    strandSort: { sizes: 64, big: 300, stable: true },
    quickSort: { sizes: 96, big: 4000, stable: false },
    threeWayQuickSort: { sizes: 96, big: 4000, stable: false },
    dualPivotQuickSort: { sizes: 96, big: 4000, stable: false },
    introSort: { sizes: 96, big: 4000, stable: false },
    bitonicSort: { sizes: 96, big: 4000, stable: false },
    batcherSort: { sizes: 96, big: 4000, stable: false },
    stoogeSort: { sizes: 32, big: 60, stable: false },
    slowSort: { sizes: 14, big: 20, stable: false },
    bogoSort: { sizes: 5, big: 6, stable: false }
};

const INTEGER_KEYED = ['countingSort', 'pigeonholeSort', 'radixSort', 'msdRadixSort'];
const NUMBER_KEYED = ['bucketSort', 'flashSort'];
const STABLE_KEYED = ['countingSort', 'pigeonholeSort', 'radixSort', 'msdRadixSort', 'bucketSort'];


function random(seed) {
    return () => {
        seed = (seed + 0x6D2B79F5) | 0;
        let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
}


function integers(n, range, rnd) {
    return Array.from({ length: n }, () => Math.floor(rnd() * range));
}


const numerically = (a, b) => a - b;


function reference(input) {
    return [...input].sort(numerically);
}


function same(a, b) {
    return a.length === b.length && a.every((value, i) => value === b[i]);
}


// Ascending runs of the given lengths, each starting below the end of the one before.
function sawtooth(lengths) {
    const out = [];

    for (const length of lengths) {
        for (let i = 0; i < length; i++) {
            out.push(i);
        }
    }

    return out;
}


function patterns(n, rnd) {
    const ascending = Array.from({ length: n }, (_, i) => i);

    return {
        'sorted': ascending,
        'reversed': [...ascending].reverse(),
        'all equal': new Array(n).fill(7),
        'sawtooth': ascending.map((i) => i % 17),
        'organ pipe': ascending.map((i) => Math.min(i, n - 1 - i)),
        'random': integers(n, n, rnd),
        'few distinct': integers(n, 3, rnd)
    };
}


// Entries with a key and their position, to tell a stable sort from an unstable one.
function tagged(n, range, rnd) {
    return Array.from({ length: n }, (_, i) => ({ k: Math.floor(rnd() * range), i }));
}


function keepsOrderOfEquals(out) {
    for (let i = 1; i < out.length; i++) {
        if (out[i - 1].k > out[i].k || (out[i - 1].k === out[i].k && out[i - 1].i > out[i].i)) {
            return false;
        }
    }

    return true;
}


function run(name, input, compare, rnd) {
    return name === 'bogoSort'
        ? sorting.bogoSort(input, compare, rnd)
        : sorting[name](input, compare);
}


t.test('sorting/the module exports every algorithm once', (t) => {
    const names = Object.keys(sorting).filter((name) => name !== 'isSorted').sort();
    const tested = [...Object.keys(COMPARISON), ...INTEGER_KEYED, ...NUMBER_KEYED, 'beadSort'].sort();

    t.same(names, tested);
    t.end();
});


t.test('sorting/isSorted', (t) => {
    t.equal(sorting.isSorted([]), true);
    t.equal(sorting.isSorted(null), true);
    t.equal(sorting.isSorted([1]), true);
    t.equal(sorting.isSorted([1, 1, 2, 3]), true);
    t.equal(sorting.isSorted([1, 3, 2]), false);
    t.equal(sorting.isSorted([3, 2, 1], (a, b) => b - a), true);
    t.equal(sorting.isSorted('abc'), true);
    t.throws(() => sorting.isSorted([1], 'nope'), TypeError);
    t.end();
});


for (const [name, spec] of Object.entries(COMPARISON)) {
    t.test(`sorting/${name}`, (t) => {
        const rnd = random(name.length * 7919);

        t.same(run(name, [], undefined, rnd), [], 'an empty array');
        t.same(run(name, null, undefined, rnd), [], 'null');
        t.same(run(name, undefined, undefined, rnd), [], 'undefined');
        t.same(run(name, [1], undefined, rnd), [1], 'one element');
        t.same(run(name, [2, 1], undefined, rnd), [1, 2], 'two elements');
        t.same(run(name, [1, 2], undefined, rnd), [1, 2], 'two elements in order');
        t.same(run(name, [3, 1, 2], undefined, rnd), [1, 2, 3], 'three elements');

        let failed = null;

        for (let n = 0; n <= spec.sizes && failed === null; n++) {
            for (const range of [4, 1000000]) {
                const input = integers(n, range, rnd);
                const out = run(name, input, undefined, rnd);

                if (!same(out, reference(input))) {
                    failed = input;
                    break;
                }
            }
        }

        t.equal(failed, null, `every length from 0 to ${spec.sizes}`);

        for (const [label, input] of Object.entries(patterns(spec.big, rnd))) {
            t.strictSame(run(name, input, undefined, rnd), reference(input), `${label}, ${spec.big} elements`);
        }

        t.end();
    });


    t.test(`sorting/${name} takes a comparator, any iterable, and leaves its input alone`, (t) => {
        const rnd = random(name.length * 104729);
        const n = Math.min(spec.big, 50);
        const input = Object.freeze(integers(n, 20, rnd));
        const copy = [...input];
        const descending = (a, b) => b - a;

        const out = run(name, input, descending, rnd);

        t.strictSame(out, [...input].sort(descending), 'descending');
        t.strictSame([...input], copy, 'the input is untouched');
        t.not(out, input, 'a new array comes back');

        t.strictSame(run(name, new Set([3, 1, 2]), undefined, rnd), [1, 2, 3], 'a Set');
        t.strictSame(run(name, 'wizjs', undefined, rnd), ['i', 'j', 's', 'w', 'z'], 'a string');
        t.strictSame(
            run(name, ['pear', 'fig', 'apple', 'kiwi'], undefined, rnd),
            ['apple', 'fig', 'kiwi', 'pear'],
            'strings sort as strings by default'
        );
        t.strictSame(run(name, [10, 9, 1], undefined, rnd), [1, 9, 10], 'numbers sort as numbers by default');

        const people = [{ age: 31 }, { age: 25 }, { age: 40 }, { age: 25 }];

        t.strictSame(
            run(name, people, (a, b) => a.age - b.age, rnd).map((p) => p.age),
            [25, 25, 31, 40],
            'objects by a field'
        );

        t.throws(() => run(name, [2, 1], 'nope', rnd), TypeError, 'a comparator that is not a function');
        t.end();
    });


    if (spec.stable) {
        t.test(`sorting/${name} is stable`, (t) => {
            const rnd = random(name.length * 31337);
            const byKey = (a, b) => a.k - b.k;

            for (const [n, range] of [[spec.big, 8], [spec.big, 2], [Math.min(spec.big, 100), 50]]) {
                const out = run(name, tagged(n, range, rnd), byKey, rnd);

                t.equal(out.length, n);
                t.ok(keepsOrderOfEquals(out), `${n} elements over ${range} keys`);
            }

            t.end();
        });
    }
}


t.test('sorting/shellSort extends its gaps for a long array', (t) => {
    const rnd = random(11);
    const input = integers(9000, 1000000, rnd);

    t.strictSame(sorting.shellSort(input), reference(input));
    t.end();
});


t.test('sorting/smoothSort over many lengths', (t) => {
    const rnd = random(12);

    for (const n of [233, 377, 610, 987, 1597, 2584, 6765, 10000]) {
        const input = integers(n, 50, rnd);

        t.strictSame(sorting.smoothSort(input), reference(input), `${n} elements`);
    }

    t.end();
});


t.test('sorting/timSort merges its runs whatever their lengths', (t) => {
    const shapes = [
        [100, 50],                  // the right run is the shorter one
        [50, 100],
        [100, 50, 200],             // the run below the top two is the shortest
        [120, 80, 25, 20, 30],      // the invariant breaks three runs down
        [64, 64, 64, 64, 64, 64, 64, 64],
        [300, 2, 2, 2, 300],
        [40, 39, 38, 37, 36, 35, 34, 33],
        [1000, 1]
    ];

    for (const shape of shapes) {
        const input = sawtooth(shape);

        t.strictSame(sorting.timSort(input), reference(input), `runs of ${shape.join(', ')}`);
    }

    const rnd = random(13);
    const descending = [];

    for (let run = 0; run < 12; run++) {
        const length = 20 + Math.floor(rnd() * 200);

        for (let i = length; i > 0; i--) {
            descending.push(i * 3 + run);
        }
    }

    t.strictSame(sorting.timSort(descending), reference(descending), 'descending runs');

    const stable = [];

    for (const [run, length] of [120, 80, 25, 20, 30, 100, 50, 200].entries()) {
        for (let i = 0; i < length; i++) {
            stable.push({ k: Math.floor(i / 4), i: stable.length, run });
        }
    }

    t.ok(keepsOrderOfEquals(sorting.timSort(stable, (a, b) => a.k - b.k)), 'stable across uneven merges');
    t.end();
});


// Two ascending runs, the first ending above the start of the second, that
// trade long stretches, then single elements, then long stretches again.
function stretches(extraLeft, extraRight) {
    const left = [];
    const right = [];
    let value = 100;

    for (let i = 0; i < extraRight; i++) {
        right.push(i);                      // below everything on the left
    }

    for (let round = 0; round < 12; round++) {
        for (const run of [left, right]) {
            for (let i = 0; i < 25 + round; i++) {
                run.push(value++);
            }
        }
    }

    for (let i = 0; i < 60; i++) {
        (i % 2 === 0 ? left : right).push(value++);
    }

    for (let round = 0; round < 12; round++) {
        for (const run of [right, left]) {
            for (let i = 0; i < 9 + round * 3; i++) {
                run.push(value++);
            }
        }
    }

    for (let i = 0; i < extraLeft; i++) {
        left.push(value++);                 // above everything on the right
    }

    return [...left, ...right];
}


t.test('sorting/timSort gallops when one run wins in stretches', (t) => {
    for (const [extraLeft, extraRight] of [[1, 0], [1, 400], [400, 0], [37, 37]]) {
        const input = stretches(extraLeft, extraRight);

        t.strictSame(
            sorting.timSort(input),
            reference(input),
            `two runs trading stretches, ${extraLeft} more on the left and ${extraRight} on the right`
        );
    }

    // forced runs that turn out to be in order already
    const rnd = random(21);
    const stairs = [];

    for (let step = 0; step < 6; step++) {
        for (let i = 0; i < 40; i++) {
            stairs.push(step * 1000 + Math.floor(rnd() * 900));
        }
    }

    t.strictSame(sorting.timSort(stairs), reference(stairs), 'runs that need no merging');

    // a whole run that fits before the other costs a search, not a merge
    const halves = [];

    for (let i = 0; i < 1000; i++) {
        halves.push(1000 + i);
    }

    for (let i = 0; i < 1000; i++) {
        halves.push(i);
    }

    let comparisons = 0;

    const out = sorting.timSort(halves, (a, b) => {
        comparisons++;
        return a - b;
    });

    t.strictSame(out, reference(halves), 'two halves swapped');
    t.ok(comparisons < 2100, `two halves of 1000 swapped take ${comparisons} comparisons, about one each`);
    t.end();
});


t.test('sorting/timSort stays correct and stable on clustered runs', (t) => {
    const rnd = random(22);
    const byKey = (a, b) => a.k - b.k;
    let failed = null;

    for (let trial = 0; trial < 600 && failed === null; trial++) {
        const input = [];
        const runs = 1 + Math.floor(rnd() * 8);

        for (let r = 0; r < runs; r++) {
            const length = 1 + Math.floor(rnd() * (trial % 3 === 0 ? 400 : 60));
            const clusters = 1 + Math.floor(rnd() * 6);
            const keys = [];

            for (let i = 0; i < length; i++) {
                keys.push(Math.floor(rnd() * clusters) * 1000 + Math.floor(rnd() * (trial % 2 === 0 ? 300 : 5)));
            }

            keys.sort(numerically);

            if (rnd() < 0.2) {
                keys.reverse();
            }

            for (const k of keys) {
                input.push({ k, i: input.length });
            }
        }

        const out = sorting.timSort(input, byKey);

        if (out.length !== input.length || !keepsOrderOfEquals(out)) {
            failed = input.map((e) => e.k);
        }
    }

    t.equal(failed, null, '600 inputs made of clustered runs');
    t.end();
});


t.test('sorting/timSort ends, and loses nothing, with a comparator that makes no sense', (t) => {
    const rnd = random(23);
    const input = Array.from({ length: 3000 }, (_, i) => i % 97);

    for (const [label, compare] of [
        ['always below', () => -1],
        ['always above', () => 1],
        ['always equal', () => 0],
        ['random', () => rnd() - 0.5]
    ]) {
        t.strictSame(reference(sorting.timSort(input, compare)), reference(input), label);
    }

    t.end();
});


// M. D. McIlroy, "A Killer Adversary for Quicksort" (1999): a comparator that
// decides the values as it is asked, so that every pivot turns out small.
function adversary(n) {
    const gas = n;
    const value = new Array(n).fill(gas);
    let solid = 0;
    let candidate = 0;

    const compare = (x, y) => {
        if (value[x] === gas && value[y] === gas) {
            if (x === candidate) {
                value[x] = solid++;
            } else {
                value[y] = solid++;
            }
        }

        if (value[x] === gas) {
            candidate = x;
        } else if (value[y] === gas) {
            candidate = y;
        }

        return value[x] - value[y];
    };

    return { items: Array.from({ length: n }, (_, i) => i), compare, value };
}


t.test('sorting/introSort falls back to a heap when quicksort degenerates', (t) => {
    const { items, compare, value } = adversary(4000);
    let comparisons = 0;

    const out = sorting.introSort(items, (x, y) => {
        comparisons++;
        return compare(x, y);
    });

    t.ok(sorting.isSorted(out.map((i) => value[i])), 'in order by the values the adversary settled on');
    t.strictSame([...out].sort(numerically), items, 'a permutation of the input');
    t.ok(comparisons < 4000 * 12 * 6, `stays n log n against the adversary (${comparisons} comparisons)`);
    t.end();
});


t.test('sorting/quick sorts keep a shallow stack on hard inputs', (t) => {
    const n = 200000;
    const equal = new Array(n).fill(1);
    const ascending = Array.from({ length: n }, (_, i) => i);

    for (const name of ['quickSort', 'threeWayQuickSort', 'dualPivotQuickSort', 'introSort']) {
        t.ok(sorting.isSorted(sorting[name](equal)), `${name}, all equal`);
        t.ok(sorting.isSorted(sorting[name](ascending)), `${name}, already sorted`);
        t.ok(sorting.isSorted(sorting[name]([...ascending].reverse())), `${name}, reversed`);
    }

    t.end();
});


t.test('sorting/bogoSort shuffles with Math.random by default', (t) => {
    t.strictSame(sorting.bogoSort([3, 1, 2, 5, 4]), [1, 2, 3, 4, 5]);
    t.end();
});


for (const name of [...INTEGER_KEYED, ...NUMBER_KEYED]) {
    t.test(`sorting/${name}`, (t) => {
        const rnd = random(name.length * 6151);
        const sort = sorting[name];

        t.same(sort([]), []);
        t.same(sort(null), []);
        t.same(sort(undefined), []);
        t.same(sort([5]), [5]);
        t.same(sort([2, 1]), [1, 2]);
        t.same(sort([7, 7, 7, 7]), [7, 7, 7, 7], 'all equal');
        t.same(sort([3, -1, 2, -5, 0]), [-5, -1, 0, 2, 3], 'negative keys');

        let failed = null;

        for (let n = 0; n <= 120 && failed === null; n++) {
            for (const range of [4, 300, 1000000]) {
                const input = integers(n, range, rnd).map((v) => v - Math.floor(range / 2));

                if (!same(sort(input), reference(input))) {
                    failed = input;
                    break;
                }
            }
        }

        t.equal(failed, null, 'every length from 0 to 120');

        for (const [label, input] of Object.entries(patterns(3000, rnd))) {
            t.strictSame(sort(input), reference(input), `${label}, 3000 elements`);
        }

        const input = Object.freeze(integers(40, 10, rnd));
        const copy = [...input];
        const out = sort(input);

        t.strictSame([...input], copy, 'the input is untouched');
        t.not(out, input, 'a new array comes back');
        t.strictSame(sort(new Set([3, 1, 2])), [1, 2, 3], 'a Set');

        const people = [{ age: 31 }, { age: 25 }, { age: 40 }, { age: 25 }];

        t.strictSame(sort(people, (p) => p.age).map((p) => p.age), [25, 25, 31, 40], 'by a key function');
        t.strictSame(sort(['ccc', 'a', 'bb'], (s) => s.length), ['a', 'bb', 'ccc'], 'strings by length');

        t.throws(() => sort([2, 1], 'nope'), TypeError, 'a key that is not a function');
        t.throws(() => sort([1, 'a']), TypeError, 'a string key');
        t.throws(() => sort([1, NaN]), TypeError, 'NaN');
        t.throws(() => sort([1, Infinity]), TypeError, 'Infinity');
        t.throws(() => sort([null]), TypeError, 'checked even for one element');
        t.end();
    });
}


for (const name of STABLE_KEYED) {
    t.test(`sorting/${name} is stable`, (t) => {
        const rnd = random(name.length * 2749);

        for (const [n, range] of [[3000, 8], [3000, 2], [3000, 100000], [100, 50]]) {
            const out = sorting[name](tagged(n, range, rnd), (e) => e.k);

            t.equal(out.length, n);
            t.ok(keepsOrderOfEquals(out), `${n} elements over ${range} keys`);
        }

        t.end();
    });
}


for (const name of INTEGER_KEYED) {
    t.test(`sorting/${name} wants integers within 2^53 of each other`, (t) => {
        const sort = sorting[name];

        t.throws(() => sort([1, 1.5]), TypeError, 'a fraction');
        t.throws(() => sort([1, 2 ** 53]), TypeError, 'past the safe integers');
        t.throws(
            () => sort([-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]),
            RangeError,
            'a span the digits cannot hold'
        );
        t.end();
    });
}


t.test('sorting/radix sorts over wide and clustered keys', (t) => {
    const rnd = random(14);
    const wide = Array.from({ length: 2000 }, () => Math.floor((rnd() - 0.5) * Number.MAX_SAFE_INTEGER));
    const clustered = integers(5000, 70000, rnd);

    clustered.push(2 ** 44);        // one far key: most of the rest share their high bytes

    const duplicates = integers(600, 3, rnd);

    for (const name of ['radixSort', 'msdRadixSort']) {
        t.strictSame(sorting[name](wide), reference(wide), `${name}, the whole safe range`);
        t.strictSame(sorting[name](clustered), reference(clustered), `${name}, clustered`);
        t.strictSame(sorting[name](duplicates), reference(duplicates), `${name}, three distinct keys`);
        t.strictSame(sorting[name]([0, 255, 256, 65535, 65536, 1]), [0, 1, 255, 256, 65535, 65536], `${name}, byte borders`);
    }

    t.end();
});


for (const name of NUMBER_KEYED) {
    t.test(`sorting/${name} takes any finite number`, (t) => {
        const rnd = random(name.length * 15);
        const sort = sorting[name];
        const fractions = Array.from({ length: 2000 }, () => (rnd() - 0.5) * 1000);
        const skewed = Array.from({ length: 2000 }, () => Math.exp(rnd() * 40));
        const extremes = [1e308, -1e308, 0, 1.5, -1.5, Number.MAX_VALUE, -Number.MAX_VALUE, 5e-324];
        const tiny = [5e-324, 0, 1e-320, 5e-324, 2e-323];

        t.strictSame(sort(fractions), reference(fractions), 'fractions');
        t.strictSame(sort(skewed), reference(skewed), 'a skewed distribution');
        t.strictSame(sort(extremes), reference(extremes), 'a span that overflows');
        t.strictSame(sort(tiny), reference(tiny), 'subnormals');
        t.strictSame(sort([0.5, 0.25]), [0.25, 0.5], 'two fractions');
        t.end();
    });
}


t.test('sorting/beadSort', (t) => {
    const rnd = random(16);

    t.same(sorting.beadSort([]), []);
    t.same(sorting.beadSort(null), []);
    t.same(sorting.beadSort([4]), [4]);
    t.same(sorting.beadSort([0, 0]), [0, 0]);
    t.same(sorting.beadSort([5, 3, 1, 7, 4, 1, 1, 20]), [1, 1, 1, 3, 4, 5, 7, 20]);

    let failed = null;

    for (let n = 0; n <= 80 && failed === null; n++) {
        const input = integers(n, 30, rnd);

        if (!same(sorting.beadSort(input), reference(input))) {
            failed = input;
        }
    }

    t.equal(failed, null, 'every length from 0 to 80');

    const input = Object.freeze([3, 1, 2]);

    t.strictSame(sorting.beadSort(input), [1, 2, 3]);
    t.strictSame([...input], [3, 1, 2], 'the input is untouched');
    t.strictSame(sorting.beadSort(new Set([3, 1, 2])), [1, 2, 3], 'a Set');

    t.throws(() => sorting.beadSort([1, -1]), TypeError, 'a negative number');
    t.throws(() => sorting.beadSort([1, 1.5]), TypeError, 'a fraction');
    t.throws(() => sorting.beadSort([1, '2']), TypeError, 'a string');
    t.end();
});
