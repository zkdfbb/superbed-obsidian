const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/main.js'));
fs.writeFileSync(path.join(root, 'main.js'), source);
