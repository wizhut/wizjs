// One cell of the benchmark: one map, one key kind, one size, in a process
// of its own. Prints a JSON line with ns per operation.
//
//   node --expose-gc bench/cell.js --map bb --keys uuid --n 1000000
//
// Operations, after the post's: insert (random order; also sequential for
// integer kinds), get (half hits, half misses), update (set of an existing
// key), scan (100 entries in order from a random existing key), batch (64
// keys a getMany call), delete (random existing keys), and the heap the map
// adds per entry.

const { keySet } = require('./lib/keys.js');
const { adapterFor } = require('./lib/maps.js');
const { rng, shuffle } = require('./lib/keys.js');


function args() {
    const out = { map: 'bb', keys: 'u53', n: 1000000, probes: 1000000, seed: 1, file: null, cons: '0', ops: 'insert,get,update,scan,batch,delete,memory,seq' };

    for (let i = 2; i < process.argv.length; i += 2) {
        const k = process.argv[i].replace(/^--/, '');
        const v = process.argv[i + 1];
        out[k] = k === 'n' || k === 'probes' || k === 'seed' ? Number(v) : v;
    }

    return out;
}


function now() {
    return process.hrtime.bigint();
}


function ns(t0, count) {
    return Number(now() - t0) / count;
}


function used() {
    const u = process.memoryUsage();
    return u.heapUsed + u.arrayBuffers;
}


function gc() {
    if (global.gc) {
        global.gc();
        global.gc();
    }
}


function main() {
    const a = args();
    const ops = new Set(a.ops.split(','));
    const adapter = adapterFor(a.map);
    const n = a.n;
    const probes = Math.min(a.probes, n);
    const half = probes >> 1;
    const { keys, misses, label } = keySet(a.keys, n, half, { seed: a.seed, file: a.file, keepCons: a.cons === '1' });
    const random = rng(a.seed + 7);
    const result = { map: adapter.name, spec: a.map, keys: a.keys, label, n, probes };
    const vals = new Array(n);

    for (let i = 0; i < n; i++) {
        vals[i] = i;
    }

    // Build: random-order inserts, timed.
    gc();
    const heapBefore = used();
    let m = adapter.create();

    if (n > adapter.insertAt && adapter.bulk) {
        adapter.bulk(m, keys, vals);
        result.insert = null;
    } else {
        // Warm up on a slice, then start over and time the whole build.
        const warm = Math.min(n, 50000);

        for (let i = 0; i < warm; i++) {
            adapter.set(m, keys[i], vals[i]);
        }

        m = adapter.create();
        const t0 = now();

        for (let i = 0; i < n; i++) {
            adapter.set(m, keys[i], vals[i]);
        }

        result.insert = ns(t0, n);
    }

    if (ops.has('memory')) {
        gc();
        result.bytesPerEntry = (used() - heapBefore) / n;
    }

    // Probes: half hits, half misses, shuffled; the hits a random sample.
    const probe = new Array(probes);

    for (let i = 0; i < half; i++) {
        probe[i] = keys[Math.floor(random() * n)];
        probe[half + i] = misses[i];
    }

    shuffle(probe, random);
    let sink = 0;

    if (ops.has('get')) {
        for (let i = 0; i < probes; i += 10) {
            sink += adapter.get(m, probe[i]) !== undefined;
        }

        const t0 = now();

        for (let i = 0; i < probes; i++) {
            sink += adapter.get(m, probe[i]) !== undefined;
        }

        result.get = ns(t0, probes);
    }

    if (ops.has('batch')) {
        const batch = 64;
        const groups = [];

        for (let i = 0; i + batch <= probes; i += batch) {
            groups.push(probe.slice(i, i + batch));
        }

        for (let g = 0; g < groups.length; g += 10) {
            sink += adapter.many(m, groups[g]).length;
        }

        const t0 = now();

        for (let g = 0; g < groups.length; g++) {
            sink += adapter.many(m, groups[g]).length;
        }

        result.batch = ns(t0, groups.length * batch);
    }

    const existing = new Array(probes);

    for (let i = 0; i < probes; i++) {
        existing[i] = keys[Math.floor(random() * n)];
    }

    if (ops.has('update')) {
        for (let i = 0; i < probes; i += 10) {
            adapter.set(m, existing[i], -1);
        }

        const t0 = now();

        for (let i = 0; i < probes; i++) {
            adapter.set(m, existing[i], i);
        }

        result.update = ns(t0, probes);
    }

    if (ops.has('scan') && adapter.scan) {
        const scans = Math.min(100000, probes);
        const length = 100;

        for (let i = 0; i < scans; i += 10) {
            sink += adapter.scan(m, existing[i], length);
        }

        const t0 = now();

        for (let i = 0; i < scans; i++) {
            sink += adapter.scan(m, existing[i], length);
        }

        result.scan = ns(t0, scans);
    }

    if (ops.has('delete')) {
        // Distinct keys to delete, so every call removes one.
        const picked = new Set();
        const del = [];

        while (del.length < Math.min(probes, n >> 1)) {
            const k = keys[Math.floor(random() * n)];

            if (!picked.has(k)) {
                picked.add(k);
                del.push(k);
            }
        }

        if (n > adapter.insertAt) {
            result.delete = null;
        } else {
            const t0 = now();

            for (let i = 0; i < del.length; i++) {
                sink += adapter.del(m, del[i]);
            }

            result.delete = ns(t0, del.length);
        }
    }

    if (ops.has('seq') && (a.keys === 'u53' || a.keys === 'seq') && n <= adapter.insertAt) {
        // Ascending inserts, the append hint's case.
        const s = adapter.create();
        const t0 = now();

        for (let i = 0; i < n; i++) {
            adapter.set(s, i, i);
        }

        result.insertSequential = ns(t0, n);
        sink += s.size;
    }

    result.sink = sink;
    process.stdout.write(JSON.stringify(result) + '\n');
}


main();
