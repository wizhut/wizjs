// Ordered maps on B+-trees.
//
// BTreeMap is the classic one: sorted keys in every node, binary search, an
// optional comparator. BBTreeMap follows the design of bbtree, Xiangpeng Hao's
// Rust B-tree (https://bbtree.xiangpeng.systems/post/), as far as JavaScript
// lets it:
//
// * Inline keys. Every key has a number that orders as the keys do or ties --
//   a number key is its own; a string's is six code units past the prefix its
//   node's keys share, eight bits each -- and those numbers sit unboxed in one
//   Float64Array the whole map shares, a slice per node. A node is searched
//   over its slice; the string itself is read only where inline keys tie.
//   Number keys are stored nowhere else, so a number map holds no boxed keys.
// * Prefix skipping. A node of strings keeps the prefix its keys share and
//   starts every inline key after it.
// * Node search over the inline keys: linear by default, which in V8 is as
//   fast as bbtree's branch-free count (there is no SIMD to make the count
//   win) and faster than bisecting; both stay available as options.
// * A free list. Freed nodes' slices are reused, so the shared array only
//   grows; an append hint makes ascending inserts skip the descent; splits at
//   either end of a node leave the arriving side small, so ordered runs fill
//   their nodes; a node is underfull only below an eighth of its capacity.
//
// Both maps keep values in the leaves only, link the leaves for in-order scans
// and offer the same Map-like API.

const { isNil } = require('./checks.js');


const BB_DEFAULT_ORDER = 32;
const BTREE_DEFAULT_ORDER = 32;


function filled(n) {
    // A packed array of n undefineds (new Array(n) would be holey).
    const out = [];

    for (let i = 0; i < n; i++) {
        out.push(undefined);
    }

    return out;
}


function readOrder(options, fallback) {
    const order = isNil(options) || isNil(options.order) ? fallback : options.order;

    if (!Number.isInteger(order) || order < 4) {
        throw new RangeError('order must be an integer of at least 4');
    }

    return order;
}


function splitArgs(iterable, options) {
    // new X(options) is allowed as well as new X(entries, options).
    if (!isNil(iterable) && typeof iterable[Symbol.iterator] !== 'function') {
        if (!isNil(options)) {
            throw new TypeError('the first argument must be iterable when options are given');
        }
        return [null, iterable];
    }

    return [isNil(iterable) ? null : iterable, isNil(options) ? null : options];
}


// ---------------------------------------------------------------------------
// Inline keys and node search for BBTreeMap.

function packString(s, p) {
    // The six code units from p on, eight bits each, as one number below
    // 2^48. A unit of 255 or more is written as 255 and ends the window, and
    // the end of the string reads as zeros, so two strings that share their
    // first p units order as their numbers do, unless the numbers tie.
    let v = 0;
    let i = 0;

    for (; i < 6; i++) {
        const c = s.charCodeAt(p + i);

        if (!(c < 255)) {
            if (c >= 255) {
                // NaN (past the end) fails this test and pads with zeros.
                v = v * 256 + 255;
                i++;
            }
            break;
        }

        v = v * 256 + c;
    }

    for (; i < 6; i++) {
        v *= 256;
    }

    return v;
}


function flatCopy(s) {
    // A slice of 13 units or more is a view into its parent string, one
    // pointer further from the bytes; a node's prefix is read on every visit,
    // so it is copied into a string of its own.
    return s.length < 13 ? s : JSON.parse(JSON.stringify(s));
}


function commonPrefix(a, b) {
    const n = Math.min(a.length, b.length);
    let i = 0;

    while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) {
        i++;
    }

    return i;
}


function numberInline(k) {
    // -0 and 0 are one key; store it as 0.
    return k + 0;
}


// Three ways to count the inline keys below t in a node's sorted slice.

function countBelow(pool, base, len, t) {
    const end = base + len;
    let c = 0;

    for (let i = base; i < end; i++) {
        c += (pool[i] < t) | 0;
    }

    return c;
}


function scanBelow(pool, base, len, t) {
    const end = base + len;
    let i = base;

    while (i < end && pool[i] < t) {
        i++;
    }

    return i - base;
}


function bisectBelow(pool, base, len, t) {
    let lo = base;
    let hi = base + len;

    while (lo < hi) {
        const m = (lo + hi) >>> 1;

        if (pool[m] < t) {
            lo = m + 1;
        } else {
            hi = m;
        }
    }

    return lo - base;
}


const SEARCHES = { count: countBelow, linear: scanBelow, binary: bisectBelow };


// ---------------------------------------------------------------------------
// BBTreeMap

class BBNode {
    constructor(cap, leaf, base, withKeys) {
        this.leaf = leaf;
        this.len = 0;
        this.base = base;
        this.prefixLen = 0;
        this.prefix = '';
        this.keys = withKeys ? filled(cap + 1) : null;
        this.vals = leaf ? filled(cap + 1) : null;
        this.children = leaf ? null : filled(cap + 2);
        this.next = null;
    }
}


class BBTreeMap {
    constructor(iterable, options) {
        const [entries, opts] = splitArgs(iterable, options);

        this._cap = readOrder(opts, BB_DEFAULT_ORDER);
        this._min = Math.max(this._cap >> 3, 2);
        this._small = Math.min(this._min * 2, this._cap >> 1);
        this._stride = this._cap + 1;

        const search = isNil(opts) || isNil(opts.search) ? 'linear' : opts.search;

        if (!Object.prototype.hasOwnProperty.call(SEARCHES, search)) {
            throw new TypeError("search must be 'count', 'linear' or 'binary'");
        }

        this._below = SEARCHES[search];
        this._usePrefix = isNil(opts) || opts.prefix !== false;

        const keys = isNil(opts) || isNil(opts.keys) ? 'auto' : opts.keys;

        if (keys !== 'auto' && keys !== 'string' && keys !== 'number') {
            throw new TypeError("keys must be 'string', 'number' or 'auto'");
        }

        this._kind = keys === 'auto' ? null : keys;
        this._exact = keys === 'number';
        this._inline = keys === 'number' ? numberInline : packString;

        this._stack = [];
        this._index = new Int32Array(64);
        this._reset();

        if (entries !== null) {
            for (const [k, v] of entries) {
                this.set(k, v);
            }
        }
    }

    get size() {
        return this._size;
    }

    get keyKind() {
        return this._kind === null ? 'auto' : this._kind;
    }

    get order() {
        return this._cap;
    }

    // -- reading

    get(key) {
        if (this._exact) {
            if (typeof key !== 'number') {
                return undefined;
            }

            const pool = this._pool;
            const below = this._below;
            let node = this._root;

            for (;;) {
                const len = node.len;
                const base = node.base;
                const i = below(pool, base, len, key);

                if (node.leaf) {
                    return i < len && pool[base + i] === key ? node.vals[i] : undefined;
                }

                node = node.children[i < len && pool[base + i] === key ? i + 1 : i];
            }
        }

        if (this._kind === null || typeof key !== 'string') {
            return undefined;
        }

        const pool = this._pool;
        const below = this._below;
        let node = this._root;

        for (;;) {
            const len = node.len;
            let p = 0;

            if (node.prefixLen !== 0) {
                if (!key.startsWith(node.prefix)) {
                    if (node.leaf) {
                        return undefined;
                    }
                    node = node.children[key < node.prefix ? 0 : len];
                    continue;
                }
                p = node.prefixLen;
            }

            const base = node.base;
            const t = packString(key, p);
            let lo = below(pool, base, len, t);

            // The inline keys equal to t, lo..hi, are the only full keys read.
            let hi = lo;

            while (hi < len && pool[base + hi] === t) {
                hi++;
            }

            const keys = node.keys;

            if (node.leaf) {
                while (lo < hi) {
                    const m = (lo + hi) >>> 1;
                    const k = keys[m];

                    if (k === key) {
                        return node.vals[m];
                    }

                    if (k < key) {
                        lo = m + 1;
                    } else {
                        hi = m;
                    }
                }

                return undefined;
            }

            while (lo < hi) {
                const m = (lo + hi) >>> 1;

                if (keys[m] <= key) {
                    lo = m + 1;
                } else {
                    hi = m;
                }
            }

            node = node.children[lo];
        }
    }

    has(key) {
        if (!this._accepts(key)) {
            return false;
        }

        let node = this._root;

        while (!node.leaf) {
            node = node.children[this._childIndex(node, key)];
        }

        return (this._leafPos(node, key) & 1) === 1;
    }

    getMany(keys) {
        const out = new Array(keys.length);

        for (let i = 0; i < keys.length; i++) {
            out[i] = this.get(keys[i]);
        }

        return out;
    }

    first() {
        let node = this._root;

        while (!node.leaf) {
            node = node.children[0];
        }

        return node.len === 0 ? undefined : [this._key(node, 0), node.vals[0]];
    }

    last() {
        const node = this._last;

        return node.len === 0 ? undefined : [this._key(node, node.len - 1), node.vals[node.len - 1]];
    }

    // -- writing

    set(key, value) {
        if (this._kind === null) {
            this._adopt(key);
        } else if (!this._accepts(key)) {
            throw new TypeError(`keys of this map are ${this._kind}s`);
        }

        if (this._exact) {
            key = numberInline(key);
        }

        const cap = this._cap;
        const last = this._last;

        // Append hint: an ascending insert goes straight to the last leaf.
        if (last.len !== 0 && last.len < cap && key > this._key(last, last.len - 1)) {
            this._fitPrefix(last, key);
            this._placeKey(last, last.len, key);
            last.vals[last.len] = value;
            last.len++;
            this._size++;
            return this;
        }

        const stack = this._stack;
        const index = this._index;
        let node = this._root;
        let depth = 0;

        while (!node.leaf) {
            const i = this._childIndex(node, key);
            stack[depth] = node;
            index[depth] = i;
            depth++;
            node = node.children[i];
        }

        const r = this._leafPos(node, key);
        let pos = r >> 1;

        if ((r & 1) === 1) {
            node.vals[pos] = value;
            return this;
        }

        this._fitPrefix(node, key);

        const keys = node.keys;
        const vals = node.vals;
        const pool = this._pool;
        const base = node.base;

        for (let i = node.len; i > pos; i--) {
            vals[i] = vals[i - 1];
            pool[base + i] = pool[base + i - 1];
        }

        if (keys !== null) {
            for (let i = node.len; i > pos; i--) {
                keys[i] = keys[i - 1];
            }
        }

        this._placeKey(node, pos, key);
        vals[pos] = value;
        node.len++;
        this._size++;

        if (node.len <= cap) {
            return this;
        }

        let right = this._splitLeaf(node, pos);
        let sep = this._key(right, 0);

        for (;;) {
            if (depth === 0) {
                const root = this._alloc(false);
                root.children[0] = node;
                root.children[1] = right;
                root.len = 1;

                if (root.keys !== null) {
                    root.keys[0] = sep;
                }

                this._pool[root.base] = this._inline(sep, 0);
                this._refit(root);
                this._root = root;
                return this;
            }

            depth--;
            const parent = stack[depth];
            pos = index[depth];
            this._insertSep(parent, pos, sep, right);

            if (parent.len <= cap) {
                return this;
            }

            node = parent;
            right = this._splitInternal(parent, pos);
            sep = this._carry;
            this._carry = undefined;
        }
    }

    setMany(entries) {
        for (const [k, v] of entries) {
            this.set(k, v);
        }

        return this;
    }

    delete(key) {
        if (!this._accepts(key)) {
            return false;
        }

        const stack = this._stack;
        const index = this._index;
        let node = this._root;
        let depth = 0;

        while (!node.leaf) {
            const i = this._childIndex(node, key);
            stack[depth] = node;
            index[depth] = i;
            depth++;
            node = node.children[i];
        }

        const r = this._leafPos(node, key);

        if ((r & 1) === 0) {
            return false;
        }

        this._removeAt(node, r >> 1);
        this._size--;

        while (depth > 0 && node.len < this._min) {
            depth--;
            const parent = stack[depth];
            const i = index[depth];
            const left = i > 0 ? parent.children[i - 1] : null;
            const right = i < parent.len ? parent.children[i + 1] : null;
            const extra = node.leaf ? 0 : 1;

            if (left !== null && left.len + node.len + extra <= this._cap) {
                this._merge(left, node, this._key(parent, i - 1));
                this._removeSep(parent, i - 1);
            } else if (right !== null && node.len + right.len + extra <= this._cap) {
                this._merge(node, right, this._key(parent, i));
                this._removeSep(parent, i);
            } else if (left !== null && (right === null || left.len >= right.len)) {
                this._stealFromLeft(parent, i, left, node);
                break;
            } else {
                this._stealFromRight(parent, i, node, right);
                break;
            }

            node = parent;
        }

        if (!this._root.leaf && this._root.len === 0) {
            const old = this._root;
            this._root = old.children[0];
            this._release(old);
        }

        return true;
    }

    clear() {
        this._reset();
    }

    // -- iteration

    *entries() {
        let node = this._leftmost();

        while (node !== null) {
            const keys = node.keys;

            for (let i = 0; i < node.len; i++) {
                yield [keys === null ? this._pool[node.base + i] : keys[i], node.vals[i]];
            }
            node = node.next;
        }
    }

    *keys() {
        for (const [k] of this.entries()) {
            yield k;
        }
    }

    *values() {
        for (const [, v] of this.entries()) {
            yield v;
        }
    }

    [Symbol.iterator]() {
        return this.entries();
    }

    *range(lo, hi) {
        // Entries with lo <= key < hi, in order; either bound may be undefined.
        let node;
        let i;

        if (lo === undefined) {
            node = this._leftmost();
            i = 0;
        } else {
            if (!this._accepts(lo)) {
                return;
            }

            node = this._root;

            while (!node.leaf) {
                node = node.children[this._childIndex(node, lo)];
            }
            i = this._leafPos(node, lo) >> 1;
        }

        while (node !== null) {
            for (; i < node.len; i++) {
                const k = this._key(node, i);

                if (hi !== undefined && !(k < hi)) {
                    return;
                }
                yield [k, node.vals[i]];
            }
            node = node.next;
            i = 0;
        }
    }

    forEach(fn, thisArg) {
        let node = this._leftmost();

        while (node !== null) {
            const keys = node.keys;

            for (let i = 0; i < node.len; i++) {
                fn.call(thisArg, node.vals[i], keys === null ? this._pool[node.base + i] : keys[i], this);
            }
            node = node.next;
        }
    }

    // -- internals: the pool

    _reset() {
        this._pool = new Float64Array(this._stride * 8);
        this._top = 0;
        this._free = [];
        this._root = this._alloc(true);
        this._last = this._root;
        this._size = 0;
    }

    _alloc(leaf) {
        let base;

        if (this._free.length !== 0) {
            base = this._free.pop();
        } else {
            base = this._top;
            this._top += this._stride;

            if (this._top > this._pool.length) {
                const grown = new Float64Array(this._pool.length * 2);
                grown.set(this._pool);
                this._pool = grown;
            }
        }

        return new BBNode(this._cap, leaf, base, !this._exact);
    }

    _release(node) {
        this._free.push(node.base);
    }

    // -- internals: keys

    _accepts(key) {
        if (this._kind === null) {
            return false;
        }

        return this._exact ? typeof key === 'number' && key === key : typeof key === 'string';
    }

    _adopt(key) {
        // The first key of an 'auto' map decides its kind; the map is empty.
        if (typeof key === 'string') {
            this._kind = 'string';
        } else if (typeof key === 'number' && key === key) {
            this._kind = 'number';
            this._exact = true;
            this._inline = numberInline;
            this._root.keys = null;
        } else {
            throw new TypeError('keys must be strings or finite numbers');
        }
    }

    _key(node, i) {
        return node.keys === null ? this._pool[node.base + i] : node.keys[i];
    }

    _leftmost() {
        let node = this._root;

        while (!node.leaf) {
            node = node.children[0];
        }

        return node;
    }

    _childIndex(node, key) {
        // The child to follow: the number of separators <= key.
        const len = node.len;
        const pool = this._pool;
        const base = node.base;

        if (this._exact) {
            const i = this._below(pool, base, len, key);
            return i < len && pool[base + i] === key ? i + 1 : i;
        }

        let p = 0;

        if (node.prefixLen !== 0) {
            if (!key.startsWith(node.prefix)) {
                return key < node.prefix ? 0 : len;
            }
            p = node.prefixLen;
        }

        const t = packString(key, p);
        const keys = node.keys;
        let lo = this._below(pool, base, len, t);
        let hi = lo;

        while (hi < len && pool[base + hi] === t) {
            hi++;
        }

        while (lo < hi) {
            const m = (lo + hi) >>> 1;

            if (keys[m] <= key) {
                lo = m + 1;
            } else {
                hi = m;
            }
        }

        return lo;
    }

    _leafPos(node, key) {
        // pos * 2 + found, pos being the lower bound of key in the leaf.
        const len = node.len;
        const pool = this._pool;
        const base = node.base;

        if (this._exact) {
            const i = this._below(pool, base, len, key);
            return i * 2 + (i < len && pool[base + i] === key ? 1 : 0);
        }

        let p = 0;

        if (node.prefixLen !== 0) {
            if (!key.startsWith(node.prefix)) {
                return (key < node.prefix ? 0 : len) * 2;
            }
            p = node.prefixLen;
        }

        const t = packString(key, p);
        let lo = this._below(pool, base, len, t);

        if (lo === len || pool[base + lo] !== t) {
            return lo * 2;
        }

        const keys = node.keys;
        let hi = lo + 1;

        while (hi < len && pool[base + hi] === t) {
            hi++;
        }

        while (lo < hi) {
            const m = (lo + hi) >>> 1;

            if (keys[m] < key) {
                lo = m + 1;
            } else {
                hi = m;
            }
        }

        return lo * 2 + (lo < len && keys[lo] === key ? 1 : 0);
    }

    _fitPrefix(node, key) {
        // Shrink the node's prefix to one the key shares, before the key
        // goes in (and before any shift, so that every slot is recomputed).
        if (node.prefixLen !== 0 && !key.startsWith(node.prefix)) {
            this._setPrefix(node, commonPrefix(node.prefix, key), node.prefix);
        }
    }

    _placeKey(node, i, key) {
        // Store key at slot i with its inline key; the prefix must fit it.
        if (node.keys !== null) {
            node.keys[i] = key;
        }

        this._pool[node.base + i] = this._inline(key, node.prefixLen);
    }

    _setPrefix(node, p, source) {
        // Only string maps have prefixes; source starts with the new prefix.
        node.prefixLen = p;
        node.prefix = p === 0 ? '' : flatCopy(source.slice(0, p));

        const keys = node.keys;
        const pool = this._pool;
        const base = node.base;

        for (let i = 0; i < node.len; i++) {
            pool[base + i] = packString(keys[i], p);
        }
    }

    _refit(node) {
        // The longest prefix the node's keys share, and every inline key.
        if (this._exact) {
            return;
        }

        if (this._usePrefix && node.len > 0) {
            this._setPrefix(node, commonPrefix(node.keys[0], node.keys[node.len - 1]), node.keys[0]);
        } else {
            this._setPrefix(node, 0, '');
        }
    }

    _trimPrefix(node) {
        // After a split took keys out of a node: adopt a prefix that grew.
        if (!this._usePrefix || this._exact || node.len === 0) {
            return;
        }

        const p = commonPrefix(node.keys[0], node.keys[node.len - 1]);

        if (p !== node.prefixLen) {
            this._setPrefix(node, p, node.keys[0]);
        }
    }

    // -- internals: structure

    _splitPoint(n, pos) {
        // Where to cut n keys after an insert at pos: an insert at either
        // end leaves the arriving side small, so runs of ascending (or
        // descending) keys fill nodes instead of halving them.
        if (pos === n - 1) {
            return n - this._small;
        }

        if (pos === 0) {
            return this._small;
        }

        return n >> 1;
    }

    _splitLeaf(node, pos) {
        const n = node.len;
        const m = this._splitPoint(n, pos);
        const right = this._alloc(true);
        const pool = this._pool;
        const from = node.base;
        const to = right.base;

        for (let i = m; i < n; i++) {
            right.vals[i - m] = node.vals[i];
            pool[to + i - m] = pool[from + i];
            node.vals[i] = undefined;
        }

        if (node.keys !== null) {
            for (let i = m; i < n; i++) {
                right.keys[i - m] = node.keys[i];
                node.keys[i] = undefined;
            }
        }

        right.len = n - m;
        right.prefixLen = node.prefixLen;
        right.prefix = node.prefix;
        node.len = m;
        right.next = node.next;
        node.next = right;

        if (this._last === node) {
            this._last = right;
        }

        this._trimPrefix(node);
        this._trimPrefix(right);
        return right;
    }

    _splitInternal(node, pos) {
        // Cuts n keys at m: key m moves up (this._carry), the right node
        // takes keys m+1.. and children m+1..
        const n = node.len;
        const m = this._splitPoint(n, pos);
        const right = this._alloc(false);
        const pool = this._pool;
        const from = node.base;
        const to = right.base;

        this._carry = this._key(node, m);

        for (let i = m + 1; i < n; i++) {
            pool[to + i - m - 1] = pool[from + i];
            right.children[i - m - 1] = node.children[i];
            node.children[i] = undefined;
        }

        right.children[n - m - 1] = node.children[n];
        node.children[n] = undefined;

        if (node.keys !== null) {
            for (let i = m + 1; i < n; i++) {
                right.keys[i - m - 1] = node.keys[i];
                node.keys[i] = undefined;
            }
            node.keys[m] = undefined;
        }

        right.len = n - m - 1;
        right.prefixLen = node.prefixLen;
        right.prefix = node.prefix;
        node.len = m;
        this._trimPrefix(node);
        this._trimPrefix(right);
        return right;
    }

    _insertSep(parent, i, sep, right) {
        // Separator sep at i, child right at i+1.
        this._fitPrefix(parent, sep);

        const keys = parent.keys;
        const pool = this._pool;
        const base = parent.base;
        const children = parent.children;

        for (let j = parent.len; j > i; j--) {
            pool[base + j] = pool[base + j - 1];
            children[j + 1] = children[j];
        }

        if (keys !== null) {
            for (let j = parent.len; j > i; j--) {
                keys[j] = keys[j - 1];
            }
        }

        children[i + 1] = right;
        this._placeKey(parent, i, sep);
        parent.len++;
    }

    _removeSep(parent, i) {
        const keys = parent.keys;
        const pool = this._pool;
        const base = parent.base;
        const children = parent.children;
        const n = parent.len;

        for (let j = i; j < n - 1; j++) {
            pool[base + j] = pool[base + j + 1];
            children[j + 1] = children[j + 2];
        }

        if (keys !== null) {
            for (let j = i; j < n - 1; j++) {
                keys[j] = keys[j + 1];
            }
            keys[n - 1] = undefined;
        }

        children[n] = undefined;
        parent.len = n - 1;
    }

    _removeAt(node, pos) {
        const keys = node.keys;
        const vals = node.vals;
        const pool = this._pool;
        const base = node.base;
        const n = node.len;

        for (let j = pos; j < n - 1; j++) {
            vals[j] = vals[j + 1];
            pool[base + j] = pool[base + j + 1];
        }

        if (keys !== null) {
            for (let j = pos; j < n - 1; j++) {
                keys[j] = keys[j + 1];
            }
            keys[n - 1] = undefined;
        }

        vals[n - 1] = undefined;
        node.len = n - 1;
    }

    _merge(left, right, sep) {
        // right (and, between internal nodes, sep) joins left; right dies.
        // The slots are copied as they are and left is refitted after.
        const pool = this._pool;
        const to = left.base;
        const from = right.base;
        let n = left.len;

        if (left.leaf) {
            for (let i = 0; i < right.len; i++) {
                left.vals[n + i] = right.vals[i];
                pool[to + n + i] = pool[from + i];
            }

            if (left.keys !== null) {
                for (let i = 0; i < right.len; i++) {
                    left.keys[n + i] = right.keys[i];
                }
            }

            left.len = n + right.len;
            left.next = right.next;
        } else {
            if (left.keys !== null) {
                left.keys[n] = sep;
            }

            pool[to + n] = this._inline(sep, 0);
            left.children[n + 1] = right.children[0];
            n++;

            for (let i = 0; i < right.len; i++) {
                pool[to + n + i] = pool[from + i];
                left.children[n + i + 1] = right.children[i + 1];
            }

            if (left.keys !== null) {
                for (let i = 0; i < right.len; i++) {
                    left.keys[n + i] = right.keys[i];
                }
            }

            left.len = n + right.len;
        }

        if (this._last === right) {
            this._last = left;
        }

        this._release(right);
        this._refit(left);
    }

    _stealFromLeft(parent, i, left, node) {
        const pool = this._pool;
        const base = node.base;
        const lb = left.base;
        const n = node.len;
        const ln = left.len;

        if (node.leaf) {
            for (let j = n; j > 0; j--) {
                node.vals[j] = node.vals[j - 1];
                pool[base + j] = pool[base + j - 1];
            }

            node.vals[0] = left.vals[ln - 1];
            pool[base] = pool[lb + ln - 1];
            left.vals[ln - 1] = undefined;

            if (node.keys !== null) {
                for (let j = n; j > 0; j--) {
                    node.keys[j] = node.keys[j - 1];
                }
                node.keys[0] = left.keys[ln - 1];
                left.keys[ln - 1] = undefined;
            }

            left.len = ln - 1;
            node.len = n + 1;

            const sep = this._key(node, 0);
            this._fitPrefix(parent, sep);
            this._placeKey(parent, i - 1, sep);
        } else {
            for (let j = n; j > 0; j--) {
                pool[base + j] = pool[base + j - 1];
                node.children[j + 1] = node.children[j];
            }

            node.children[1] = node.children[0];
            node.children[0] = left.children[ln];
            left.children[ln] = undefined;

            const down = this._key(parent, i - 1);
            const up = this._key(left, ln - 1);

            if (node.keys !== null) {
                for (let j = n; j > 0; j--) {
                    node.keys[j] = node.keys[j - 1];
                }
                node.keys[0] = down;
                left.keys[ln - 1] = undefined;
            }

            pool[base] = this._inline(down, 0);
            left.len = ln - 1;
            node.len = n + 1;
            this._fitPrefix(parent, up);
            this._placeKey(parent, i - 1, up);
        }

        this._refit(node);
        this._refit(left);
    }

    _stealFromRight(parent, i, node, right) {
        const n = node.len;
        const base = node.base;

        if (node.leaf) {
            node.vals[n] = right.vals[0];

            if (node.keys !== null) {
                node.keys[n] = right.keys[0];
            }

            this._pool[base + n] = this._pool[right.base];
            node.len = n + 1;
            this._removeAt(right, 0);

            const sep = this._key(right, 0);
            this._fitPrefix(parent, sep);
            this._placeKey(parent, i, sep);
        } else {
            const down = this._key(parent, i);
            const up = this._key(right, 0);

            if (node.keys !== null) {
                node.keys[n] = down;
            }

            this._pool[base + n] = this._inline(down, 0);
            node.children[n + 1] = right.children[0];
            node.len = n + 1;

            const pool = this._pool;
            const rb = right.base;
            const rn = right.len;

            for (let j = 0; j < rn - 1; j++) {
                pool[rb + j] = pool[rb + j + 1];
                right.children[j] = right.children[j + 1];
            }

            right.children[rn - 1] = right.children[rn];
            right.children[rn] = undefined;

            if (right.keys !== null) {
                for (let j = 0; j < rn - 1; j++) {
                    right.keys[j] = right.keys[j + 1];
                }
                right.keys[rn - 1] = undefined;
            }

            right.len = rn - 1;
            this._fitPrefix(parent, up);
            this._placeKey(parent, i, up);
        }

        this._refit(node);
        this._refit(right);
    }
}


// ---------------------------------------------------------------------------
// BTreeMap: the classic B+-tree, binary search in every node, any key type
// with a comparator.

class BNode {
    constructor(cap, leaf) {
        this.leaf = leaf;
        this.len = 0;
        this.keys = filled(cap + 1);
        this.vals = leaf ? filled(cap + 1) : null;
        this.children = leaf ? null : filled(cap + 2);
        this.next = null;
    }
}


function lowerBoundLt(keys, len, key) {
    let lo = 0;
    let hi = len;

    while (lo < hi) {
        const m = (lo + hi) >>> 1;

        if (keys[m] < key) {
            lo = m + 1;
        } else {
            hi = m;
        }
    }

    return lo;
}


function upperBoundLt(keys, len, key) {
    let lo = 0;
    let hi = len;

    while (lo < hi) {
        const m = (lo + hi) >>> 1;

        if (keys[m] <= key) {
            lo = m + 1;
        } else {
            hi = m;
        }
    }

    return lo;
}


class BTreeMap {
    constructor(iterable, options) {
        const [entries, opts] = splitArgs(iterable, options);

        this._cap = readOrder(opts, BTREE_DEFAULT_ORDER);
        this._min = this._cap >> 1;
        this._cmp = isNil(opts) || isNil(opts.compare) ? null : opts.compare;

        if (this._cmp !== null && typeof this._cmp !== 'function') {
            throw new TypeError('compare must be a function');
        }

        this._root = new BNode(this._cap, true);
        this._size = 0;
        this._stack = [];
        this._index = new Int32Array(64);

        if (entries !== null) {
            for (const [k, v] of entries) {
                this.set(k, v);
            }
        }
    }

    get size() {
        return this._size;
    }

    get order() {
        return this._cap;
    }

    // -- reading

    get(key) {
        let node = this._root;

        if (this._cmp === null) {
            while (!node.leaf) {
                node = node.children[upperBoundLt(node.keys, node.len, key)];
            }

            const i = lowerBoundLt(node.keys, node.len, key);
            return i < node.len && node.keys[i] === key ? node.vals[i] : undefined;
        }

        const cmp = this._cmp;

        while (!node.leaf) {
            node = node.children[this._upper(node, key)];
        }

        const i = this._lower(node, key);
        return i < node.len && cmp(node.keys[i], key) === 0 ? node.vals[i] : undefined;
    }

    has(key) {
        const node = this._leaf(key);
        const i = this._lower(node, key);
        return i < node.len && this._equal(node.keys[i], key);
    }

    getMany(keys) {
        const out = new Array(keys.length);

        for (let i = 0; i < keys.length; i++) {
            out[i] = this.get(keys[i]);
        }

        return out;
    }

    first() {
        let node = this._root;

        while (!node.leaf) {
            node = node.children[0];
        }

        return node.len === 0 ? undefined : [node.keys[0], node.vals[0]];
    }

    last() {
        let node = this._root;

        while (!node.leaf) {
            node = node.children[node.len];
        }

        return node.len === 0 ? undefined : [node.keys[node.len - 1], node.vals[node.len - 1]];
    }

    // -- writing

    set(key, value) {
        if (this._cmp === null && !(typeof key === 'string' || (typeof key === 'number' && key === key))) {
            throw new TypeError('keys must be strings or finite numbers unless a comparator is given');
        }

        const cap = this._cap;
        const stack = this._stack;
        const index = this._index;
        let node = this._root;
        let depth = 0;

        while (!node.leaf) {
            const i = this._upper(node, key);
            stack[depth] = node;
            index[depth] = i;
            depth++;
            node = node.children[i];
        }

        let pos = this._lower(node, key);

        if (pos < node.len && this._equal(node.keys[pos], key)) {
            node.vals[pos] = value;
            return this;
        }

        const keys = node.keys;
        const vals = node.vals;

        for (let i = node.len; i > pos; i--) {
            keys[i] = keys[i - 1];
            vals[i] = vals[i - 1];
        }

        keys[pos] = key;
        vals[pos] = value;
        node.len++;
        this._size++;

        if (node.len <= cap) {
            return this;
        }

        let right = this._splitLeaf(node);
        let sep = right.keys[0];

        for (;;) {
            if (depth === 0) {
                const root = new BNode(cap, false);
                root.keys[0] = sep;
                root.children[0] = node;
                root.children[1] = right;
                root.len = 1;
                this._root = root;
                return this;
            }

            depth--;
            const parent = stack[depth];
            pos = index[depth];

            for (let j = parent.len; j > pos; j--) {
                parent.keys[j] = parent.keys[j - 1];
                parent.children[j + 1] = parent.children[j];
            }

            parent.keys[pos] = sep;
            parent.children[pos + 1] = right;
            parent.len++;

            if (parent.len <= cap) {
                return this;
            }

            node = parent;
            right = this._splitInternal(parent);
            sep = this._carry;
            this._carry = undefined;
        }
    }

    setMany(entries) {
        for (const [k, v] of entries) {
            this.set(k, v);
        }

        return this;
    }

    delete(key) {
        const stack = this._stack;
        const index = this._index;
        let node = this._root;
        let depth = 0;

        while (!node.leaf) {
            const i = this._upper(node, key);
            stack[depth] = node;
            index[depth] = i;
            depth++;
            node = node.children[i];
        }

        const pos = this._lower(node, key);

        if (pos >= node.len || !this._equal(node.keys[pos], key)) {
            return false;
        }

        for (let j = pos; j < node.len - 1; j++) {
            node.keys[j] = node.keys[j + 1];
            node.vals[j] = node.vals[j + 1];
        }

        node.keys[node.len - 1] = undefined;
        node.vals[node.len - 1] = undefined;
        node.len--;
        this._size--;

        while (depth > 0 && node.len < this._min) {
            depth--;
            const parent = stack[depth];
            const i = index[depth];
            const left = i > 0 ? parent.children[i - 1] : null;
            const right = i < parent.len ? parent.children[i + 1] : null;
            const extra = node.leaf ? 0 : 1;

            if (left !== null && left.len + node.len + extra <= this._cap) {
                this._merge(left, node, parent.keys[i - 1]);
                this._removeSep(parent, i - 1);
            } else if (right !== null && node.len + right.len + extra <= this._cap) {
                this._merge(node, right, parent.keys[i]);
                this._removeSep(parent, i);
            } else if (left !== null && (right === null || left.len >= right.len)) {
                this._stealFromLeft(parent, i, left, node);
                break;
            } else {
                this._stealFromRight(parent, i, node, right);
                break;
            }

            node = parent;
        }

        if (!this._root.leaf && this._root.len === 0) {
            this._root = this._root.children[0];
        }

        return true;
    }

    clear() {
        this._root = new BNode(this._cap, true);
        this._size = 0;
    }

    // -- iteration

    *entries() {
        let node = this._root;

        while (!node.leaf) {
            node = node.children[0];
        }

        while (node !== null) {
            for (let i = 0; i < node.len; i++) {
                yield [node.keys[i], node.vals[i]];
            }
            node = node.next;
        }
    }

    *keys() {
        for (const [k] of this.entries()) {
            yield k;
        }
    }

    *values() {
        for (const [, v] of this.entries()) {
            yield v;
        }
    }

    [Symbol.iterator]() {
        return this.entries();
    }

    *range(lo, hi) {
        let node;
        let i;

        if (lo === undefined) {
            node = this._root;

            while (!node.leaf) {
                node = node.children[0];
            }
            i = 0;
        } else {
            node = this._leaf(lo);
            i = this._lower(node, lo);
        }

        while (node !== null) {
            for (; i < node.len; i++) {
                const k = node.keys[i];

                if (hi !== undefined && !this._less(k, hi)) {
                    return;
                }
                yield [k, node.vals[i]];
            }
            node = node.next;
            i = 0;
        }
    }

    forEach(fn, thisArg) {
        let node = this._root;

        while (!node.leaf) {
            node = node.children[0];
        }

        while (node !== null) {
            for (let i = 0; i < node.len; i++) {
                fn.call(thisArg, node.vals[i], node.keys[i], this);
            }
            node = node.next;
        }
    }

    // -- internals

    _less(a, b) {
        return this._cmp === null ? a < b : this._cmp(a, b) < 0;
    }

    _equal(a, b) {
        return this._cmp === null ? a === b : this._cmp(a, b) === 0;
    }

    _leaf(key) {
        let node = this._root;

        while (!node.leaf) {
            node = node.children[this._upper(node, key)];
        }

        return node;
    }

    _lower(node, key) {
        if (this._cmp === null) {
            return lowerBoundLt(node.keys, node.len, key);
        }

        const cmp = this._cmp;
        const keys = node.keys;
        let lo = 0;
        let hi = node.len;

        while (lo < hi) {
            const m = (lo + hi) >>> 1;

            if (cmp(keys[m], key) < 0) {
                lo = m + 1;
            } else {
                hi = m;
            }
        }

        return lo;
    }

    _upper(node, key) {
        if (this._cmp === null) {
            return upperBoundLt(node.keys, node.len, key);
        }

        const cmp = this._cmp;
        const keys = node.keys;
        let lo = 0;
        let hi = node.len;

        while (lo < hi) {
            const m = (lo + hi) >>> 1;

            if (cmp(keys[m], key) <= 0) {
                lo = m + 1;
            } else {
                hi = m;
            }
        }

        return lo;
    }

    _splitLeaf(node) {
        const n = node.len;
        const m = n >> 1;
        const right = new BNode(this._cap, true);

        for (let i = m; i < n; i++) {
            right.keys[i - m] = node.keys[i];
            right.vals[i - m] = node.vals[i];
            node.keys[i] = undefined;
            node.vals[i] = undefined;
        }

        right.len = n - m;
        node.len = m;
        right.next = node.next;
        node.next = right;
        return right;
    }

    _splitInternal(node) {
        const n = node.len;
        const m = n >> 1;
        const right = new BNode(this._cap, false);

        this._carry = node.keys[m];

        for (let i = m + 1; i < n; i++) {
            right.keys[i - m - 1] = node.keys[i];
            right.children[i - m - 1] = node.children[i];
            node.keys[i] = undefined;
            node.children[i] = undefined;
        }

        right.children[n - m - 1] = node.children[n];
        node.children[n] = undefined;
        node.keys[m] = undefined;
        right.len = n - m - 1;
        node.len = m;
        return right;
    }

    _removeSep(parent, i) {
        const n = parent.len;

        for (let j = i; j < n - 1; j++) {
            parent.keys[j] = parent.keys[j + 1];
            parent.children[j + 1] = parent.children[j + 2];
        }

        parent.keys[n - 1] = undefined;
        parent.children[n] = undefined;
        parent.len = n - 1;
    }

    _merge(left, right, sep) {
        let n = left.len;

        if (left.leaf) {
            for (let i = 0; i < right.len; i++) {
                left.keys[n + i] = right.keys[i];
                left.vals[n + i] = right.vals[i];
            }
            left.len = n + right.len;
            left.next = right.next;
            return;
        }

        left.keys[n] = sep;
        left.children[n + 1] = right.children[0];
        n++;

        for (let i = 0; i < right.len; i++) {
            left.keys[n + i] = right.keys[i];
            left.children[n + i + 1] = right.children[i + 1];
        }

        left.len = n + right.len;
    }

    _stealFromLeft(parent, i, left, node) {
        const n = node.len;

        if (node.leaf) {
            for (let j = n; j > 0; j--) {
                node.keys[j] = node.keys[j - 1];
                node.vals[j] = node.vals[j - 1];
            }

            node.keys[0] = left.keys[left.len - 1];
            node.vals[0] = left.vals[left.len - 1];
            left.keys[left.len - 1] = undefined;
            left.vals[left.len - 1] = undefined;
            left.len--;
            node.len = n + 1;
            parent.keys[i - 1] = node.keys[0];
            return;
        }

        for (let j = n; j > 0; j--) {
            node.keys[j] = node.keys[j - 1];
            node.children[j + 1] = node.children[j];
        }

        node.children[1] = node.children[0];
        node.keys[0] = parent.keys[i - 1];
        node.children[0] = left.children[left.len];
        node.len = n + 1;
        parent.keys[i - 1] = left.keys[left.len - 1];
        left.keys[left.len - 1] = undefined;
        left.children[left.len] = undefined;
        left.len--;
    }

    _stealFromRight(parent, i, node, right) {
        const n = node.len;

        if (node.leaf) {
            node.keys[n] = right.keys[0];
            node.vals[n] = right.vals[0];
            node.len = n + 1;

            for (let j = 0; j < right.len - 1; j++) {
                right.keys[j] = right.keys[j + 1];
                right.vals[j] = right.vals[j + 1];
            }

            right.keys[right.len - 1] = undefined;
            right.vals[right.len - 1] = undefined;
            right.len--;
            parent.keys[i] = right.keys[0];
            return;
        }

        node.keys[n] = parent.keys[i];
        node.children[n + 1] = right.children[0];
        node.len = n + 1;
        parent.keys[i] = right.keys[0];

        for (let j = 0; j < right.len - 1; j++) {
            right.keys[j] = right.keys[j + 1];
            right.children[j] = right.children[j + 1];
        }

        right.children[right.len - 1] = right.children[right.len];
        right.keys[right.len - 1] = undefined;
        right.children[right.len] = undefined;
        right.len--;
    }
}


module.exports = {
    BTreeMap,
    BBTreeMap
};
