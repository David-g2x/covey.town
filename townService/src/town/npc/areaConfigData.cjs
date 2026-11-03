/* eslint-disable @typescript-eslint/no-var-requires -- CommonJS bridge for Node ESM and Jest. */
const fs = require('fs');
const path = require('path');

// CommonJS provides a module-relative path in Node ESM, compiled builds, and Jest.
module.exports = JSON.parse(fs.readFileSync(path.join(__dirname, 'areaConfig.json'), 'utf8'));
