'use strict';
// A deliberately tiny PR pilot. Only known standalone spec fixtures, modified
// in place, qualify. Main/manual, unknown, mixed, added/deleted/renamed or invalid
// changes retain the full functional matrix. Visual snapshots and units stay full.
const {execFileSync}=require('node:child_process');
const ALLOW=new Set([
  'test/e2e/148-places-panel-entrance.spec.js',
  'test/e2e/108-visit-log.spec.js',
  'test/e2e/83-section-tabs.spec.js',
]);
function scopeFromDiff(event, raw) {
  if (event!=='pull_request' || typeof raw!=='string' || !raw.endsWith('\0')) return [];
  const fields=raw.slice(0,-1).split('\0');
  if (!fields.length || fields.length%2) return [];
  const paths=[];
  for (let i=0;i<fields.length;i+=2) {
    if (fields[i]!=='M' || !ALLOW.has(fields[i+1]) || paths.includes(fields[i+1])) return [];
    paths.push(fields[i+1]);
  }
  return paths.sort();
}
function scopedPaths(raw) {
  if (!raw) return [];
  const files=raw.split(' ');
  if (files.some(f=>!ALLOW.has(f)) || new Set(files).size!==files.length) throw Error('Invalid functional scope; run the full suite instead');
  return files;
}
if (require.main===module) {
  try {
    const event=process.env.EVENT;
    if (event==='pull_request') {
      const diff=execFileSync('git',['diff','--no-renames','--name-status','-z','HEAD^1','HEAD'],{encoding:'utf8'});
      process.stdout.write(scopeFromDiff(event,diff).join(' '));
    }
  } catch(error) { console.error('Functional scope unavailable; full matrix: '+error.message); }
}
module.exports={scopeFromDiff,scopedPaths};
