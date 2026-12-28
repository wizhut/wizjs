# Lang / Sorting

Thirty-eight sorting algorithms behind one contract, for study, for comparing
them, and for the cases where a particular one is what you need: a stable sort
by an integer key, a sort that writes as little as possible, a sorting network.

```js
const { mergeSort, radixSort, isSorted } = require('@wizhut_tech/wizjs/lang/sorting');

mergeSort([3, 1, 2]);                             // [1, 2, 3]
mergeSort([3, 1, 2], (a, b) => b - a);            // [3, 2, 1]
mergeSort([10, 9, 1]);                            // [1, 9, 10], not [1, 10, 9]

radixSort([{ age: 31 }, { age: 25 }], (p) => p.age);   // youngest first

isSorted([1, 2, 2, 3]);                           // true
```

## The contract

* Every function returns a **new array** and leaves its input alone. The input may be any iterable (an array, a `Set`, a string, a generator); `null` and `undefined` give `[]`.
* The **comparison sorts** take `(arr, compare)`. *compare* is the comparator `Array.prototype.sort` takes: negative when the first argument goes first, positive when the second does, zero for a tie. Without it elements are compared with `<` and `>`, so numbers sort as numbers and strings as strings. This is not the default of `Array.prototype.sort`, which compares everything as text.
* The **sorts that do not compare** take `(arr, key)`. *key* maps an element to the number it is sorted by; without it the elements are the keys. They throw a `TypeError` for a key of the wrong kind, even in an array of one.
* A *compare* or *key* that is given and is not a function throws a `TypeError`.
* **isSorted(arr, compare)**: `true` when no element is above the one after it.

A sort is *stable* when elements that compare equal keep the order they came
in. "Extra memory" below is what the algorithm needs on top of the copy every
function makes.

## Comparison sorts

| function | best | average | worst | extra memory | stable |
|---|---|---|---|---|---|
| `bubbleSort` | n | n² | n² | 1 | yes |
| `cocktailSort` | n | n² | n² | 1 | yes |
| `oddEvenSort` | n | n² | n² | 1 | yes |
| `gnomeSort` | n | n² | n² | 1 | yes |
| `combSort` | n log n | about n log n | n² | 1 | no |
| `circleSort` | n log n | about n log² n | about n log² n | log n | no |
| `insertionSort` | n | n² | n² | 1 | yes |
| `binaryInsertionSort` | n log n | n² | n² | 1 | yes |
| `shellSort` | n log n | about n^1.3 | not known | 1 | no |
| `treeSort` | n log n | n log n | n² | n | yes |
| `patienceSort` | n | n log n | n log n | n | no |
| `selectionSort` | n² | n² | n² | 1 | no |
| `cycleSort` | n² | n² | n² | 1 | no |
| `pancakeSort` | n² | n² | n² | 1 | no |
| `heapSort` | n log n | n log n | n log n | 1 | no |
| `smoothSort` | n | n log n | n log n | 1 | no |
| `tournamentSort` | n log n | n log n | n log n | n | yes |
| `mergeSort` | n | n log n | n log n | n | yes |
| `bottomUpMergeSort` | n log n | n log n | n log n | n | yes |
| `naturalMergeSort` | n | n log n | n log n | n | yes |
| `timSort` | n | n log n | n log n | n | yes |
| `strandSort` | n | n² | n² | n | yes |
| `quickSort` | n log n | n log n | n² | log n | no |
| `threeWayQuickSort` | n | n log n | n² | log n | no |
| `dualPivotQuickSort` | n log n | n log n | n² | n | no |
| `introSort` | n log n | n log n | n log n | log n | no |
| `bitonicSort` | n log² n | n log² n | n log² n | log n | no |
| `batcherSort` | n log² n | n log² n | n log² n | 1 | no |
| `stoogeSort` | n^2.71 | n^2.71 | n^2.71 | log n | no |
| `slowSort` | above any polynomial | | | n | no |
| `bogoSort` | n | (n + 1)! | no bound | 1 | no |

Notes on the ones that need them:

* **bubbleSort** stops each pass at the last swap of the one before; **cocktailSort** is the same in both directions; **oddEvenSort** compares odd pairs, then even pairs, until a round swaps nothing.
* **combSort** shrinks its gap by 1.3 a pass. **shellSort** uses Ciura's gaps (1, 4, 10, 23, 57, 132, 301, 701), extended by a factor of 2.25 for long arrays.
* **binaryInsertionSort** finds each place by binary search, so it compares n log n times but still moves n² elements.
* **treeSort** builds a plain binary search tree, not a balanced one: an input that is already sorted costs n². It walks the tree with its own stack, so a deep tree cannot overflow the call stack.
* **patienceSort** deals the elements into piles as in the card game, then merges the piles. The number of piles is the length of the longest strictly increasing subsequence of the input.
* **cycleSort** writes each element at most once into its final place, the fewest writes any in-place sort can make.
* **pancakeSort** only ever reverses a prefix of the array.
* **smoothSort** is Dijkstra's: a heapsort over a row of Leonardo heaps, linear on an input that is already sorted.
* **tournamentSort** replays a winner tree after each extraction. Ties go to the earlier element, which makes it stable.
* **mergeSort** is top-down and skips a merge whose halves are already in order; **bottomUpMergeSort** merges widths 1, 2, 4, … without recursion; **naturalMergeSort** merges the ascending runs the input already has.
* **timSort** finds natural runs, reverses the strictly descending ones, extends short runs to the minimum run length by binary insertion, and merges on a stack under Tim Peters' invariant (in its corrected form of 2015). Its merges gallop: before a merge it skips what is already in place at either end, and once one run has won seven times in a row it stops comparing one element at a time and takes whole stretches, each found by a doubling search. The threshold moves down while galloping pays and up when it stops, as in the original. On runs that barely interleave a merge costs close to log n comparisons, not n.
* **strandSort** pulls an ascending strand out of what is left and merges it into the result, again and again.
* **quickSort** uses Hoare's partition around the median of the first, middle and last element. **threeWayQuickSort** is Dijkstra's three-way partition, linear when there are few distinct values. **dualPivotQuickSort** is Yaroslavskiy's, with two pivots and three parts. The first two recurse into the smaller side only and the third keeps its own stack, so none of them can overflow the call stack; their n² worst case remains.
* **introSort** is that quicksort with a depth limit of 2·log₂ n: past it, it switches to heapsort, and it finishes ranges under 16 elements by insertion. It is the one to pick here for a guaranteed n log n in place.
* **bitonicSort** and **batcherSort** are sorting networks: the pairs they compare depend on the length alone, never on the values. `bitonicSort` is the bitonic network for any length, not only powers of two; `batcherSort` is Batcher's merge exchange (Knuth, Algorithm 5.2.2M).
* **stoogeSort**, **slowSort** and **bogoSort** are slow on purpose and are here to be studied. `slowSort` is unusable past a few dozen elements and `bogoSort` past about ten. **bogoSort(arr, compare, random)** shuffles until the array happens to be sorted; *random* is a function returning a number in [0, 1), `Math.random` by default.

## Sorts that do not compare

| function | keys | time | extra memory | stable |
|---|---|---|---|---|
| `countingSort` | integers | n + k | n + k | yes |
| `pigeonholeSort` | integers | n + k | n + k | yes |
| `radixSort` | integers | n · b | n | yes |
| `msdRadixSort` | integers | n · b | n | yes |
| `bucketSort` | finite numbers | n on average, n² at worst | n | yes |
| `flashSort` | finite numbers | n on average, n² at worst | n | no |
| `beadSort` | non-negative integers | the sum of the values | the largest value | no |

*k* is the distance from the smallest key to the largest, *b* the number of
bytes that distance takes (seven at most).

* The integer sorts take safe integers, negative ones included, and throw a `RangeError` when the smallest and the largest key are more than 2^53 apart. **countingSort** and **pigeonholeSort** allocate one slot per possible key between the two, so they suit a narrow range of keys and nothing else.
* **radixSort** goes from the least significant byte to the most, one stable counting pass each. **msdRadixSort** goes the other way, splitting into 256 buckets a byte and finishing a bucket of 32 or fewer by insertion.
* **bucketSort** spreads n elements over n buckets by linear interpolation between the smallest and the largest key and sorts each bucket by insertion. **flashSort** classifies the same way into 0.43·n classes, moves the elements into their classes in place by following the cycles, and finishes with one insertion pass. Both are linear when the keys are spread evenly and quadratic when most of them fall into one bucket.
* **beadSort(arr)** takes no *key*: it sorts non-negative integers by letting beads fall on rods, and what comes out is counted from the beads, not moved from the input.

## What is not here

"Every sorting algorithm" has no end, so this is a selection. Left out: sleep
sort, whose result depends on the scheduler; block sort (WikiSort, GrailSort),
pattern-defeating quicksort, library sort, weak heapsort, merge-insertion
sort, samplesort, spreadsort, American flag sort and burstsort.
