'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=process.argv[2]||path.join(__dirname,'../evidence/JS-007');
const records=[1,2,3,4,5].map(i=>JSON.parse(fs.readFileSync(path.join(dir,i+'.json'))));
const sum=(arr,f)=>arr.reduce((total,r)=>total+f(r),0);
const fields=(arr,field)=>Object.fromEntries(Object.keys(arr[0][field]).map(k=>[k,sum(arr,r=>r[field][k])]));
const gaps=[0,1,2,4,8].map(gap=>{
  const a=records.flatMap(r=>r.gaps.filter(i=>i.gap===gap));
  assert(a.length===2 && a.every(i=>i.depth===gap+1 && i.trials===i.correct));
  return {gap,depth:a[0].depth,trials:sum(a,i=>i.trials),correct:sum(a,i=>i.correct)};
});
const gate=records.flatMap(r=>r.gates), timeouts=records.flatMap(r=>r.longWait);
const result={
  seeds:records.map(r=>({seed:r.seed,pairs:r.metrics.trials,edits:r.edits.length,models:r.learned.length,
    activeSaved:r.active.saved,activeTargets:r.active.paths})),
  metrics:fields(records,'metrics'),active:fields(records,'active'),faults:fields(records,'faults'),
  validation:{candidates:gate.length,promoted:gate.filter(x=>x.gate.promote).length,corruptedPromoted:gate.filter(x=>x.flipped.promote).length,
    trials:sum(gate,x=>x.gate.seen),before:sum(gate,x=>x.gate.incumbentWrong),after:sum(gate,x=>x.gate.proposedWrong)},
  gaps,timeouts:timeouts.length,correctReplays:timeouts.filter(t=>t.answer===null&&t.fallback===t.actual).length
};
assert.deepEqual(records.map(x=>x.seed),[1,2,3,4,5]);
assert(records.every(x=>x.active.saved===x.saved.checked && x.active.paths===x.originalTargets));
const {metrics:m,active:a,faults:f}=result;
assert.deepEqual([m.trials,m.originalWrong,m.wrong,m.held,a.saved,a.paths],[3681,4,0,0,402,35]);
assert.equal(f.trials,68);
for(const k of ['noH','noV','bothLostHold','commonWrong','commonRejected'])assert.equal(f[k],f.trials);
assert(f.flipHolds===2*f.trials && f.flipRecovers===f.flipHolds);
assert(result.validation.promoted===2&&!result.validation.corruptedPromoted);
assert(result.timeouts===2 && result.correctReplays===2);
console.log(JSON.stringify(result,null,2));
