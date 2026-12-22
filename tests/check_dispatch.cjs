// JS-005. Extract the actual dispatch block, leave rendering out, substitute observers.
// Only run this on the trusted pinned checkout described in JS-005.md.
'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const page=fs.readFileSync(path.resolve(process.argv[2]||'../jane-emu','jane/src/page.html'),'utf8');
const start=page.indexOf('if(nes&&running&&RFX.mode)');
const end=page.indexOf('  last=now; for(let i=0;i<61440;',start);
assert(start>=0 && end>start);
const dispatch=Function('age','on','modeName','running',`
  let acc=0,last=0,now=17,keyTime=0;
  const nes={}, NAV={on,dirty:false}, RFX={mode:modeName}, performance={now:()=>age}, mode="worker";
  const calls=[];
  function navTick(){calls.push('navTick')}
  function rfxTick(){calls.push('rfxTick')}
  function oneFrame(){calls.push('oneFrame')}
  ${page.slice(start,end)}
  return {calls,dirty:NAV.dirty};
`);
const matrix=[
  [2999,true,null,true,'oneFrame',true],
  [3000,true,null,true,'navTick',false],
  [0,false,'play',true,'rfxTick',false],
  [0,false,'train',true,'rfxTick',false],
  [0,false,'play',false,null,false],
  [3001,false,null,true,'oneFrame',false],
];
for(const [age,on,rfx,running,want,dirty] of matrix){
  const got=dispatch(age,on,rfx,running);
  assert.deepEqual(got,{calls:want?[want]:[],dirty});
  console.log(JSON.stringify({age,on,rfx,running,...got}));
}
