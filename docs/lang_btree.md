# Lang / btree

Ordered maps on B+-trees: keys stay sorted, so a map can be walked in order,
sliced by a range of keys, and asked for its first or last entry — what a
`Map` cannot do. Values live in the leaves only, and the leaves are linked for
in-order scans.

```js
const { BBTreeMap, BTreeMap } = require('@wizhut_tech/wizjs/lang/btree');

const prices = new BBTreeMap([['pear', 2], ['apple', 1], ['fig', 4]]);
prices.set('kiwi', 3);
prices.get('fig');                       // 4
[...prices.keys()];                      // ['apple', 'fig', 'kiwi', 'pear']
[...prices.range('b', 'l')];             // [['fig', 4], ['kiwi', 3]]
prices.first();                          // ['apple', 1]
```

## BBTreeMap

An ordered map after the design of [bbtree](https://bbtree.xiangpeng.systems/post/),
Xiangpeng Hao's Rust B-tree, for **string or number keys**:

* **Inline keys.** Every key has a number that orders as the keys do, or
  ties: a number key is its own, and a string's is six code units past its
  node's prefix, eight bits each (a unit past 254 ends the window, so
  non-Latin text ties sooner). The numbers sit unboxed in one `Float64Array`
  the whole map shares, a slice per node, and a node is searched over its
  slice; a string is read only where inline keys tie. A number map stores its
  keys nowhere else, so it holds no boxed numbers at all.
* **Prefix skipping.** A node of strings keeps the prefix its keys share and
  starts every inline key after it, so keys with long common prefixes —
  URLs, paths — still tell apart within six units.
* **Search over inline keys.** A node of 32 keys is searched over its
  numbers, linearly by default. bbtree counts the keys below the target with
  SIMD; without SIMD, V8 runs a linear scan with an early exit as fast as that
  count, and both beat bisecting at this node size (`search` picks one).
* **A free list.** A freed node's slice is reused for the next node, so the
  shared array only grows.
* **Append hint.** An insert past the last key goes straight into the last
  leaf, so ascending inserts skip the descent.
* **Small-side splits.** A node that overflows at either end hands the arriving
  side a small node, so runs of ascending or descending keys fill their nodes
  instead of halving them; deletes merge nodes only under an eighth of
  capacity.

What the design does not carry over to JavaScript: the SIMD count, the
prefetching batch lookups (`getMany` is a plain loop: JavaScript has no
prefetch) and the version-locked concurrency (one thread owns a map).
`bench/RESULTS.md` says what each idea is worth in V8.

* **new BBTreeMap(entries?, options?)**: *entries* is any iterable of
  `[key, value]` pairs (a `Map`, an array). *options*: `order` (keys per node,
  default 32, at least 4), `keys` (`'string'`, `'number'`, or `'auto'` — the
  default — which adopts the kind of the first key set; a key of the other kind
  then throws), and two tuning knobs kept for the benchmarks: `search`
  (`'linear'`, the default, `'count'` or `'binary'` over the inline keys) and `prefix`
  (`false` keeps every inline key at offset 0). `new BBTreeMap(options)` works
  too.
* **get(key) / has(key) / set(key, value) / delete(key) / clear() / size**: as
  on `Map`; `set` returns the map. Keys are strings or finite numbers (`NaN`
  throws; `-0` and `0` are one key). A read with a key of the wrong kind
  simply misses.
* **first() / last()**: the smallest and greatest entry as `[key, value]`, or
  `undefined` when empty.
* **range(lo, hi)**: a generator of the entries with `lo <= key < hi`, in
  order; either bound may be `undefined`. The bounds need not be keys.
* **entries() / keys() / values() / forEach(fn, thisArg)**: in key order; the
  map is iterable over its entries like a `Map`.
* **getMany(keys)**: an array of values, `undefined` for a miss, in the keys'
  order. **setMany(entries)**: sets each pair; returns the map.
* **keyKind**: `'string'`, `'number'` or `'auto'` while empty. **order**: the
  node capacity.

## BTreeMap

The classic B+-tree: sorted keys in every node found by binary search, an
optional comparator, so any key type works. It is the baseline the benchmarks
measure `BBTreeMap` against, and the one to use for keys that are neither
strings nor numbers.

* **new BTreeMap(entries?, options?)**: *options*: `order` (keys per node,
  default 32) and `compare(a, b)`, a comparator returning a negative number,
  zero or a positive number; with one, equality of keys is the comparator's
  (`get({ id: 2 })` finds `{ id: 2 }`). Without one, keys must be strings or
  finite numbers and compare with `<`.
* Same API as `BBTreeMap` otherwise: `get`, `has`, `set`, `delete`, `clear`,
  `size`, `first`, `last`, `range`, `entries`, `keys`, `values`, `forEach`,
  `getMany`, `setMany`, `order`.

Deletes keep every node at least half full (std's rule), where `BBTreeMap`
merges only under an eighth.

## Measurements

`npm run bench` runs `bench/run.js`: each map and key kind in a fresh Node
process, with random 53-bit integers, UUIDs, Wikipedia-like titles, JSON-like
identifiers and URL-like paths, 1M or 10M entries; `--ablation` sweeps node
size, search and prefix skipping. The results, and the verdict on each of the
post's claims in JavaScript, are in
[bench/RESULTS.md](https://github.com/wizhut/wizjs/blob/main/bench/RESULTS.md).
