// JS-006. Summarize raw per-seed JSON and check the preservation contract.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=path.resolve(process.argv[2]||path.join(__dirname,'../evidence/JS-006'));
const rows=[];
const stages=['baseline','held','relabelled','bridged','final'];
const totals=Object.fromEntries(stages.map(k=>[k,{checked:0,wrong:0,reachable:0,exactPaths:0}]));
for(let i=1;i<=5;i++){
  const {baseline:b,online:o,qualified,twoStepClean}=JSON.parse(fs.readFileSync(path.join(dir,i+'.json')));
  assert.equal(b.seed,i);
  assert.equal(o.seed,i);
  assert.deepEqual(b.walk,o.walk);
  assert.equal(b.spent,o.spent);
  assert.equal(o.gameFrames,b.gameFrames);
  assert(qualified && o.withWait.exactPaths===b.targets && o.withWait.wrong===0);
  assert(b.final.exactPaths===b.targets && b.final.wrong===0 && b.targets>0);
  assert.equal(b.controls.corrupted.wrong,1);
  assert.equal(b.controls.empty.exactPaths,0);
  assert.equal(b.changes.length,b.baseline.wrong);
  const mem=new Map(b.finalTable.map(([k,edges])=>[k,new Map(edges)]));
  const edits=new Map(b.changes.map(z=>[z.from+'|'+z.a,z]));
  assert.equal(edits.size,b.changes.length);
  let retained=0;
  for(const [k,edges] of b.original)for(const [a,to] of edges){
    const edit=edits.get(k+'|'+a);
    if(edit)assert.equal(edit.expected,to);else retained++;
    assert.equal(mem.get(k).get(a),edit?edit.observed:to);
  }
  assert.equal(retained,b.keptCount);
  for(const z of b.additions)assert.equal(mem.get(z.from).get(z.a),z.to);
  assert.equal(b.final.checked,b.baseline.checked+b.additions.length);
  for(const k of stages)for(const field of Object.keys(totals[k]))totals[k][field]+=b[k][field];
  rows.push({seed:i,eye:b.eye,original:b.baseline.checked,changed:b.baseline.wrong,kept:retained,final:b.final.checked,
    targets:b.targets,exact:b.final.exactPaths,land:b.tally.land,live:b.tally.live,miss:b.tally.miss,spent:b.spent,
    offlineFrames:Object.values(b.cost).reduce((a,c)=>a+c,0),
    onlineFrames:o.extraFrames,onlineWait:o.waitCost,onlineNative:o.withoutWait.exactPaths,onlineTimed:o.withWait.exactPaths,
    pairs:b.alternate.trials,conflicts:b.alternate.misses,twoStepClean,qualified});
}
const sum=k=>rows.reduce((n,r)=>n+r[k],0);
assert.deepEqual([rows[0].original,rows[0].changed,rows[0].exact],[128,34,13]);
console.log(JSON.stringify({rows,totals,sums:Object.fromEntries(Object.keys(rows[0]).filter(k=>!['seed','eye','qualified','twoStepClean'].includes(k)).map(k=>[k,sum(k)]))},null,2));
