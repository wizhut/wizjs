const { isNil, isFunction } = require('./checks.js');


// ---------------------------------------------------------------- shared ---

function ascending(a, b) {
    if (a < b) {
        return -1;
    }

    return a > b ? 1 : 0;
}


function identity(value) {
    return value;
}


function prepare(arr) {
    return isNil(arr) ? [] : Array.from(arr);
}


function order(compare) {
    if (isNil(compare)) {
        return ascending;
    }

    if (!isFunction(compare)) {
        throw new TypeError('compare must be a function');
    }

    return compare;
}


function by(key) {
    if (isNil(key)) {
        return identity;
    }

    if (!isFunction(key)) {
        throw new TypeError('key must be a function');
    }

    return key;
}


function swap(a, i, j) {
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
}


function reverse(a, lo, hi) {
    while (lo < hi) {
        swap(a, lo++, hi--);
    }
}


function inOrder(a, cmp) {
    for (let i = 1; i < a.length; i++) {
        if (cmp(a[i - 1], a[i]) > 0) {
            return false;
        }
    }

    return true;
}


// Sorts a[lo..hi], both ends included. Stable.
function insertionRange(a, cmp, lo, hi) {
    for (let i = lo + 1; i <= hi; i++) {
        const value = a[i];
        let j = i - 1;

        while (j >= lo && cmp(a[j], value) > 0) {
            a[j + 1] = a[j];
            j--;
        }

        a[j + 1] = value;
    }
}


// Sorts a[lo..hi] when a[lo..start-1] is already in order. Stable.
function binaryInsertionRange(a, cmp, lo, hi, start) {
    for (let i = start; i <= hi; i++) {
        const value = a[i];
        let left = lo;
        let right = i;

        while (left < right) {
            const mid = (left + right) >>> 1;

            if (cmp(value, a[mid]) < 0) {
                right = mid;
            } else {
                left = mid + 1;
            }
        }

        for (let j = i; j > left; j--) {
            a[j] = a[j - 1];
        }

        a[left] = value;
    }
}


// Merges the ordered a[lo..mid-1] and a[mid..hi-1], keeping the left run in buf.
function merge(a, buf, cmp, lo, mid, hi) {
    const size = mid - lo;

    for (let i = 0; i < size; i++) {
        buf[i] = a[lo + i];
    }

    let i = 0;
    let j = mid;
    let k = lo;

    while (i < size && j < hi) {
        if (cmp(a[j], buf[i]) < 0) {
            a[k++] = a[j++];
        } else {
            a[k++] = buf[i++];
        }
    }

    while (i < size) {
        a[k++] = buf[i++];
    }
}


// How many times in a row one run must win before timSort starts to gallop.
const MIN_GALLOP = 7;


// Where `key` belongs in the ordered a[base..base+len-1], as an offset from
// base: after its equals when `rightmost`, before them otherwise. The search
// starts at `hint` and doubles its step, then closes in by binary search, so
// it costs log(distance from the hint) comparisons.
function gallop(key, a, cmp, base, len, hint, rightmost) {
    const after = (c) => (rightmost ? c >= 0 : c > 0);
    let last = 0;
    let ofs = 1;

    if (after(cmp(key, a[base + hint]))) {
        const max = len - hint;

        while (ofs < max && after(cmp(key, a[base + hint + ofs]))) {
            last = ofs;
            ofs = ofs * 2 + 1;
        }

        ofs = Math.min(ofs, max) + hint;
        last += hint;
    } else {
        const max = hint + 1;

        while (ofs < max && !after(cmp(key, a[base + hint - ofs]))) {
            last = ofs;
            ofs = ofs * 2 + 1;
        }

        const reached = hint - Math.min(ofs, max);

        ofs = hint - last;
        last = reached;
    }

    last++;

    while (last < ofs) {
        const mid = last + ((ofs - last) >>> 1);

        if (after(cmp(key, a[base + mid]))) {
            last = mid + 1;
        } else {
            ofs = mid;
        }
    }

    return ofs;
}


// After a galloping round: go on while either run won by enough, and make
// galloping cheaper to enter the longer it pays, dearer when it stops paying.
function nextMode(state, wins1, wins2) {
    state.minGallop--;

    if (wins1 >= MIN_GALLOP || wins2 >= MIN_GALLOP) {
        return 1;
    }

    state.minGallop = Math.max(state.minGallop, 0) + 2;

    return 0;
}


// Timsort's merge of the ordered a[lo..mid-1] and a[mid..hi-1], keeping the
// left run in buf. Mode 0 takes one element at a time; once a run has won
// `state.minGallop` times in a row, modes 1 and 2 take whole stretches, each
// found by a galloping search.
function gallopingMerge(a, buf, cmp, lo, mid, hi, state) {
    const size = mid - lo;

    for (let i = 0; i < size; i++) {
        buf[i] = a[lo + i];
    }

    let i = 0;
    let j = mid;
    let k = lo;
    let mode = 0;
    let wins1 = 0;
    let wins2 = 0;

    while (i < size && j < hi) {
        if (mode === 0) {
            const limit = state.minGallop;

            do {
                if (cmp(a[j], buf[i]) < 0) {
                    a[k++] = a[j++];
                    wins2++;
                    wins1 = 0;
                } else {
                    a[k++] = buf[i++];
                    wins1++;
                    wins2 = 0;
                }
            } while (i < size && j < hi && wins1 < limit && wins2 < limit);

            mode = 1;
        } else if (mode === 1) {
            // everything of the left run that is not above a[j]
            wins1 = gallop(a[j], buf, cmp, i, size - i, 0, true);

            for (const end = i + wins1; i < end;) {
                a[k++] = buf[i++];
            }

            mode = 2;
        } else {
            // everything of the right run that is below buf[i]
            wins2 = gallop(buf[i], a, cmp, j, hi - j, 0, false);

            for (const end = j + wins2; j < end;) {
                a[k++] = a[j++];
            }

            mode = nextMode(state, wins1, wins2);
            wins1 = 0;
            wins2 = 0;
        }
    }

    while (i < size) {
        a[k++] = buf[i++];
    }
}


// The same merge from the right, keeping the right run in buf.
function gallopingMergeHigh(a, buf, cmp, lo, mid, hi, state) {
    const size = hi - mid;

    for (let i = 0; i < size; i++) {
        buf[i] = a[mid + i];
    }

    let i = mid - 1;
    let j = size - 1;
    let k = hi - 1;
    let mode = 0;
    let wins1 = 0;
    let wins2 = 0;

    while (i >= lo && j >= 0) {
        if (mode === 0) {
            const limit = state.minGallop;

            do {
                if (cmp(a[i], buf[j]) > 0) {
                    a[k--] = a[i--];
                    wins1++;
                    wins2 = 0;
                } else {
                    a[k--] = buf[j--];
                    wins2++;
                    wins1 = 0;
                }
            } while (i >= lo && j >= 0 && wins1 < limit && wins2 < limit);

            mode = 1;
        } else if (mode === 1) {
            // everything of the left run that is above buf[j]
            wins1 = (i - lo + 1) - gallop(buf[j], a, cmp, lo, i - lo + 1, i - lo, true);

            for (const end = i - wins1; i > end;) {
                a[k--] = a[i--];
            }

            mode = 2;
        } else {
            // everything of the right run that is not below a[i]
            wins2 = (j + 1) - gallop(a[i], buf, cmp, 0, j + 1, j, false);

            for (const end = j - wins2; j > end;) {
                a[k--] = buf[j--];
            }

            mode = nextMode(state, wins1, wins2);
            wins1 = 0;
            wins2 = 0;
        }
    }

    while (j >= 0) {
        a[k--] = buf[j--];
    }
}


// Merges two ordered arrays into a new one; on a tie the element of x goes first.
function mergeLists(x, y, cmp) {
    const out = [];
    let i = 0;
    let j = 0;

    while (i < x.length && j < y.length) {
        if (cmp(y[j], x[i]) < 0) {
            out.push(y[j++]);
        } else {
            out.push(x[i++]);
        }
    }

    while (i < x.length) {
        out.push(x[i++]);
    }

    while (j < y.length) {
        out.push(y[j++]);
    }

    return out;
}


// Restores the max-heap of `size` elements at a[lo..] below `root`.
function siftDown(a, cmp, lo, root, size) {
    const value = a[lo + root];

    for (;;) {
        let child = 2 * root + 1;

        if (child >= size) {
            break;
        }

        if (child + 1 < size && cmp(a[lo + child], a[lo + child + 1]) < 0) {
            child++;
        }

        if (cmp(value, a[lo + child]) >= 0) {
            break;
        }

        a[lo + root] = a[lo + child];
        root = child;
    }

    a[lo + root] = value;
}


function heapRange(a, cmp, lo, hi) {
    const size = hi - lo + 1;

    for (let i = (size >> 1) - 1; i >= 0; i--) {
        siftDown(a, cmp, lo, i, size);
    }

    for (let end = size - 1; end > 0; end--) {
        swap(a, lo, lo + end);
        siftDown(a, cmp, lo, 0, end);
    }
}


// Hoare's partition around the median of the first, middle and last element.
// Returns j with lo <= j < hi: nothing in a[lo..j] is above anything in a[j+1..hi].
function hoarePartition(a, cmp, lo, hi) {
    const mid = lo + ((hi - lo) >> 1);

    if (cmp(a[mid], a[lo]) < 0) {
        swap(a, lo, mid);
    }

    if (cmp(a[hi], a[lo]) < 0) {
        swap(a, lo, hi);
    }

    if (cmp(a[hi], a[mid]) < 0) {
        swap(a, mid, hi);
    }

    const pivot = a[mid];
    let i = lo - 1;
    let j = hi + 1;

    for (;;) {
        do {
            i++;
        } while (cmp(a[i], pivot) < 0);

        do {
            j--;
        } while (cmp(a[j], pivot) > 0);

        if (i >= j) {
            return j;
        }

        swap(a, i, j);
    }
}


function isSorted(arr, compare) {
    return inOrder(prepare(arr), order(compare));
}


// -------------------------------------------------------- exchange sorts ---

function bubbleSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    let end = a.length;

    while (end > 1) {
        let last = 0;

        for (let i = 1; i < end; i++) {
            if (cmp(a[i - 1], a[i]) > 0) {
                swap(a, i - 1, i);
                last = i;
            }
        }

        end = last;
    }

    return a;
}


function cocktailSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    let lo = 0;
    let hi = a.length - 1;

    while (lo < hi) {
        let last = lo;

        for (let i = lo; i < hi; i++) {
            if (cmp(a[i], a[i + 1]) > 0) {
                swap(a, i, i + 1);
                last = i;
            }
        }

        hi = last;

        let first = hi;

        for (let i = hi; i > lo; i--) {
            if (cmp(a[i - 1], a[i]) > 0) {
                swap(a, i - 1, i);
                first = i;
            }
        }

        lo = first;
    }

    return a;
}


function oddEvenSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    let sorted = false;

    while (!sorted) {
        sorted = true;

        for (let start = 1; start >= 0; start--) {
            for (let i = start; i + 1 < a.length; i += 2) {
                if (cmp(a[i], a[i + 1]) > 0) {
                    swap(a, i, i + 1);
                    sorted = false;
                }
            }
        }
    }

    return a;
}


function combSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    let gap = a.length;
    let swapped = true;

    while (gap > 1 || swapped) {
        gap = Math.max(1, Math.floor(gap / 1.3));
        swapped = false;

        for (let i = 0; i + gap < a.length; i++) {
            if (cmp(a[i], a[i + gap]) > 0) {
                swap(a, i, i + gap);
                swapped = true;
            }
        }
    }

    return a;
}


function gnomeSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    let i = 1;

    while (i < a.length) {
        if (i === 0 || cmp(a[i - 1], a[i]) <= 0) {
            i++;
        } else {
            swap(a, i - 1, i);
            i--;
        }
    }

    return a;
}


function circleSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);

    const pass = (lo, hi) => {
        if (lo >= hi) {
            return false;
        }

        let swapped = false;
        let i = lo;
        let j = hi;

        while (i < j) {
            if (cmp(a[i], a[j]) > 0) {
                swap(a, i, j);
                swapped = true;
            }

            i++;
            j--;
        }

        if (i === j && cmp(a[i], a[j + 1]) > 0) {
            swap(a, i, j + 1);
            swapped = true;
        }

        const mid = lo + ((hi - lo) >> 1);
        const left = pass(lo, mid);
        const right = pass(mid + 1, hi);

        return swapped || left || right;
    };

    while (pass(0, a.length - 1)) {
        // one more round
    }

    return a;
}


// ------------------------------------------------------- insertion sorts ---

function insertionSort(arr, compare) {
    const a = prepare(arr);

    insertionRange(a, order(compare), 0, a.length - 1);

    return a;
}


function binaryInsertionSort(arr, compare) {
    const a = prepare(arr);

    binaryInsertionRange(a, order(compare), 0, a.length - 1, 1);

    return a;
}


function shellSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    const gaps = [1, 4, 10, 23, 57, 132, 301, 701];     // Ciura's sequence

    while (gaps[gaps.length - 1] * 2.25 < a.length) {
        gaps.push(Math.floor(gaps[gaps.length - 1] * 2.25));
    }

    for (let g = gaps.length - 1; g >= 0; g--) {
        const gap = gaps[g];

        for (let i = gap; i < a.length; i++) {
            const value = a[i];
            let j = i;

            while (j >= gap && cmp(a[j - gap], value) > 0) {
                a[j] = a[j - gap];
                j -= gap;
            }

            a[j] = value;
        }
    }

    return a;
}


function treeSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    const n = a.length;
    const left = new Int32Array(n).fill(-1);
    const right = new Int32Array(n).fill(-1);

    for (let i = 1; i < n; i++) {
        let node = 0;

        for (;;) {
            const side = cmp(a[i], a[node]) < 0 ? left : right;

            if (side[node] === -1) {
                side[node] = i;
                break;
            }

            node = side[node];
        }
    }

    const out = [];
    const stack = [];
    let node = n > 0 ? 0 : -1;

    while (node !== -1 || stack.length > 0) {
        while (node !== -1) {
            stack.push(node);
            node = left[node];
        }

        node = stack.pop();
        out.push(a[node]);
        node = right[node];
    }

    return out;
}


function patienceSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    const piles = [];

    for (let i = 0; i < a.length; i++) {
        let lo = 0;
        let hi = piles.length;

        // the leftmost pile whose top is not below the card
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            const pile = piles[mid];

            if (cmp(pile[pile.length - 1], a[i]) >= 0) {
                hi = mid;
            } else {
                lo = mid + 1;
            }
        }

        if (lo === piles.length) {
            piles.push([a[i]]);
        } else {
            piles[lo].push(a[i]);
        }
    }

    let lists = piles.map((pile) => pile.reverse());

    while (lists.length > 1) {
        const next = [];

        for (let i = 0; i < lists.length; i += 2) {
            next.push(i + 1 < lists.length ? mergeLists(lists[i], lists[i + 1], cmp) : lists[i]);
        }

        lists = next;
    }

    return lists.length === 0 ? a : lists[0];
}


// ------------------------------------------------------- selection sorts ---

function selectionSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);

    for (let i = 0; i < a.length - 1; i++) {
        let min = i;

        for (let j = i + 1; j < a.length; j++) {
            if (cmp(a[j], a[min]) < 0) {
                min = j;
            }
        }

        if (min !== i) {
            swap(a, i, min);
        }
    }

    return a;
}


function cycleSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    const n = a.length;

    const place = (start, item) => {
        let pos = start;

        for (let i = start + 1; i < n; i++) {
            if (cmp(a[i], item) < 0) {
                pos++;
            }
        }

        return pos;
    };

    for (let start = 0; start < n - 1; start++) {
        let item = a[start];
        let pos = place(start, item);

        if (pos === start) {
            continue;
        }

        for (;;) {
            while (cmp(item, a[pos]) === 0) {
                pos++;
            }

            const displaced = a[pos];
            a[pos] = item;
            item = displaced;

            if (pos === start) {
                break;
            }

            pos = place(start, item);
        }
    }

    return a;
}


function pancakeSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);

    for (let size = a.length; size > 1; size--) {
        let max = 0;

        for (let i = 1; i < size; i++) {
            if (cmp(a[i], a[max]) > 0) {
                max = i;
            }
        }

        if (max !== size - 1) {
            reverse(a, 0, max);
            reverse(a, 0, size - 1);
        }
    }

    return a;
}


function heapSort(arr, compare) {
    const a = prepare(arr);

    heapRange(a, order(compare), 0, a.length - 1);

    return a;
}


// Leonardo numbers: the sizes of smoothsort's heaps.
const LEONARDO = [1, 1];

while (LEONARDO[LEONARDO.length - 1] < 2 ** 32) {
    LEONARDO.push(LEONARDO[LEONARDO.length - 1] + LEONARDO[LEONARDO.length - 2] + 1);
}


function smoothSift(a, cmp, pshift, head) {
    const value = a[head];

    while (pshift > 1) {
        const rt = head - 1;
        const lf = head - 1 - LEONARDO[pshift - 2];

        if (cmp(value, a[lf]) >= 0 && cmp(value, a[rt]) >= 0) {
            break;
        }

        if (cmp(a[lf], a[rt]) >= 0) {
            a[head] = a[lf];
            head = lf;
            pshift -= 1;
        } else {
            a[head] = a[rt];
            head = rt;
            pshift -= 2;
        }
    }

    a[head] = value;
}


// `p` is the set of heap orders in use, as a bit mask shifted down by `pshift`.
// It is kept as a plain number, not with 32-bit operators, so that it holds
// for arrays of any length.
function smoothTrinkle(a, cmp, p, pshift, head, trusty) {
    const value = a[head];

    while (p !== 1) {
        const stepson = head - LEONARDO[pshift];

        if (cmp(a[stepson], value) <= 0) {
            break;
        }

        if (!trusty && pshift > 1) {
            const rt = head - 1;
            const lf = head - 1 - LEONARDO[pshift - 2];

            if (cmp(a[rt], a[stepson]) >= 0 || cmp(a[lf], a[stepson]) >= 0) {
                break;
            }
        }

        a[head] = a[stepson];
        head = stepson;

        p -= 1;

        while (p % 2 === 0) {
            p /= 2;
            pshift++;
        }

        trusty = false;
    }

    if (!trusty) {
        a[head] = value;
        smoothSift(a, cmp, pshift, head);
    }
}


function smoothSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    const hi = a.length - 1;

    if (hi < 1) {
        return a;
    }

    let head = 0;
    let p = 1;
    let pshift = 1;

    while (head < hi) {
        if (p % 4 === 3) {
            smoothSift(a, cmp, pshift, head);
            p = (p - 3) / 4;
            pshift += 2;
        } else {
            if (LEONARDO[pshift - 1] >= hi - head) {
                smoothTrinkle(a, cmp, p, pshift, head, false);
            } else {
                smoothSift(a, cmp, pshift, head);
            }

            if (pshift === 1) {
                p *= 2;
                pshift = 0;
            } else {
                p *= 2 ** (pshift - 1);
                pshift = 1;
            }
        }

        p += 1;
        head++;
    }

    smoothTrinkle(a, cmp, p, pshift, head, false);

    while (pshift !== 1 || p !== 1) {
        if (pshift <= 1) {
            p -= 1;

            while (p % 2 === 0) {
                p /= 2;
                pshift++;
            }
        } else {
            p = p * 4 - 1;
            pshift -= 2;

            smoothTrinkle(a, cmp, (p - 1) / 2, pshift + 1, head - LEONARDO[pshift] - 1, true);
            smoothTrinkle(a, cmp, p, pshift, head - 1, true);
        }

        head--;
    }

    return a;
}


function tournamentSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    const n = a.length;

    if (n < 2) {
        return a;
    }

    // tree[1] is the root, tree[n..2n-1] the leaves; -1 marks a player who left
    const tree = new Int32Array(2 * n);

    const play = (x, y) => {
        if (x === -1) {
            return y;
        }

        if (y === -1) {
            return x;
        }

        const c = cmp(a[x], a[y]);

        return c < 0 || (c === 0 && x < y) ? x : y;
    };

    for (let i = 0; i < n; i++) {
        tree[n + i] = i;
    }

    for (let i = n - 1; i >= 1; i--) {
        tree[i] = play(tree[2 * i], tree[2 * i + 1]);
    }

    const out = new Array(n);

    for (let k = 0; k < n; k++) {
        const winner = tree[1];

        out[k] = a[winner];
        tree[n + winner] = -1;

        for (let node = (n + winner) >> 1; node >= 1; node >>= 1) {
            tree[node] = play(tree[2 * node], tree[2 * node + 1]);
        }
    }

    return out;
}


// ----------------------------------------------------------- merge sorts ---

function mergeSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    const buf = [];

    const sort = (lo, hi) => {
        if (hi - lo < 2) {
            return;
        }

        const mid = (lo + hi) >>> 1;

        sort(lo, mid);
        sort(mid, hi);

        if (cmp(a[mid - 1], a[mid]) > 0) {
            merge(a, buf, cmp, lo, mid, hi);
        }
    };

    sort(0, a.length);

    return a;
}


function bottomUpMergeSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    const n = a.length;
    const buf = [];

    for (let width = 1; width < n; width *= 2) {
        for (let lo = 0; lo + width < n; lo += 2 * width) {
            merge(a, buf, cmp, lo, lo + width, Math.min(lo + 2 * width, n));
        }
    }

    return a;
}


function naturalMergeSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    const n = a.length;
    const buf = [];
    let runs = [0];     // where each run starts, closed by n

    for (let i = 1; i < n; i++) {
        if (cmp(a[i - 1], a[i]) > 0) {
            runs.push(i);
        }
    }

    runs.push(n);

    while (runs.length > 2) {
        const next = [];

        for (let r = 0; r + 2 < runs.length; r += 2) {
            merge(a, buf, cmp, runs[r], runs[r + 1], runs[r + 2]);
            next.push(runs[r]);
        }

        if (runs.length % 2 === 0) {
            next.push(runs[runs.length - 2]);
        }

        next.push(n);
        runs = next;
    }

    return a;
}


// The run starting at lo, made ascending: returns the index after its end.
function countRun(a, cmp, lo, hi) {
    let end = lo + 1;

    if (end === hi) {
        return end;
    }

    if (cmp(a[lo], a[end++]) > 0) {
        while (end < hi && cmp(a[end - 1], a[end]) > 0) {
            end++;
        }

        reverse(a, lo, end - 1);
    } else {
        while (end < hi && cmp(a[end - 1], a[end]) <= 0) {
            end++;
        }
    }

    return end;
}


function minRunLength(n) {
    let r = 0;

    while (n >= 32) {
        r |= n & 1;
        n >>= 1;
    }

    return n + r;
}


function timSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    const n = a.length;
    const minRun = minRunLength(n);
    const buf = [];
    const base = [];
    const len = [];

    const state = { minGallop: MIN_GALLOP };

    const mergeAt = (k) => {
        let lo = base[k];
        const mid = base[k + 1];
        let hi = mid + len[k + 1];

        len[k] += len[k + 1];
        base.splice(k + 1, 1);
        len.splice(k + 1, 1);

        // skip the start of the left run that is already in place ...
        lo += gallop(a[mid], a, cmp, lo, mid - lo, 0, true);

        if (lo === mid) {
            return;
        }

        // ... and the end of the right run that is
        hi = mid + gallop(a[mid - 1], a, cmp, mid, hi - mid, hi - mid - 1, false);

        if (mid - lo <= hi - mid) {
            gallopingMerge(a, buf, cmp, lo, mid, hi, state);
        } else {
            gallopingMergeHigh(a, buf, cmp, lo, mid, hi, state);
        }
    };

    let lo = 0;

    while (lo < n) {
        let end = countRun(a, cmp, lo, n);
        const forced = Math.min(lo + minRun, n);

        if (end < forced) {
            binaryInsertionRange(a, cmp, lo, forced - 1, end);
            end = forced;
        }

        base.push(lo);
        len.push(end - lo);

        // keep each run longer than the two after it together
        while (base.length > 1) {
            let k = base.length - 2;

            if ((k > 0 && len[k - 1] <= len[k] + len[k + 1])
                || (k > 1 && len[k - 2] <= len[k - 1] + len[k])) {
                if (len[k - 1] < len[k + 1]) {
                    k--;
                }
            } else if (len[k] > len[k + 1]) {
                break;
            }

            mergeAt(k);
        }

        lo = end;
    }

    while (base.length > 1) {
        mergeAt(base.length - 2);
    }

    return a;
}


function strandSort(arr, compare) {
    const cmp = order(compare);
    let rest = prepare(arr);
    let out = [];

    while (rest.length > 0) {
        const strand = [rest[0]];
        const left = [];

        for (let i = 1; i < rest.length; i++) {
            if (cmp(strand[strand.length - 1], rest[i]) <= 0) {
                strand.push(rest[i]);
            } else {
                left.push(rest[i]);
            }
        }

        out = mergeLists(out, strand, cmp);
        rest = left;
    }

    return out;
}


// ----------------------------------------------------------- quick sorts ---

function quickSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);

    // the smaller side recursively, the larger in the loop: the depth stays logarithmic
    const sort = (lo, hi) => {
        while (lo < hi) {
            const p = hoarePartition(a, cmp, lo, hi);

            if (p - lo < hi - p) {
                sort(lo, p);
                lo = p + 1;
            } else {
                sort(p + 1, hi);
                hi = p;
            }
        }
    };

    sort(0, a.length - 1);

    return a;
}


function threeWayQuickSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);

    const sort = (lo, hi) => {
        while (lo < hi) {
            const pivot = a[lo + ((hi - lo) >> 1)];
            let lt = lo;
            let gt = hi;
            let i = lo;

            while (i <= gt) {
                const c = cmp(a[i], pivot);

                if (c < 0) {
                    swap(a, lt++, i++);
                } else if (c > 0) {
                    swap(a, i, gt--);
                } else {
                    i++;
                }
            }

            if (lt - lo < hi - gt) {
                sort(lo, lt - 1);
                lo = gt + 1;
            } else {
                sort(gt + 1, hi);
                hi = lt - 1;
            }
        }
    };

    sort(0, a.length - 1);

    return a;
}


function dualPivotQuickSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    const stack = [0, a.length - 1];

    while (stack.length > 0) {
        const hi = stack.pop();
        const lo = stack.pop();

        if (lo >= hi) {
            continue;
        }

        const third = Math.floor((hi - lo) / 3);

        swap(a, lo, lo + third);
        swap(a, hi, hi - third);

        if (cmp(a[lo], a[hi]) > 0) {
            swap(a, lo, hi);
        }

        const p = a[lo];
        const q = a[hi];
        let lt = lo + 1;
        let gt = hi - 1;
        let i = lo + 1;

        while (i <= gt) {
            if (cmp(a[i], p) < 0) {
                swap(a, i++, lt++);
            } else if (cmp(a[i], q) > 0) {
                swap(a, i, gt--);
            } else {
                i++;
            }
        }

        swap(a, lo, --lt);
        swap(a, hi, ++gt);

        stack.push(lo, lt - 1, gt + 1, hi);

        // between two equal pivots everything is equal to them
        if (cmp(p, q) < 0) {
            stack.push(lt + 1, gt - 1);
        }
    }

    return a;
}


function introSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);

    const sort = (lo, hi, depth) => {
        while (hi - lo >= 16) {
            if (depth === 0) {
                heapRange(a, cmp, lo, hi);
                return;
            }

            depth--;

            const p = hoarePartition(a, cmp, lo, hi);

            if (p - lo < hi - p) {
                sort(lo, p, depth);
                lo = p + 1;
            } else {
                sort(p + 1, hi, depth);
                hi = p;
            }
        }

        insertionRange(a, cmp, lo, hi);
    };

    sort(0, a.length - 1, 2 * Math.floor(Math.log2(a.length + 1)));

    return a;
}


// ------------------------------------------------------ sorting networks ---

function bitonicSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);

    const exchange = (i, j, up) => {
        const c = cmp(a[i], a[j]);

        if (up ? c > 0 : c < 0) {
            swap(a, i, j);
        }
    };

    const mergeRange = (lo, count, up) => {
        if (count < 2) {
            return;
        }

        let m = 1;      // the greatest power of two below count

        while (m * 2 < count) {
            m *= 2;
        }

        for (let i = lo; i < lo + count - m; i++) {
            exchange(i, i + m, up);
        }

        mergeRange(lo, m, up);
        mergeRange(lo + m, count - m, up);
    };

    const sort = (lo, count, up) => {
        if (count < 2) {
            return;
        }

        const m = count >> 1;

        sort(lo, m, !up);
        sort(lo + m, count - m, up);
        mergeRange(lo, count, up);
    };

    sort(0, a.length, true);

    return a;
}


// Batcher's merge exchange (Knuth, Algorithm 5.2.2M): his odd-even merge
// network for any length.
function batcherSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);
    const n = a.length;
    let top = 1;

    while (top * 2 < n) {
        top *= 2;
    }

    for (let p = top; p >= 1; p = Math.floor(p / 2)) {
        let q = top;
        let r = 0;
        let d = p;

        for (;;) {
            for (let i = 0; i < n - d; i++) {
                if ((i & p) === r && cmp(a[i], a[i + d]) > 0) {
                    swap(a, i, i + d);
                }
            }

            if (q === p) {
                break;
            }

            d = q - p;
            q /= 2;
            r = p;
        }
    }

    return a;
}


// --------------------------------------------- slow on purpose, for study ---

function stoogeSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);

    const sort = (lo, hi) => {
        if (cmp(a[lo], a[hi]) > 0) {
            swap(a, lo, hi);
        }

        if (hi - lo > 1) {
            const third = Math.floor((hi - lo + 1) / 3);

            sort(lo, hi - third);
            sort(lo + third, hi);
            sort(lo, hi - third);
        }
    };

    if (a.length > 1) {
        sort(0, a.length - 1);
    }

    return a;
}


function slowSort(arr, compare) {
    const a = prepare(arr);
    const cmp = order(compare);

    const sort = (lo, hi) => {
        if (lo >= hi) {
            return;
        }

        const mid = (lo + hi) >> 1;

        sort(lo, mid);
        sort(mid + 1, hi);

        if (cmp(a[mid], a[hi]) > 0) {
            swap(a, mid, hi);
        }

        sort(lo, hi - 1);
    };

    sort(0, a.length - 1);

    return a;
}


function bogoSort(arr, compare, random) {
    const a = prepare(arr);
    const cmp = order(compare);
    const next = isNil(random) ? Math.random : random;

    while (!inOrder(a, cmp)) {
        for (let i = a.length - 1; i > 0; i--) {
            swap(a, i, Math.floor(next() * (i + 1)));
        }
    }

    return a;
}


// ------------------------------------------------- sorts that do not compare ---

function integerKeys(a, key, name) {
    const keys = new Array(a.length);

    for (let i = 0; i < a.length; i++) {
        keys[i] = key(a[i]);

        if (!Number.isSafeInteger(keys[i])) {
            throw new TypeError(`${name} expects integer keys`);
        }
    }

    return keys;
}


function numberKeys(a, key, name) {
    const keys = new Array(a.length);

    for (let i = 0; i < a.length; i++) {
        keys[i] = key(a[i]);

        if (!Number.isFinite(keys[i])) {
            throw new TypeError(`${name} expects finite number keys`);
        }
    }

    return keys;
}


function bounds(keys) {
    let min = keys[0];
    let max = keys[0];

    for (let i = 1; i < keys.length; i++) {
        if (keys[i] < min) {
            min = keys[i];
        }

        if (keys[i] > max) {
            max = keys[i];
        }
    }

    return { min, max };
}


// The smallest integer key and the distance to the largest.
function span(keys, name) {
    const { min, max } = bounds(keys);

    if (!Number.isSafeInteger(max - min)) {
        throw new RangeError(`${name}: the keys span more than 2^53`);
    }

    return { min, range: max - min };
}


// Maps a key to one of `classes` slots by linear interpolation, in key order.
// Returns null when every key is the same.
function classifier(keys, classes) {
    const { min, max } = bounds(keys);
    const scale = Number.isFinite(max - min) ? 1 : 2;     // halved when max - min overflows
    const low = min / scale;
    const width = max / scale - low;

    if (width === 0) {
        return null;
    }

    return (k) => Math.floor(((k / scale - low) / width) * (classes - 1));
}


function digit(value, exp) {
    return Math.floor(value / exp) % 256;
}


function countingSort(arr, key) {
    const a = prepare(arr);
    const keys = integerKeys(a, by(key), 'countingSort');
    const n = a.length;

    if (n < 2) {
        return a;
    }

    const { min, range } = span(keys, 'countingSort');
    const next = new Array(range + 2).fill(0);

    for (let i = 0; i < n; i++) {
        next[keys[i] - min + 1]++;
    }

    for (let k = 1; k <= range; k++) {
        next[k] += next[k - 1];
    }

    const out = new Array(n);

    for (let i = 0; i < n; i++) {
        out[next[keys[i] - min]++] = a[i];
    }

    return out;
}


function pigeonholeSort(arr, key) {
    const a = prepare(arr);
    const keys = integerKeys(a, by(key), 'pigeonholeSort');
    const n = a.length;

    if (n < 2) {
        return a;
    }

    const { min, range } = span(keys, 'pigeonholeSort');
    const holes = new Array(range + 1);

    for (let i = 0; i < n; i++) {
        const hole = keys[i] - min;

        if (holes[hole] === undefined) {
            holes[hole] = [];
        }

        holes[hole].push(a[i]);
    }

    const out = [];

    for (let hole = 0; hole <= range; hole++) {
        if (holes[hole] !== undefined) {
            for (let i = 0; i < holes[hole].length; i++) {
                out.push(holes[hole][i]);
            }
        }
    }

    return out;
}


function radixSort(arr, key) {
    const a = prepare(arr);
    const keys = integerKeys(a, by(key), 'radixSort');
    const n = a.length;

    if (n < 2) {
        return a;
    }

    const { min, range } = span(keys, 'radixSort');
    let from = new Array(n);
    let to = new Array(n);

    for (let i = 0; i < n; i++) {
        from[i] = i;
    }

    // one stable pass per byte, the least significant first
    for (let exp = 1; exp <= range; exp *= 256) {
        const next = new Array(257).fill(0);

        for (let i = 0; i < n; i++) {
            next[digit(keys[i] - min, exp) + 1]++;
        }

        for (let d = 1; d < 256; d++) {
            next[d] += next[d - 1];
        }

        for (let i = 0; i < n; i++) {
            to[next[digit(keys[from[i]] - min, exp)]++] = from[i];
        }

        const tmp = from;
        from = to;
        to = tmp;
    }

    return from.map((i) => a[i]);
}


function msdRadixSort(arr, key) {
    const a = prepare(arr);
    const keys = integerKeys(a, by(key), 'msdRadixSort');
    const n = a.length;

    if (n < 2) {
        return a;
    }

    const { min, range } = span(keys, 'msdRadixSort');
    const byKey = (x, y) => keys[x] - keys[y];
    const sorted = new Array(n);
    const buf = [];
    let top = 1;        // the weight of the most significant byte

    while (range / top >= 256) {
        top *= 256;
    }

    for (let i = 0; i < n; i++) {
        sorted[i] = i;
    }

    const sort = (lo, hi, exp) => {
        if (hi - lo <= 32) {
            insertionRange(sorted, byKey, lo, hi - 1);
            return;
        }

        const starts = new Array(257).fill(0);

        for (let i = lo; i < hi; i++) {
            starts[digit(keys[sorted[i]] - min, exp) + 1]++;
        }

        for (let d = 1; d <= 256; d++) {
            starts[d] += starts[d - 1];
        }

        const next = starts.slice();

        for (let i = lo; i < hi; i++) {
            buf[next[digit(keys[sorted[i]] - min, exp)]++] = sorted[i];
        }

        for (let i = lo; i < hi; i++) {
            sorted[i] = buf[i - lo];
        }

        if (exp > 1) {
            for (let d = 0; d < 256; d++) {
                sort(lo + starts[d], lo + starts[d + 1], exp / 256);
            }
        }
    };

    sort(0, n, top);

    return sorted.map((i) => a[i]);
}


function bucketSort(arr, key) {
    const a = prepare(arr);
    const keys = numberKeys(a, by(key), 'bucketSort');
    const n = a.length;

    if (n < 2) {
        return a;
    }

    const slot = classifier(keys, n);

    if (slot === null) {
        return a;
    }

    const buckets = Array.from({ length: n }, () => []);
    const byKey = (x, y) => ascending(keys[x], keys[y]);
    const out = [];

    for (let i = 0; i < n; i++) {
        buckets[slot(keys[i])].push(i);
    }

    for (let b = 0; b < n; b++) {
        const bucket = buckets[b];

        insertionRange(bucket, byKey, 0, bucket.length - 1);

        for (let i = 0; i < bucket.length; i++) {
            out.push(a[bucket[i]]);
        }
    }

    return out;
}


function flashSort(arr, key) {
    const a = prepare(arr);
    const keys = numberKeys(a, by(key), 'flashSort');
    const n = a.length;

    if (n < 2) {
        return a;
    }

    const classes = Math.max(1, Math.floor(0.43 * n));
    const slot = classifier(keys, classes);

    if (slot === null) {
        return a;
    }

    const next = new Array(classes + 1).fill(0);

    for (let i = 0; i < n; i++) {
        next[slot(keys[i]) + 1]++;
    }

    for (let c = 1; c <= classes; c++) {
        next[c] += next[c - 1];
    }

    const end = next.slice(1);

    // move every element into its class, in place, following the cycles
    for (let c = 0; c < classes; c++) {
        while (next[c] < end[c]) {
            const i = next[c];
            const target = slot(keys[i]);

            if (target === c) {
                next[c]++;
            } else {
                const j = next[target]++;

                swap(a, i, j);
                swap(keys, i, j);
            }
        }
    }

    // the classes are in order; one straight insertion finishes inside them
    for (let i = 1; i < n; i++) {
        const value = a[i];
        const k = keys[i];
        let j = i - 1;

        while (j >= 0 && keys[j] > k) {
            a[j + 1] = a[j];
            keys[j + 1] = keys[j];
            j--;
        }

        a[j + 1] = value;
        keys[j + 1] = k;
    }

    return a;
}


function beadSort(arr) {
    const a = prepare(arr);
    const n = a.length;
    let max = 0;

    for (let i = 0; i < n; i++) {
        if (!Number.isSafeInteger(a[i]) || a[i] < 0) {
            throw new TypeError('beadSort expects non-negative integers');
        }

        max = Math.max(max, a[i]);
    }

    // one rod per unit; each number drops a bead on its first a[i] rods
    const rods = new Array(max).fill(0);

    for (let i = 0; i < n; i++) {
        for (let rod = 0; rod < a[i]; rod++) {
            rods[rod]++;
        }
    }

    // the beads fall: a rod with k beads fills the bottom k rows
    const out = new Array(n).fill(0);

    for (let rod = 0; rod < max; rod++) {
        for (let row = 0; row < rods[rod]; row++) {
            out[n - 1 - row]++;
        }
    }

    return out;
}


module.exports = {
    isSorted,
    bubbleSort,
    cocktailSort,
    oddEvenSort,
    combSort,
    gnomeSort,
    circleSort,
    insertionSort,
    binaryInsertionSort,
    shellSort,
    treeSort,
    patienceSort,
    selectionSort,
    cycleSort,
    pancakeSort,
    heapSort,
    smoothSort,
    tournamentSort,
    mergeSort,
    bottomUpMergeSort,
    naturalMergeSort,
    timSort,
    strandSort,
    quickSort,
    threeWayQuickSort,
    dualPivotQuickSort,
    introSort,
    bitonicSort,
    batcherSort,
    stoogeSort,
    slowSort,
    bogoSort,
    countingSort,
    pigeonholeSort,
    radixSort,
    msdRadixSort,
    bucketSort,
    flashSort,
    beadSort
};
