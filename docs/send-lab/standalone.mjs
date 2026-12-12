// Produce a single offline review file from this exact tree. No downloads or dependencies.
// node docs/send-lab/standalone.mjs > AWS-Send-Lab.html
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const root = new URL('../../site/poc/send-lab/', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const css = read('lab.css');
const pin = text => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";
const scripts = [];
let page = read('index.html').replace('<link rel="stylesheet" href="lab.css">', () => '<style>' + css + '</style>');
page = page.replace(/<script src="([^"]+)"><\/script>/g, (_, source) => {
  const script = read(source);
  if (/<\/script/i.test(script)) throw new Error('Cannot inline a script end tag');
  scripts.push(pin(script));
  return '<script>' + script + '</script>';
});
if (scripts.length !== 6 || !page.includes("connect-src 'none'")) throw new Error('Check script inventory and policy');
process.stdout.write(page.replace("script-src 'self'; style-src 'self'", 'script-src ' + scripts.join(' ') + '; style-src ' + pin(css)));
