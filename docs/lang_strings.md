# Lang / Strings

* **superstring(strings)**: returns a common superstring of *strings* -- a single string that contains every member of the array as a contiguous substring -- whose length is at most twice the shortest possible. Throws a `TypeError` unless *strings* is an array of strings. Empty strings, duplicates and strings contained in another are ignored; an empty input returns `''`, and a single remaining string is returned as it is. Symbols are Unicode code points, so surrogate pairs are never split.

```js
const { superstring } = require('@wizhut_tech/wizjs/lang/strings');

superstring(['cde', 'abc', 'efg']);   // 'abcdefg'
superstring(['aaa', 'aa']);           // 'aaa'
```

## The algorithm

Finding a *shortest* common superstring is NP-hard, so `superstring` uses the
deterministic polynomial-time factor-2 approximation from *A Polynomial-Time
2-Approximation for Shortest Common Superstring* ([openai/math, result 128](https://github.com/openai/math/blob/main/preprints/A-Polynomial-Time-2-Approximation-for-Shortest-Common-Superstring-September-24-2026/paper.pdf),
September 2026). It is not the classical maximum-overlap greedy merge, whose
factor-2 conjecture is open.

1. Every distinct substring of the inputs, including the empty word, is a vertex of a hierarchical graph: an *up* edge appends a letter and costs one, a *down* edge deletes the first letter and costs nothing.
2. For each substring, a count *m(s)* is computed that no common superstring can undercut -- from the counts of its one-letter extensions and from a rule for periodic words. The one-letter counts sum to a lower bound *W* on the optimum, and the counts define a balanced graph with *W* up edges.
3. That graph is split into closed walks, which are regrouped into periodic *layers*. A layer of period *p* costs *p* and is given a further budget of *p*, so the budgets add up to *W*.
4. Closed walks paid from those budgets connect every layer to the empty word: round trips, joins within a period group, links to a matching window on another layer, requests that a longer-period layer fulfils, and a rule that breaks cycles of links at the lexicographically greatest rotation.
5. An Euler tour of the final graph from the empty word spells the answer; its length is the number of up edges, at most *2W*.

Two finishing steps can only shorten the result: added walks that connectivity
turns out not to need are dropped, and leading or trailing characters are
trimmed while every input still occurs.

The graph has one vertex per distinct substring, so time and memory grow
roughly with the square of the total input length. It is meant for inputs of a
few thousand characters, not for genome assembly.
