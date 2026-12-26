const { isArray, isString } = require('./checks.js');
const { solve } = require('../internal/superstring.js');


function superstring(strings) {
    if (!isArray(strings) || !strings.every(isString)) {
        throw new TypeError('superstring expects an array of strings');
    }

    return solve(strings).superstring;
}


module.exports = {
    superstring
};
