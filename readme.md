# WizJS

[![npm](https://img.shields.io/npm/v/@wizhut_tech/wizjs)](https://www.npmjs.com/package/@wizhut_tech/wizjs)
[![licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
![runtime dependencies: 0](https://img.shields.io/badge/dependencies-0-brightgreen)

Python's `itertools`, `functools` and `collections` for JavaScript, under their
Python names, plus a few everyday helpers and a fast ordered map. No runtime
dependencies, plain CommonJS, tested on Node. And no, it will not become
another lodash.

```sh
npm install @wizhut_tech/wizjs
```

```js
const { Counter } = require('@wizhut_tech/wizjs/lang/collections');
const { batched } = require('@wizhut_tech/wizjs/lang/itertools');
const { cache } = require('@wizhut_tech/wizjs/lang/functools');
const { BBTreeMap } = require('@wizhut_tech/wizjs/lang/btree');

new Counter('mississippi').mostCommon(2);   // [['i', 4], ['s', 4]]
[...batched('abcdefg', 3)];                 // [['a','b','c'], ['d','e','f'], ['g']]

const fib = cache((n) => (n < 2 ? n : fib(n - 1) + fib(n - 2)));
fib(50);                                    // 12586269025

const prices = new BBTreeMap([['pear', 2], ['apple', 1], ['fig', 4]]);
prices.set('kiwi', 3);
[...prices.keys()];                         // ['apple', 'fig', 'kiwi', 'pear']
[...prices.range('b', 'l')];                // [['fig', 4], ['kiwi', 3]]
prices.first();                             // ['apple', 1]
```

## What's inside

Every area is its own import, `@wizhut_tech/wizjs/<namespace>/<area>`, so you
load that area and the few it builds on, not the whole library.

| import | what you get | docs |
|---|---|---|
| `lang/itertools` | Python's itertools as 18 lazy generators: `count`, `cycle`, `chain`, `islice`, `groupby`, `product`, `pairwise`, `batched`, `zip_longest` and the rest, with `zip`, `range` and `enumerate`. `take` returns an array | [itertools](https://github.com/wizhut/wizjs/blob/main/docs/lang_itertools.md) |
| `lang/functools` | `partial`, `reduce` and `cache` (also `memoize`), plus `compose` and `once` | [functools](https://github.com/wizhut/wizjs/blob/main/docs/lang_functools.md) |
| `lang/collections` | `Counter` with `mostCommon`, and `DefaultDict` with a filling factory | [collections](https://github.com/wizhut/wizjs/blob/main/docs/lang_collections.md) |
| `lang/strings` | `superstring`, a 2-approximate shortest common superstring | [strings](https://github.com/wizhut/wizjs/blob/main/docs/lang_strings.md) |
| `lang/sorting` | 38 sorting algorithms behind one contract, from `mergeSort`, `timSort` and `introSort` to `radixSort`, sorting networks and `bogoSort`, each returning a new array | [sorting](https://github.com/wizhut/wizjs/blob/main/docs/lang_sorting.md) |
| `lang/btree` | `BBTreeMap`, a fast ordered map for string or number keys, and `BTreeMap`, the classic B+-tree with an optional comparator | [btree](https://github.com/wizhut/wizjs/blob/main/docs/lang_btree.md) |
| `lang/arrays` | `chunk`, `unique`, `flatten`, `compact`, and `accumulate` with named operators | [arrays](https://github.com/wizhut/wizjs/blob/main/docs/lang_arrays.md) |
| `lang/checks` | `isNil`, `isEmpty`, `isString`, `isObject`, `isInteger` and friends, stricter than lodash's | [checks](https://github.com/wizhut/wizjs/blob/main/docs/lang_checks.md) |
| `lang/objects` | `pick`, `omit` and a path-safe `get` | [objects](https://github.com/wizhut/wizjs/blob/main/docs/lang_objects.md) |
| `lang/flow` | `if_exception`: run a function, then a success or an error callback | [flow](https://github.com/wizhut/wizjs/blob/main/docs/lang_flow.md) |
| `lang/singleton` | a named, lazily built shared instance, built once even when callers arrive together | [singleton](https://github.com/wizhut/wizjs/blob/main/docs/lang_singleton.md) |
| `math/numbers` | `clamp`, a true `mod`, and the safe coercions `toInteger` and `toNumber` | [numbers](https://github.com/wizhut/wizjs/blob/main/docs/math_numbers.md) |
| `io/files` | `loadFully`, a whole file as text in one call | [files](https://github.com/wizhut/wizjs/blob/main/docs/io_files.md) |

## BBTreeMap: a Rust B-tree's ideas, measured in V8

`BBTreeMap` is an ordered map built after
[bbtree](https://bbtree.xiangpeng.systems/post/), Xiangpeng Hao's Rust
B-tree. Keys stay sorted, so you can walk them in order, slice by a range and
ask for the first or last entry, which a `Map` cannot do. It carries over the
ideas that survive in JavaScript:

- **Inline keys.** Each key gets a number that sorts the way the key does. The
  numbers sit unboxed in one `Float64Array` the whole map shares, so a search
  compares numbers and reads a string only on a tie.
- **Prefix skipping.** A node of strings skips the prefix its keys share, so
  URLs and paths still tell apart in a few characters.
- **32-key nodes searched linearly**, a free list for freed nodes, a fast path
  for ascending inserts, and splits that leave the arriving side small.

The fun part is the numbers. Lookups, half hits and half misses, at one
million entries, in nanoseconds per get (Apple M4 Max, Node 26):

| keys | BBTreeMap | classic B-tree, std's node size | [sorted-btree](https://www.npmjs.com/package/sorted-btree) | skip list | `Map` (unordered) |
|---|---:|---:|---:|---:|---:|
| random integers | **202** | 543 | 283 | 3582 | 79 |
| UUIDs | **358** | 773 | 748 | 3120 | 150 |
| Wikipedia-like titles | **419** | 782 | 764 | 3175 | 109 |
| JSON keys | **430** | 746 | 734 | 3254 | 140 |
| URL paths | 911 | 1002 | 966 | 3139 | 167 |

- **2.75× faster gets** than the classic tree for integers at ten million
  entries, and **2.35×** for UUIDs, about what the Rust post reports.
- **14–18× faster** than a skip list for integers.
- **20 ns ascending inserts**, about three times the classic tree's speed.
- **29 bytes an entry** for number keys at ten million, against 72.
- Faster lookups than the most used B+-tree on npm for every key kind but
  paths, which come out even. It still scans faster and uses less memory.

What does not carry over: JavaScript has no SIMD and no prefetch, so batched
lookups gain nothing, and string keys cost more memory than a plain B-tree's,
because the inline numbers come on top of the strings. If you never need
order, `Map` is still 2.4–5.5× faster. The whole story, claim by claim, is in
[bench/RESULTS.md](https://github.com/wizhut/wizjs/blob/main/bench/RESULTS.md).
Run it yourself with `npm run bench`.

## Importing

The subpath imports above need Node 14.13 or newer. The root import still
hands back everything as one nested object, which suits a REPL:

```js
const wizjs = require('@wizhut_tech/wizjs');

wizjs.lang.checks.isNil(undefined);   // true
wizjs.math.numbers.clamp(42, 0, 10);  // 10
```

Both forms return the same objects, so they mix freely. From an ES module,
import names from an area, `import { cache } from '@wizhut_tech/wizjs/lang/functools'`,
or the root as a default import. WizJS ships no TypeScript types.

## Development

```sh
npm test        # tap, with a 100% coverage gate
npm run bench   # the ordered-map benchmark
```

Releases are cut by tagging `v<x.y.z>`; CI tests and publishes to npm with a
provenance attestation.

## Licence

MIT. Made by [Wizhut](https://wizhut.tech).
