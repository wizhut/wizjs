// The maps under measurement, behind one adapter shape:
//   create() -> map; set(m, k, v); get(m, k); del(m, k);
//   scan(m, from, count) -> entries visited; many(m, keys) -> values.
// Besides the library's two trees: Map (a hash table, no order), a skip list
// and a sorted array written here for the comparison, and sorted-btree from
// npm when it is installed (npm i --no-save sorted-btree).

const { BBTreeMap, BTreeMap } = require('../../src/lang/btree.js');


// -- a skip list, p = 1/4, as crossbeam's and LevelDB's memtables use

const MAX_LEVEL = 32;


class SkipNode {
    constructor(key, val, level) {
        this.key = key;
        this.val = val;
        this.next = new Array(level).fill(null);
    }
}


class SkipList {
    constructor() {
        this.head = new SkipNode(undefined, undefined, MAX_LEVEL);
        this.level = 1;
        this.size = 0;
        this._seed = 0x2545F491;
        this._update = new Array(MAX_LEVEL).fill(null);
    }

    _randomLevel() {
        let s = this._seed;
        let l = 1;

        for (;;) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            s >>>= 0;

            if ((s & 3) !== 0 || l === MAX_LEVEL) {
                break;
            }
            l++;
        }

        this._seed = s;
        return l;
    }

    get(key) {
        let x = this.head;

        for (let i = this.level - 1; i >= 0; i--) {
            let n = x.next[i];

            while (n !== null && n.key < key) {
                x = n;
                n = x.next[i];
            }
        }

        x = x.next[0];
        return x !== null && x.key === key ? x.val : undefined;
    }

    set(key, val) {
        const update = this._update;
        let x = this.head;

        for (let i = this.level - 1; i >= 0; i--) {
            let n = x.next[i];

            while (n !== null && n.key < key) {
                x = n;
                n = x.next[i];
            }
            update[i] = x;
        }

        x = x.next[0];

        if (x !== null && x.key === key) {
            x.val = val;
            return this;
        }

        const level = this._randomLevel();

        if (level > this.level) {
            for (let i = this.level; i < level; i++) {
                update[i] = this.head;
            }
            this.level = level;
        }

        const node = new SkipNode(key, val, level);

        for (let i = 0; i < level; i++) {
            node.next[i] = update[i].next[i];
            update[i].next[i] = node;
        }

        this.size++;
        return this;
    }

    delete(key) {
        const update = this._update;
        let x = this.head;

        for (let i = this.level - 1; i >= 0; i--) {
            let n = x.next[i];

            while (n !== null && n.key < key) {
                x = n;
                n = x.next[i];
            }
            update[i] = x;
        }

        x = x.next[0];

        if (x === null || x.key !== key) {
            return false;
        }

        for (let i = 0; i < this.level; i++) {
            if (update[i].next[i] !== x) {
                break;
            }
            update[i].next[i] = x.next[i];
        }

        while (this.level > 1 && this.head.next[this.level - 1] === null) {
            this.level--;
        }

        this.size--;
        return true;
    }

    scan(from, count) {
        let x = this.head;

        for (let i = this.level - 1; i >= 0; i--) {
            let n = x.next[i];

            while (n !== null && n.key < from) {
                x = n;
                n = x.next[i];
            }
        }

        x = x.next[0];
        let c = 0;

        while (x !== null && c < count) {
            c++;
            x = x.next[0];
        }

        return c;
    }
}


// -- a sorted array: two parallel arrays, binary search, splice on insert

class SortedArray {
    constructor() {
        this.keys = [];
        this.vals = [];
    }

    get size() {
        return this.keys.length;
    }

    _lower(key) {
        const keys = this.keys;
        let lo = 0;
        let hi = keys.length;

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

    get(key) {
        const i = this._lower(key);
        return i < this.keys.length && this.keys[i] === key ? this.vals[i] : undefined;
    }

    set(key, val) {
        const i = this._lower(key);

        if (i < this.keys.length && this.keys[i] === key) {
            this.vals[i] = val;
        } else {
            this.keys.splice(i, 0, key);
            this.vals.splice(i, 0, val);
        }

        return this;
    }

    delete(key) {
        const i = this._lower(key);

        if (i < this.keys.length && this.keys[i] === key) {
            this.keys.splice(i, 1);
            this.vals.splice(i, 1);
            return true;
        }

        return false;
    }

    bulk(keys, vals) {
        const order = keys.map((_, i) => i).sort((a, b) => (keys[a] < keys[b] ? -1 : keys[a] > keys[b] ? 1 : 0));
        this.keys = order.map((i) => keys[i]);
        this.vals = order.map((i) => vals[i]);
    }

    scan(from, count) {
        const i = this._lower(from);
        return Math.min(count, this.keys.length - i);
    }
}


function treeScan(m, from, count) {
    let c = 0;

    for (const _ of m.range(from)) {
        if (++c === count) {
            break;
        }
    }

    return c;
}


function loopMany(m, keys) {
    const out = new Array(keys.length);

    for (let i = 0; i < keys.length; i++) {
        out[i] = m.get(keys[i]);
    }

    return out;
}


const base = {
    set: (m, k, v) => m.set(k, v),
    get: (m, k) => m.get(k),
    del: (m, k) => m.delete(k),
    many: loopMany,
    scan: null,
    bulk: null,
    insertAt: Infinity
};


function bbVariant(spec) {
    // "bb:order=16,search=linear,prefix=0"
    const options = {};
    let label = 'BBTreeMap';

    for (const part of spec.replace(/^bb:?/, '').split(',')) {
        if (part === '') {
            continue;
        }

        const [k, v] = part.split('=');

        if (k === 'order') {
            options.order = Number(v);
        } else if (k === 'search') {
            options.search = v;
        } else if (k === 'prefix') {
            options.prefix = v !== '0' && v !== 'false';
        } else {
            throw new Error(`unknown BBTreeMap option ${k}`);
        }
        label += ` ${k}=${v}`;
    }

    return {
        ...base,
        name: label,
        create: () => new BBTreeMap(options),
        scan: treeScan,
        many: (m, keys) => m.getMany(keys)
    };
}


const ADAPTERS = {
    bb: {
        ...base,
        name: 'BBTreeMap',
        create: () => new BBTreeMap(),
        scan: treeScan,
        many: (m, keys) => m.getMany(keys)
    },
    btree11: {
        ...base,
        name: 'BTreeMap (order 11, std-like)',
        create: () => new BTreeMap({ order: 11 }),
        scan: treeScan,
        many: (m, keys) => m.getMany(keys)
    },
    btree32: {
        ...base,
        name: 'BTreeMap (order 32)',
        create: () => new BTreeMap({ order: 32 }),
        scan: treeScan,
        many: (m, keys) => m.getMany(keys)
    },
    btree128: {
        ...base,
        name: 'BTreeMap (order 128)',
        create: () => new BTreeMap({ order: 128 }),
        scan: treeScan,
        many: (m, keys) => m.getMany(keys)
    },
    skiplist: {
        ...base,
        name: 'skip list',
        create: () => new SkipList(),
        scan: (m, from, count) => m.scan(from, count)
    },
    sorted: {
        ...base,
        name: 'sorted array',
        create: () => new SortedArray(),
        scan: (m, from, count) => m.scan(from, count),
        bulk: (m, keys, vals) => m.bulk(keys, vals),
        insertAt: 200000
    },
    map: {
        ...base,
        name: 'Map (hash, unordered)',
        create: () => new Map()
    }
};


try {
    const SortedBTree = require('sorted-btree').default;

    ADAPTERS.sortedbtree = {
        ...base,
        name: 'sorted-btree (npm)',
        create: () => new SortedBTree(),
        scan: (m, from, count) => {
            let c = 0;

            for (const _ of m.entries(from)) {
                if (++c === count) {
                    break;
                }
            }

            return c;
        }
    };
} catch (e) {
    if (e.code !== 'MODULE_NOT_FOUND') {
        throw e;
    }
}


function adapterFor(spec) {
    if (spec.startsWith('bb:')) {
        return bbVariant(spec);
    }

    const adapter = ADAPTERS[spec];

    if (!adapter) {
        throw new Error(`unknown map ${spec}; one of ${Object.keys(ADAPTERS).join(', ')} or bb:order=..,search=..,prefix=..`);
    }

    return adapter;
}


module.exports = { ADAPTERS, adapterFor, SkipList, SortedArray };
