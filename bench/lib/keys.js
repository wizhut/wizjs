// Key sets for the ordered-map benchmark. Every generator maps an index to a
// key injectively (or as near as a 53-bit hash gets), so a set of n keys is
// the images of 0..n-1 and a set of misses the images of n..n+m-1: distinct
// by construction, with no Set to hold them. The same seed gives the same
// keys in every process.

const fs = require('fs');


function mix32(x) {
    x ^= x >>> 16;
    x = Math.imul(x, 0x7feb352d);
    x ^= x >>> 15;
    x = Math.imul(x, 0x846ca68b);
    x ^= x >>> 16;
    return x >>> 0;
}


function rng(seed) {
    let s = seed >>> 0;

    return () => {
        s = (s + 0x6D2B79F5) >>> 0;
        return mix32(s) / 4294967296;
    };
}


function shuffle(array, random) {
    for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        const t = array[i];
        array[i] = array[j];
        array[j] = t;
    }

    return array;
}


// -- the kinds

function u53(i, salt) {
    // 53-bit integer: a bijective 32-bit mix of i on top, 21 hashed bits below.
    const a = mix32((i ^ salt) >>> 0);
    const b = mix32((a + i + 0x9e3779b9) >>> 0);
    return a * 2097152 + (b >>> 11);
}


function sequential(i) {
    return i;
}


const HEX = '0123456789abcdef';


function hex(word, digits) {
    let out = '';

    for (let d = digits - 1; d >= 0; d--) {
        out += HEX[(word >>> (d * 4)) & 15];
    }

    return out;
}


function uuid(i, salt) {
    // Version-4 layout: the first 8 digits are a bijection of i.
    const w1 = mix32((i ^ salt) >>> 0);
    const w2 = mix32((w1 + 1) >>> 0);
    const w3 = mix32((w2 + i) >>> 0);
    const w4 = mix32((w3 ^ 0x5bd1e995) >>> 0);
    return hex(w1, 8) + '-' + hex(w2 >>> 16, 4) + '-4' + hex(w2 & 0xfff, 3) + '-' + HEX[8 + (w3 >>> 30)] + hex(w3 & 0xfff, 3) + '-' + hex(w3 >>> 8 & 0xffff, 4) + hex(w4, 8);
}


// A vocabulary of pseudo-words, deterministic.
function vocabulary(count, seed, minLen, maxLen) {
    const random = rng(seed);
    const vowels = 'aeiou';
    const consonants = 'bcdfghklmnprstvwz';
    const words = [];
    const seen = new Set();

    while (words.length < count) {
        const len = minLen + Math.floor(random() * (maxLen - minLen + 1));
        let w = '';

        for (let i = 0; i < len; i++) {
            const pool = i % 2 === (random() < 0.5 ? 0 : 1) ? consonants : vowels;
            w += pool[Math.floor(random() * pool.length)];
        }

        if (!seen.has(w)) {
            seen.add(w);
            words.push(w);
        }
    }

    return words;
}


const TITLE_WORDS = vocabulary(4096, 7, 3, 9);
const TITLE_FORMS = ['A B', 'A B C', 'A', 'A B (C)', 'List of A B', 'A (B)', 'A B C D', 'A, B', 'A of B'];


function capital(w) {
    return w[0].toUpperCase() + w.slice(1);
}


function title(i, salt) {
    // Wikipedia-like: capitalised words, a parenthesis now and then, "List of".
    // (a, b, c) are the base-4096 digits of i, so titles are distinct within
    // a form; the form is chosen by a hash, and the form plus a numeric
    // suffix keep distinct forms apart.
    const h = mix32((i ^ salt) >>> 0);
    const a = i & 4095;
    const b = (i >>> 12) & 4095;
    const c = (i >>> 24) & 4095;
    const form = TITLE_FORMS[h % TITLE_FORMS.length];
    const d = (h >>> 8) & 4095;
    const text = form
        .replace('A', capital(TITLE_WORDS[a]))
        .replace('B', TITLE_WORDS[b])
        .replace('C', TITLE_WORDS[c])
        .replace('D', TITLE_WORDS[d]);
    return text;
}


const JSON_WORDS = vocabulary(64, 11, 2, 8);


function jsonKey(i) {
    // Short identifiers: one or two camel-cased words, a numeric suffix when
    // the combinations run out. Distinct: (a, b, rest) determine i.
    const a = i & 63;
    const b = (i >>> 6) & 63;
    const rest = i >>> 12;
    let key = JSON_WORDS[a];

    if (b !== 0) {
        key += capital(JSON_WORDS[b]);
    }

    if (rest !== 0) {
        key += rest;
    }

    return key;
}


const PATH_ORGS = vocabulary(256, 13, 4, 10);
const PATH_REPOS = vocabulary(512, 17, 4, 12);
const PATH_DIRS = ['src', 'lib', 'test', 'docs', 'internal', 'cmd', 'pkg', 'app'];


function path(i) {
    // URL-like, with a long shared prefix and long prefixes between neighbours.
    const org = PATH_ORGS[i & 255];
    const repo = PATH_REPOS[(i >>> 8) & 511];
    const dir = PATH_DIRS[(i >>> 17) & 7];
    const file = i >>> 20;
    return 'https://github.com/' + org + '/' + repo + '/blob/main/' + dir + '/module' + file + '.js';
}


const KINDS = {
    u53: { make: u53, label: 'u53: random 53-bit integers' },
    seq: { make: sequential, label: 'sequential integers 0..n' },
    uuid: { make: uuid, label: 'UUID: random version-4 UUIDs as strings' },
    titles: { make: title, label: 'titles: Wikipedia-like article titles' },
    json: { make: jsonKey, label: 'json: short identifiers, JSON objects\' keys' },
    paths: { make: path, label: 'paths: URL-like, long shared prefixes' }
};


function fromFile(file) {
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.length > 0);
    const distinct = [...new Set(lines)];
    return { make: (i) => distinct[i], label: `file: ${file}`, limit: distinct.length };
}


// n keys for the map, in a random order unless ordered, plus misses: m keys
// that are not in the map.
function keySet(kind, n, misses, { seed = 1, ordered = false, file = null, keepCons = false } = {}) {
    const gen = file ? fromFile(file) : KINDS[kind];

    if (!gen) {
        throw new Error(`unknown key kind ${kind}; one of ${Object.keys(KINDS).join(', ')}`);
    }

    if (gen.limit !== undefined && n + misses > gen.limit) {
        throw new Error(`${file} holds ${gen.limit} distinct keys, fewer than the ${n + misses} needed`);
    }

    const salt = mix32(seed);
    const random = rng(seed + 100);
    const order = new Int32Array(n);

    for (let i = 0; i < n; i++) {
        order[i] = i;
    }

    if (!ordered) {
        shuffle(order, random);
    }

    const keys = new Array(n);

    for (let i = 0; i < n; i++) {
        keys[i] = gen.make(order[i], salt);
    }

    const miss = new Array(misses);

    for (let i = 0; i < misses; i++) {
        miss[i] = gen.make(n + i, salt);
    }

    if (typeof keys[0] === 'string' && !keepCons) {
        // Keys built by concatenation are V8 cons strings (ropes), which every
        // charCodeAt and comparison first flattens; keys read from a file,
        // JSON or the network are flat. A JSON round trip flattens them all.
        return { keys: JSON.parse(JSON.stringify(keys)), misses: JSON.parse(JSON.stringify(miss)), label: gen.label };
    }

    return { keys, misses: miss, label: gen.label };
}


module.exports = { KINDS, keySet, rng, shuffle, mix32 };
