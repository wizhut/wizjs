# bbtree's claims, measured in JavaScript

[bbtree](https://bbtree.xiangpeng.systems/post/) is Xiangpeng Hao's Rust
B-tree, which its post calls the fastest ordered map. `lang/btree`'s
`BBTreeMap` carries its ideas over to JavaScript, as far as V8 allows. These
are the measurements of whether those ideas still pay there.

The port keeps four ideas from the post:

- **Inline keys.** Every key has a number that orders as the keys do. A
  number key is its own number. A string's number is six code units, eight
  bits each, taken after the prefix its node's keys share. The numbers sit
  unboxed in one `Float64Array` that the whole map shares.
- **Prefix skipping.** A node of strings skips the prefix its keys share.
- **Node size and search.** Nodes hold 32 keys, searched over the inline
  numbers.
- **Upkeep.** A free list reuses freed nodes, an append hint speeds ascending
  inserts, splits at either end leave the arriving side small, and nodes are
  underfull only below an eighth of their capacity.

The port leaves three things out, because JavaScript has no way to express
them:

- the SIMD count;
- prefetching in batched lookups;
- the version-locked concurrency.

All figures are from one machine: Apple M4 Max, 64 GB, Node 26.8.2, macOS.
The post's figures come from a Ryzen 9 9900X, so only ratios carry across,
not nanoseconds. Each ratio below compares two maps measured in the same run.
Run-to-run noise is about ±15% per cell. The 1M tables are the best of three
processes per cell; the 10M tables come from one run.

## The claims

| the post says | in JavaScript | verdict |
|---|---|---|
| 5× faster than std's `BTreeMap` on one thread. Its own get table gives 2.4× for u64, 2.8× for UUIDs, 1.7× for Wikipedia titles and 4.1× for JSON keys | Gets against a classic B+-tree with std's node size, at 10M entries: 2.75× for integers and 2.35× for UUIDs. At 1M: 1.87× for titles, 1.73× for JSON keys and 1.10× for paths. Inserts run 1.4–2.8× faster, except paths at 0.89× | **Holds for integers, UUIDs and titles**, at about the post's own per-type ratios. JSON keys gain half as much, and paths gain nothing |
| — (node size is part of the design) | Against the same classic tree with bbtree's 32-key nodes: gets 1.8–1.9× faster for integers and UUIDs, 1.5–1.7× for titles and JSON keys, equal for paths | **Most of the gain is the inline keys**, not the node size |
| 12× faster than crossbeam-skiplist at 96 threads; 9× on one thread | A skip list with p = 1/4 is 14–18× slower on one thread for integers, 8.7–9.2× for UUIDs, 7.6× for titles and JSON keys, and 3.5× for paths | **Holds on one thread**. JavaScript has no threads sharing one map, so the 96-thread claim cannot be tested |
| 30% lower memory | Number maps use 29–32 B per entry, against 72 B for a std-sized classic tree (−55 to −60%) and 48 B at 32 keys a node (−33 to −40%). String maps use 48–52 B, 4–14% under a std-sized tree but 50–70% over the 32-key classic tree. sorted-btree from npm uses 23–27 B for every kind | **Holds for numbers**, because no key is boxed. **Fails for strings**: the inline numbers come on top of the string pointers |
| Batched lookups (`get_many`, 64 keys a call) cut a lookup from 109 to 74 ns | `getMany` costs the same as single gets, 0.97–1.15× | **Does not carry over.** The gain comes from prefetching while other lookups run, and JavaScript has no prefetch |
| A hash map is faster still (std's HashMap: 23 ns, against bbtree's 109) | `Map` is 2.4–5.5× faster than `BBTreeMap` for gets | **Holds.** An ordered map pays for order |
| Linear search over a node of 16–32 inline keys beats binary search; SIMD counts them | Over 32 keys, a linear scan with an early exit and the branch-free count are within noise of each other. The count is 10% faster for integers and 6–16% slower for strings. Bisecting is slowest for integers and UUIDs. Node size matters more: 64–128 keys speed up integer gets by a quarter, but slow UUID inserts by a sixth | **Holds for "linear beats binary"**. Without SIMD, the count has no edge over a plain scan, so `BBTreeMap` scans by default |
| Prefix keys make keys with long prefixes fast (bbtree's design notes: path lookups 693 → 457 ns at 1M) | Turning prefix skipping off makes path lookups 2.2× slower (1045 → 2254 ns), titles 1.6× and UUIDs 1.06×, with the counting search in both | **Holds**, and it is the idea that matters most for strings |
| Ascending inserts take a fast path (31 → 5 ns) | Ascending inserts take 20–23 ns, 2.5–3.1× faster than the classic tree | **Holds** |

What JavaScript cannot carry over:

- **No SIMD.** V8 exposes no vector instructions to ordinary code. The post's
  one-instruction compare of 32 keys becomes a loop.
- **No prefetch.** Batched lookups cannot hide memory latency.
- **Strings are always pointers.** A JavaScript string is a heap object.
  Inline keys save reading most strings during a search, but every key still
  costs a pointer, and the inline number is extra memory on top.
- **Paths tie past the window.** Keys of one repository differ only after
  `/blob/main/`, so six units past a node's prefix rarely tell them apart. The
  full strings are read anyway, and the inline keys add work instead of
  saving it. bbtree's own notes name paths as its hardest case.

Two more findings, against other maps:

- **sorted-btree** (npm, 2.1.0) is the strongest rival. `BBTreeMap` is
  1.2–1.4× faster for integer gets, and 1.7–2.1× for UUIDs, titles and JSON
  keys. Paths are even. sorted-btree scans faster and uses less memory, at
  23–27 B per entry.
- **A sorted array** wins every lookup and scan, but each insert moves half
  the array. Inserts took 3.4 µs each at 50,000 entries in a trial run, so
  the benchmark builds it with one sort, and it only suits data built once.

## What the shared pool bought

The first version of `BBTreeMap` gave every node its own small
`Float64Array`. It packed three UTF-16 units per string inline key, and kept
number keys both boxed and inline. The current version shares one array for
the whole map and packs six 8-bit units per string. Number maps keep no boxed
keys at all. Both rows below are measured at 32 keys a node with the counting
search, 1M entries, in the same sweep layout:

| keys | get, first version | get, now | insert, first version | insert, now |
|---|---:|---:|---:|---:|
| u53 | 328 ns | 224 ns | 343 ns | 220 ns |
| uuid | 433 ns | 390 ns | 366 ns | 354 ns |
| titles | 555 ns | 502 ns | 607 ns | 501 ns |
| paths | 1304 ns | 1045 ns | 1144 ns | 936 ns |

The first version's memory figures counted only the V8 heap and missed the
per-node typed arrays outside it, so they are left out. Its raw lines are in
`results/ablation-1m-first-version.jsonl`.

## The measurements

Mean time per operation; lower is better, and the best of each column is in
bold. get: half hits, half misses. scan 100: 100 entries in order.
heap/entry: what the map adds on top of its keys and values. A dash: the map
cannot do it (`Map` keeps no order), or the benchmark skips it (the sorted
array's inserts and deletes past 200,000 entries, and ascending inserts for
string keys). `Map` wins every column it has, so the bold among the ordered
maps is the next figure down.

### 1,000,000 entries, best of three processes

#### u53: random 53-bit integers

| map | get | insert | update | scan 100 | get, 64 a call | delete | insert, ascending | heap/entry |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| BBTreeMap | 202 ns | 216 ns | 199 ns | 1970 ns | 205 ns | 269 ns | **23 ns** | 32 B |
| BTreeMap (order 11, std-like) | 543 ns | 495 ns | 605 ns | 4616 ns | 552 ns | 616 ns | 58 ns | 72 B |
| BTreeMap (order 32) | 368 ns | 393 ns | 421 ns | 2617 ns | 386 ns | 430 ns | 44 ns | 48 B |
| sorted-btree (npm) | 283 ns | 333 ns | 272 ns | 1348 ns | 267 ns | 415 ns | 96 ns | 27 B |
| skip list | 3582 ns | 2115 ns | 3751 ns | 25.3 µs | 3537 ns | 3404 ns | 157 ns | 115 B |
| sorted array | 123 ns | — | 120 ns | **119 ns** | 124 ns | — | — | 16 B |
| Map (hash, unordered) | **79 ns** | **96 ns** | **101 ns** | — | **85 ns** | **98 ns** | 43 ns | 37 B |

#### UUID: random version-4 UUIDs as strings

| map | get | insert | update | scan 100 | get, 64 a call | delete | heap/entry |
|---|---:|---:|---:|---:|---:|---:|---:|
| BBTreeMap | 358 ns | 334 ns | 397 ns | 2064 ns | 364 ns | 432 ns | 51 B |
| BTreeMap (order 11, std-like) | 773 ns | 571 ns | 757 ns | 3139 ns | 751 ns | 777 ns | 56 B |
| BTreeMap (order 32) | 678 ns | 526 ns | 653 ns | 2314 ns | 675 ns | 674 ns | 32 B |
| sorted-btree (npm) | 748 ns | 677 ns | 679 ns | 1878 ns | 777 ns | 926 ns | 27 B |
| skip list | 3120 ns | 2126 ns | 3102 ns | 17.4 µs | 3089 ns | 3035 ns | 99 B |
| sorted array | 455 ns | — | 435 ns | **461 ns** | 432 ns | — | 16 B |
| Map (hash, unordered) | **150 ns** | **144 ns** | **81 ns** | — | **61 ns** | **95 ns** | 21 B |

#### titles: Wikipedia-like article titles

| map | get | insert | update | scan 100 | get, 64 a call | delete | heap/entry |
|---|---:|---:|---:|---:|---:|---:|---:|
| BBTreeMap | 419 ns | 400 ns | 524 ns | 2117 ns | 481 ns | 560 ns | 48 B |
| BTreeMap (order 11, std-like) | 782 ns | 635 ns | 810 ns | 3197 ns | 818 ns | 849 ns | 49 B |
| BTreeMap (order 32) | 710 ns | 528 ns | 589 ns | 2281 ns | 663 ns | 668 ns | 28 B |
| sorted-btree (npm) | 764 ns | 725 ns | 755 ns | 1906 ns | 751 ns | 918 ns | 23 B |
| skip list | 3175 ns | 1939 ns | 3124 ns | 17.9 µs | 3198 ns | 3129 ns | 88 B |
| sorted array | 513 ns | — | 448 ns | **439 ns** | 472 ns | — | 16 B |
| Map (hash, unordered) | **109 ns** | **135 ns** | **72 ns** | — | **55 ns** | **84 ns** | 21 B |

#### json: short identifiers, JSON objects' keys

| map | get | insert | update | scan 100 | get, 64 a call | delete | heap/entry |
|---|---:|---:|---:|---:|---:|---:|---:|
| BBTreeMap | 430 ns | 459 ns | 537 ns | 2249 ns | 463 ns | 595 ns | 52 B |
| BTreeMap (order 11, std-like) | 746 ns | 637 ns | 725 ns | 3057 ns | 697 ns | 773 ns | 56 B |
| BTreeMap (order 32) | 627 ns | 555 ns | 669 ns | 2348 ns | 598 ns | 728 ns | 32 B |
| sorted-btree (npm) | 734 ns | 761 ns | 765 ns | 1858 ns | 729 ns | 965 ns | 27 B |
| skip list | 3254 ns | 2147 ns | 3413 ns | 19.2 µs | 3258 ns | 3279 ns | 99 B |
| sorted array | 347 ns | — | 362 ns | **359 ns** | 350 ns | — | 16 B |
| Map (hash, unordered) | **140 ns** | **132 ns** | **75 ns** | — | **56 ns** | **94 ns** | 21 B |

#### paths: URL-like, long shared prefixes

| map | get | insert | update | scan 100 | get, 64 a call | delete | heap/entry |
|---|---:|---:|---:|---:|---:|---:|---:|
| BBTreeMap | 911 ns | 897 ns | 880 ns | 2604 ns | 935 ns | 973 ns | 52 B |
| BTreeMap (order 11, std-like) | 1002 ns | 799 ns | 973 ns | 3366 ns | 963 ns | 961 ns | 56 B |
| BTreeMap (order 32) | 893 ns | 683 ns | 866 ns | 2527 ns | 926 ns | 919 ns | 32 B |
| sorted-btree (npm) | 966 ns | 946 ns | 981 ns | 2026 ns | 1041 ns | 1096 ns | 27 B |
| skip list | 3139 ns | 2299 ns | 3117 ns | 16.8 µs | 3206 ns | 3107 ns | 99 B |
| sorted array | 688 ns | — | 641 ns | **612 ns** | 669 ns | — | 16 B |
| Map (hash, unordered) | **167 ns** | **158 ns** | **85 ns** | — | **61 ns** | **101 ns** | 21 B |

### 10,000,000 entries, one process

#### u53: random 53-bit integers

| map | get | insert | update | scan 100 | get, 64 a call | delete | insert, ascending | heap/entry |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| BBTreeMap | 551 ns | 520 ns | 623 ns | 3207 ns | 551 ns | 779 ns | **20 ns** | 29 B |
| BTreeMap (order 11, std-like) | 1513 ns | 1451 ns | 1772 ns | 10000 ns | 1552 ns | 1870 ns | 63 ns | 72 B |
| BTreeMap (order 32) | 1066 ns | 1076 ns | 1278 ns | 6630 ns | 1139 ns | 1356 ns | 48 ns | 48 B |
| sorted-btree (npm) | 668 ns | 660 ns | 704 ns | 2672 ns | 678 ns | 1137 ns | 105 ns | 27 B |
| skip list | 7666 ns | 6303 ns | 7985 ns | 42.3 µs | 7776 ns | 7667 ns | 184 ns | 115 B |
| sorted array | 266 ns | — | 258 ns | **257 ns** | 263 ns | — | — | 16 B |
| Map (hash, unordered) | **115 ns** | **190 ns** | **162 ns** | — | **125 ns** | **306 ns** | 171 ns | 55 B |

#### UUID: random version-4 UUIDs as strings

| map | get | insert | update | scan 100 | get, 64 a call | delete | heap/entry |
|---|---:|---:|---:|---:|---:|---:|---:|
| BBTreeMap | 812 ns | 923 ns | 896 ns | 3948 ns | 790 ns | 1011 ns | 48 B |
| BTreeMap (order 11, std-like) | 1913 ns | 1759 ns | 1823 ns | 7859 ns | 1898 ns | 1973 ns | 55 B |
| BTreeMap (order 32) | 1458 ns | 1336 ns | 1380 ns | 4416 ns | 1457 ns | 1535 ns | 32 B |
| sorted-btree (npm) | 1738 ns | 1721 ns | 1685 ns | 3859 ns | 1648 ns | 2037 ns | 27 B |
| skip list | 7466 ns | 6910 ns | 7498 ns | 41.4 µs | 7396 ns | 7550 ns | 99 B |
| sorted array | 951 ns | — | 923 ns | **888 ns** | 941 ns | — | 16 B |
| Map (hash, unordered) | **169 ns** | **337 ns** | **138 ns** | — | **78 ns** | **127 ns** | 39 B |

## BBTreeMap's knobs

The same cells for node sizes of 16 to 128 keys and the three node searches.
`prefix=0` turns prefix skipping off. That row ran before linear search became
the default, so it uses the counting search: compare it with the
`order=32 search=count` row. Classic trees at 11, 32 and 128 keys are the
controls. One process per cell, 1M entries.

#### u53: random 53-bit integers

| map | get | insert | update | scan 100 | get, 64 a call | delete | insert, ascending | heap/entry |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| BBTreeMap order=16 search=count | 308 ns | 241 ns | 285 ns | 2950 ns | 279 ns | 336 ns | 23 ns | 39 B |
| BBTreeMap order=16 search=linear | 266 ns | 238 ns | 268 ns | 2739 ns | 248 ns | 355 ns | 23 ns | 39 B |
| BBTreeMap order=16 search=binary | 367 ns | 352 ns | 366 ns | 2971 ns | 374 ns | 391 ns | 28 ns | 39 B |
| BBTreeMap order=32 search=count | 224 ns | 220 ns | 246 ns | 2023 ns | 238 ns | 272 ns | 24 ns | 32 B |
| BBTreeMap order=32 search=linear | 250 ns | 210 ns | 236 ns | 2039 ns | 206 ns | 286 ns | 23 ns | 32 B |
| BBTreeMap order=32 search=binary | 280 ns | 290 ns | 277 ns | 2107 ns | 266 ns | 339 ns | 24 ns | 32 B |
| BBTreeMap order=64 search=count | 237 ns | 245 ns | 212 ns | 1751 ns | 225 ns | 270 ns | 22 ns | 28 B |
| BBTreeMap order=64 search=linear | **176 ns** | **202 ns** | 173 ns | 1695 ns | **169 ns** | **222 ns** | 22 ns | 28 B |
| BBTreeMap order=64 search=binary | 247 ns | 248 ns | 251 ns | 1719 ns | 255 ns | 274 ns | 22 ns | 28 B |
| BBTreeMap order=128 search=count | 290 ns | 293 ns | 256 ns | 1581 ns | 268 ns | 294 ns | 18 ns | 23 B |
| BBTreeMap order=128 search=linear | 183 ns | 212 ns | **171 ns** | **1516 ns** | 197 ns | 255 ns | 17 ns | 23 B |
| BBTreeMap order=128 search=binary | 219 ns | 264 ns | 206 ns | 1629 ns | 219 ns | 274 ns | **17 ns** | 23 B |
| BBTreeMap prefix=0 | 235 ns | 204 ns | 274 ns | 2123 ns | 236 ns | 286 ns | 23 ns | 32 B |
| BTreeMap (order 32) | 379 ns | 372 ns | 435 ns | 2877 ns | 357 ns | 490 ns | 45 ns | 48 B |
| BTreeMap (order 128) | 269 ns | 391 ns | 297 ns | 2019 ns | 287 ns | 402 ns | 36 ns | 36 B |
| BTreeMap (order 11, std-like) | 552 ns | 521 ns | 625 ns | 4436 ns | 592 ns | 704 ns | 58 ns | 72 B |

#### UUID: random version-4 UUIDs as strings

| map | get | insert | update | scan 100 | get, 64 a call | delete | heap/entry |
|---|---:|---:|---:|---:|---:|---:|---:|
| BBTreeMap order=16 search=count | 622 ns | 581 ns | 653 ns | 2850 ns | 614 ns | 755 ns | 59 B |
| BBTreeMap order=16 search=linear | 595 ns | 556 ns | 667 ns | 2673 ns | 619 ns | 697 ns | 59 B |
| BBTreeMap order=16 search=binary | 669 ns | 609 ns | 712 ns | 2877 ns | 679 ns | 744 ns | 59 B |
| BBTreeMap order=32 search=count | 390 ns | **354 ns** | 415 ns | 2265 ns | 370 ns | 500 ns | 51 B |
| BBTreeMap order=32 search=linear | 354 ns | 363 ns | 393 ns | 2054 ns | 354 ns | **477 ns** | 51 B |
| BBTreeMap order=32 search=binary | 402 ns | 406 ns | 465 ns | 2323 ns | 434 ns | 551 ns | 51 B |
| BBTreeMap order=64 search=count | 423 ns | 484 ns | 468 ns | 1977 ns | 416 ns | 567 ns | 44 B |
| BBTreeMap order=64 search=linear | 392 ns | 481 ns | 431 ns | 1850 ns | 385 ns | 525 ns | 44 B |
| BBTreeMap order=64 search=binary | 413 ns | 493 ns | 426 ns | 2016 ns | 409 ns | 568 ns | 44 B |
| BBTreeMap order=128 search=count | 403 ns | 448 ns | 418 ns | 1948 ns | 380 ns | 591 ns | 37 B |
| BBTreeMap order=128 search=linear | 325 ns | 426 ns | 329 ns | 1736 ns | **300 ns** | 516 ns | 37 B |
| BBTreeMap order=128 search=binary | **321 ns** | 410 ns | **322 ns** | **1727 ns** | 305 ns | 520 ns | 37 B |
| BBTreeMap prefix=0 | 415 ns | 385 ns | 438 ns | 2288 ns | 395 ns | 548 ns | 51 B |
| BTreeMap (order 32) | 710 ns | 536 ns | 647 ns | 2396 ns | 705 ns | 736 ns | 32 B |
| BTreeMap (order 128) | 813 ns | 623 ns | 635 ns | 2114 ns | 878 ns | 845 ns | 20 B |
| BTreeMap (order 11, std-like) | 814 ns | 675 ns | 749 ns | 3275 ns | 737 ns | 767 ns | 56 B |

#### titles: Wikipedia-like article titles

| map | get | insert | update | scan 100 | get, 64 a call | delete | heap/entry |
|---|---:|---:|---:|---:|---:|---:|---:|
| BBTreeMap order=16 search=count | 559 ns | 509 ns | 598 ns | 2683 ns | 557 ns | 699 ns | 54 B |
| BBTreeMap order=16 search=linear | 589 ns | 513 ns | 661 ns | 2713 ns | 609 ns | 753 ns | 54 B |
| BBTreeMap order=16 search=binary | 662 ns | 599 ns | 700 ns | 2679 ns | 664 ns | 728 ns | 54 B |
| BBTreeMap order=32 search=count | 502 ns | 501 ns | 538 ns | 2320 ns | 496 ns | 648 ns | 48 B |
| BBTreeMap order=32 search=linear | 431 ns | 468 ns | 528 ns | 2241 ns | 473 ns | 661 ns | 48 B |
| BBTreeMap order=32 search=binary | 487 ns | 504 ns | 525 ns | 2304 ns | 515 ns | 657 ns | 48 B |
| BBTreeMap order=64 search=count | 474 ns | 497 ns | 494 ns | 2106 ns | 498 ns | **545 ns** | 41 B |
| BBTreeMap order=64 search=linear | **421 ns** | **455 ns** | 457 ns | 2075 ns | **446 ns** | 552 ns | 41 B |
| BBTreeMap order=64 search=binary | 482 ns | 511 ns | 509 ns | 2108 ns | 504 ns | 616 ns | 41 B |
| BBTreeMap order=128 search=count | 503 ns | 555 ns | 547 ns | 2022 ns | 536 ns | 701 ns | 34 B |
| BBTreeMap order=128 search=linear | 425 ns | 477 ns | 446 ns | 1937 ns | 453 ns | 602 ns | 34 B |
| BBTreeMap order=128 search=binary | 500 ns | 591 ns | **433 ns** | **1869 ns** | 459 ns | 640 ns | 34 B |
| BBTreeMap prefix=0 | 786 ns | 592 ns | 724 ns | 2506 ns | 770 ns | 890 ns | 47 B |
| BTreeMap (order 32) | 775 ns | 556 ns | 693 ns | 2376 ns | 712 ns | 725 ns | 28 B |
| BTreeMap (order 128) | 540 ns | 509 ns | 613 ns | 2040 ns | 587 ns | 766 ns | 17 B |
| BTreeMap (order 11, std-like) | 827 ns | 671 ns | 829 ns | 3148 ns | 862 ns | 851 ns | 49 B |

#### paths: URL-like, long shared prefixes

| map | get | insert | update | scan 100 | get, 64 a call | delete | heap/entry |
|---|---:|---:|---:|---:|---:|---:|---:|
| BBTreeMap order=16 search=count | 1241 ns | 1216 ns | 1230 ns | 3283 ns | 1270 ns | 1301 ns | 60 B |
| BBTreeMap order=16 search=linear | 1230 ns | 1137 ns | 1179 ns | 3311 ns | 1196 ns | 1166 ns | 60 B |
| BBTreeMap order=16 search=binary | 1300 ns | 1206 ns | 1276 ns | 3356 ns | 1250 ns | 1273 ns | 60 B |
| BBTreeMap order=32 search=count | 1045 ns | 936 ns | 1008 ns | 2846 ns | 1064 ns | 1058 ns | 52 B |
| BBTreeMap order=32 search=linear | 982 ns | 924 ns | 1004 ns | 3010 ns | 987 ns | **996 ns** | 52 B |
| BBTreeMap order=32 search=binary | 989 ns | 916 ns | 946 ns | 2749 ns | 999 ns | 1093 ns | 52 B |
| BBTreeMap order=64 search=count | 1005 ns | 1022 ns | 947 ns | 2507 ns | 1024 ns | 1065 ns | 44 B |
| BBTreeMap order=64 search=linear | 924 ns | 979 ns | 939 ns | 2420 ns | 918 ns | 1014 ns | 44 B |
| BBTreeMap order=64 search=binary | 975 ns | 1019 ns | 955 ns | 2359 ns | 990 ns | 1064 ns | 44 B |
| BBTreeMap order=128 search=count | 1028 ns | 984 ns | 925 ns | 2421 ns | 958 ns | 1169 ns | 37 B |
| BBTreeMap order=128 search=linear | **829 ns** | 921 ns | **821 ns** | **2234 ns** | **810 ns** | 999 ns | 37 B |
| BBTreeMap order=128 search=binary | 924 ns | 914 ns | 888 ns | 2379 ns | 883 ns | 1132 ns | 37 B |
| BBTreeMap prefix=0 | 2254 ns | 1464 ns | 1664 ns | 3467 ns | 2263 ns | 1514 ns | 51 B |
| BTreeMap (order 32) | 1114 ns | **833 ns** | 1218 ns | 5480 ns | 1161 ns | 1876 ns | 32 B |
| BTreeMap (order 128) | 1119 ns | 1697 ns | 943 ns | 2447 ns | 1042 ns | 1094 ns | 19 B |
| BTreeMap (order 11, std-like) | 1126 ns | 875 ns | 989 ns | 3401 ns | 1068 ns | 1115 ns | 56 B |

## How it was measured

`npm run bench` runs [`bench/run.js`](run.js), which starts
[`bench/cell.js`](cell.js) once per map and key kind, each in a fresh Node
process, so one map's JIT state and garbage do not reach the next. A cell:

1. generates *n* distinct keys and *n*/2 keys that are not in the map
   ([`bench/lib/keys.js`](lib/keys.js), deterministic from a seed);
2. builds the map by *n* inserts in random order, after a warm-up build of
   50,000 that it throws away (insert);
3. times one million lookups, half hits drawn at random and half misses,
   shuffled (get) — the post's "half hits, half misses";
4. the same probes 64 to a `getMany` call (get, 64 a call) — the post's
   batched lookups;
5. one million `set`s of existing keys (update), 100,000 scans of 100 entries
   in order from a random existing key (scan 100), and *n*/2 deletes of
   distinct existing keys, capped at a million (delete);
6. for integer keys, *n* ascending inserts into a new map (insert, ascending);
7. the heap the map adds per entry, from `process.memoryUsage().heapUsed`
   after two forced collections, plus the memory of typed arrays, which V8
   keeps outside its heap (heap/entry). Keys and values are allocated before,
   so the figure is the map's own structure. For `BBTreeMap` it includes the
   shared `Float64Array` at its allocated length, slack from doubling
   included.

Every reported figure is the mean time per operation of one timed loop;
`--repeat 3` keeps the best of three processes per cell.

The key kinds stand in for the post's four:

| kind | what | stands in for |
|---|---|---|
| `u53` | random integers below 2^53, JavaScript's exact integers | u64 |
| `uuid` | random version-4 UUIDs as 36-character strings | UUID, `[u8; 16]` |
| `titles` | Wikipedia-like titles: capitalised pseudo-words, "List of …", "… (…)", 18 characters on average | Wikipedia titles |
| `json` | short camelCase identifiers, a numeric suffix once the pairs run out | JSON keys |
| `paths` | GitHub URLs, `https://github.com/<org>/<repo>/blob/main/<dir>/moduleN.js` | the post's URLs and paths, the case for prefix keys |

Generated strings are flattened (V8 builds concatenations as ropes, which
every comparison would flatten first; keys read from a file or JSON are flat).
`--file` measures keys read from a file, one a line, instead.

The maps:

| map | what |
|---|---|
| `BBTreeMap` | this library's, after bbtree, 32 keys a node |
| `BTreeMap (order 11)` | this library's classic B+-tree with std's node size (B = 6, 11 keys) |
| `BTreeMap (order 32)` | the same with `BBTreeMap`'s node size, to tell node size from the rest |
| `sorted-btree (npm)` | the most used B+-tree on npm, when installed (`npm i --no-save sorted-btree`) |
| `skip list` | a skip list with p = 1/4, as crossbeam's and LevelDB's memtables use, written for the benchmark |
| `sorted array` | two parallel arrays with binary search, `splice` to insert (built in one sort above 200,000 entries, where splicing would take minutes) |
| `Map` | JavaScript's hash table, which keeps no order — the post's HashMap |

## Reproducing

```sh
npm i --no-save sorted-btree                         # optional rival
npm run bench                                        # 1M entries, every map and kind
npm run bench -- --n 10000000 --keys u53,uuid --maps bb,btree11,btree32,sortedbtree,skiplist,sorted,map
npm run bench -- --ablation --keys u53,uuid,titles,paths
npm run bench -- --repeat 3 --json out.jsonl         # keep every cell's line
npm run bench -- --from bench/results/main-1m.jsonl  # these tables, from the kept lines
```

`results/` holds the raw lines behind every table here:

- `main-1m.jsonl` and `main-10m.jsonl` behind the measurements;
- `ablation-1m.jsonl` behind the knobs;
- `ablation-1m-first-version.jsonl`, the same sweep on the first version.

A 10M cell needs a few GB of heap; `run.js` gives each cell 12 GB. The full
1M run with three repeats takes about twenty minutes, and the 10M run about
fifteen.
