// The ordered-map benchmark: runs bench/cell.js once per map and key kind, in
// a fresh process each, and prints the results as Markdown tables.
//
//   npm run bench                         # 1M entries, every map, every kind
//   npm run bench -- --n 10000000 --keys u53,uuid --maps bb,btree11,map
//   npm run bench -- --ablation           # BBTreeMap's knobs: order, search, prefix
//   npm run bench -- --json out.jsonl     # keep every cell's line
//   npm run bench -- --from out.jsonl     # tables from kept lines, no runs
//
// --maps takes names from bench/lib/maps.js or BBTreeMap variants such as
// bb:order=16,search=binary,prefix=0; --file reads the keys from a file, one
// a line, instead of generating them.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');


function args() {
    const out = { n: 1000000, probes: 1000000, keys: 'u53,uuid,titles,json,paths', maps: null, ablation: false, json: null, from: null, file: null, seed: 1, repeat: 1 };

    for (let i = 2; i < process.argv.length; i++) {
        const k = process.argv[i].replace(/^--/, '');

        if (k === 'ablation') {
            out.ablation = true;
        } else {
            const v = process.argv[++i];
            out[k] = k === 'n' || k === 'probes' || k === 'seed' || k === 'repeat' ? Number(v) : v;
        }
    }

    return out;
}


function runCell(map, keys, a) {
    const argv = ['--expose-gc', '--max-old-space-size=12288', path.join(__dirname, 'cell.js'), '--map', map, '--keys', keys, '--n', String(a.n), '--probes', String(a.probes), '--seed', String(a.seed)];

    if (a.file) {
        argv.push('--file', a.file);
    }

    const r = spawnSync(process.execPath, argv, { encoding: 'utf8', maxBuffer: 1 << 24 });

    if (r.status !== 0) {
        throw new Error(`cell ${map} × ${keys} failed:\n${r.stderr}`);
    }

    return JSON.parse(r.stdout.trim().split('\n').pop());
}


function fmt(v) {
    if (v === null || v === undefined) {
        return '—';
    }

    if (v >= 10000) {
        return (v / 1000).toFixed(1) + ' µs';
    }

    return Math.round(v) + ' ns';
}


function fmtBytes(v) {
    return v === undefined ? '—' : Math.round(v) + ' B';
}


function best(rows, field) {
    let b = Infinity;

    for (const r of rows) {
        if (r[field] !== null && r[field] !== undefined && r[field] < b) {
            b = r[field];
        }
    }

    return b;
}


function cell(r, field, b) {
    const v = r[field];

    if (v === null || v === undefined) {
        return '—';
    }

    const s = fmt(v);
    return v === b ? `**${s}**` : s;
}


function table(rows, fields) {
    const bests = fields.map((f) => best(rows, f.key));
    const head = ['map', ...fields.map((f) => f.label)];
    const lines = ['| ' + head.join(' | ') + ' |', '|' + head.map((h, i) => (i === 0 ? '---' : '---:')).join('|') + '|'];

    for (const r of rows) {
        lines.push('| ' + [r.map, ...fields.map((f, i) => (f.key === 'bytesPerEntry' ? fmtBytes(r[f.key]) : cell(r, f.key, bests[i])))].join(' | ') + ' |');
    }

    return lines.join('\n');
}


const FIELDS = [
    { key: 'get', label: 'get' },
    { key: 'insert', label: 'insert' },
    { key: 'update', label: 'update' },
    { key: 'scan', label: 'scan 100' },
    { key: 'batch', label: 'get, 64 a call' },
    { key: 'delete', label: 'delete' },
    { key: 'insertSequential', label: 'insert, ascending' },
    { key: 'bytesPerEntry', label: 'heap/entry' }
];


function keepBest(r, one) {
    // The best of several runs of one cell, field by field.
    if (r === null) {
        return { ...one };
    }

    for (const f of FIELDS) {
        if (typeof one[f.key] === 'number' && (typeof r[f.key] !== 'number' || one[f.key] < r[f.key])) {
            r[f.key] = one[f.key];
        }
    }

    return r;
}


function render(groups) {
    // groups: [{ label, rows }] in order.
    for (const { label, rows } of groups) {
        const fields = FIELDS.filter((f) => rows.some((r) => r[f.key] !== undefined && r[f.key] !== null));
        process.stdout.write(`#### ${label}\n\n${table(rows, fields)}\n\n`);
    }
}


function fromFile(file) {
    const kinds = new Map();

    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        if (line.trim() === '') {
            continue;
        }

        const one = JSON.parse(line);

        if (!kinds.has(one.keys)) {
            kinds.set(one.keys, { label: one.label, rows: new Map() });
        }

        const rows = kinds.get(one.keys).rows;
        rows.set(one.spec, keepBest(rows.get(one.spec) || null, one));
    }

    const first = kinds.values().next().value.rows.values().next().value;
    process.stdout.write(`### ${first.n.toLocaleString('en-US')} entries, ${first.probes.toLocaleString('en-US')} probes (from ${path.basename(file)})\n\n`);
    render([...kinds.values()].map((k) => ({ label: k.label, rows: [...k.rows.values()] })));
}


function main() {
    const a = args();

    if (a.from) {
        fromFile(a.from);
        return;
    }

    const { ADAPTERS } = require('./lib/maps.js');
    const kinds = a.keys.split(',');
    let maps;

    if (a.ablation) {
        maps = [];

        for (const order of [16, 32, 64, 128]) {
            for (const search of ['count', 'linear', 'binary']) {
                maps.push(`bb:order=${order},search=${search}`);
            }
        }

        maps.push('bb:prefix=0', 'btree32', 'btree128', 'btree11');
    } else {
        maps = a.maps ? a.maps.split(',') : Object.keys(ADAPTERS);
    }

    const cpu = os.cpus()[0].model;
    process.stdout.write(`### ${a.n.toLocaleString('en-US')} entries, ${a.probes.toLocaleString('en-US')} probes, Node ${process.version}, ${cpu}\n\n`);
    process.stdout.write('Mean time per operation, one process per cell; lower is better, the best of each column in bold. get: half hits, half misses. scan: 100 entries in order. heap/entry: what the map adds on top of the keys.\n\n');

    const out = a.json ? fs.openSync(a.json, 'a') : null;

    for (const kind of kinds) {
        const rows = [];

        for (const map of maps) {
            let r = null;

            for (let i = 0; i < a.repeat; i++) {
                const one = runCell(map, kind, a);

                if (out !== null) {
                    fs.writeSync(out, JSON.stringify(one) + '\n');
                }

                r = keepBest(r, one);
            }

            rows.push(r);
            process.stderr.write(`  ${kind} × ${r.map}: get ${fmt(r.get)}, insert ${fmt(r.insert)}\n`);
        }

        render([{ label: rows[0].label, rows }]);
    }

    if (out !== null) {
        fs.closeSync(out);
    }
}


main();
