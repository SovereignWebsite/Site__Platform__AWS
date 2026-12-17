// Build a portable file from the same modules as the static site. No network.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const root = new URL('../../site/poc/send-lab/', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const css = read('lab.css');
const pin = text => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";
const scripts = [];
function inline(source) {
  if (/<\/script/i.test(source)) throw new Error('Cannot inline a script end tag');
  scripts.push(pin(source));
  return '<script>' + source + '</script>';
}
// Only these two named imports are bundled. Fail if the dependency graph changes.
const checker = read('../lib/request-checks.mjs').replace(/^export (?=(?:async )?(?:const|function) )/gm, '');
const declarations = 'SCHEMA, checkFormat, c2, c8';
const verifier = read('verifier.js').replace("import { " + declarations + " } from '../lib/request-checks.mjs';",
  () => 'const { ' + declarations + ' } = (() => {\n' + checker + '\nreturn { ' + declarations + ' };\n})();');
const lab = read('lab.js').replace("import './verifier.js';", '');
if (/^\s*(?:import|export)\b/m.test(verifier + lab)) throw new Error('Unexpected module dependency');
let page = read('index.html').replace('<link rel="stylesheet" href="lab.css">', () => '<style>' + css + '</style>');
page = page.replace(/<script src="([^"]+)"><\/script>/g, (_, source) => inline(read(source)));
page = page.replace('<script type="module" src="lab.js"></script>', () =>
  inline("(() => {\n'use strict';\n" + verifier + '\n})();\n' + lab));
if (scripts.length !== 8 || !page.includes("connect-src 'none'")) throw new Error('Check script inventory and policy');
process.stdout.write(page.replace("script-src 'self'; style-src 'self'", 'script-src ' + scripts.join(' ') + '; style-src ' + pin(css)));
