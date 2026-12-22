// JS-008. Run with Node 24 and Python 3. Pass the root of jane-emu at the pinned revision.
// Only the project's generated test world is used. No network or browser.
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict'), cp = require('node:child_process');
const root = path.resolve(process.argv[2] || '../jane-emu', 'jane');
const src = f => path.join(root,'src',f);
const core = require(src('core.js'));
const {makeWNES} = require(src('wnes.js'));
const {Navigator} = require(src('nav.js'));
const WasmNES = Function(fs.readFileSync(src('wasm_adapter.js'),'utf8')+';return WasmNES')();
function agree(a,b){
  if(a==null)return b??null;
  if(b==null)return a;
  return a===b?a:null;
}
function motion(sim,s) {
  sim.load(s);sim.pads[0]=0;sim.runFrame();const diffs=[];
  for(let i=0;i<5;i++){
    const b=sim.frame.slice();sim.runFrame();
    let d=0;for(let p=0;p<b.length;p++)if(b[p]!==sim.frame[p])d++;
    diffs.push(d);
  }
  return diffs.sort((a,b)=>a-b)[2];
}

const archive=path.resolve(process.argv[3]||path.join(__dirname,'../evidence/JS-007'));
const modelFor=i=>JSON.parse(fs.readFileSync(path.join(archive,i+'.json'))).learned;
assert.deepEqual(modelFor(2),modelFor(4));
const [[key,model]]=modelFor(2), title=model.H[0], map=model.H[1], START=8;
assert.equal(key,title);assert.notEqual(title,map);
const label=x=>x===title?'title':x===map?'map':null;
function generate(k){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'js008-'));
  const file=path.join(dir,'world.nes');
  try {
    cp.execFileSync('python3',['-B','-c',[
      'import sys',
      'sys.path.insert(0,sys.argv[1])',
      'import make_world as w',
      "assert w.INTRO_GATE.count('cmp #7')==1",
      "w.INTRO_GATE=w.INTRO_GATE.replace('cmp #7','cmp #'+sys.argv[3])",
      'w.build(sys.argv[2],alive=True,intro=True,walker=True)'
    ].join('\n'),path.join(root,'tests'),file,String(k)]);
    const rom=fs.readFileSync(file);
    if(k===7){
      cp.execFileSync('python3',['-B',path.join(root,'tests/make_world.py'),file,'--alive','--intro','--walker']);
      assert.deepEqual(rom,fs.readFileSync(file));
    }
    return rom;
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
function wait(sim,n){sim.pads[0]=0;for(let i=0;i<n;i++)sim.runFrame();}
function press(nav,sim,state){
  sim.load(state);const frames=nav.act(sim,START),out=nav.look(sim);
  assert(label(out));return {out,frames};
}
// Learn on neutral WASM trajectories. Only the observed START destination enters the search.
function calibrate(nav,stream,probe,boot){
  stream.load(boot);let lo=0,hi=null,anchor,queries=0,frames=0;
  const sample=()=>{
    const r=press(nav,probe,stream.save());frames+=r.frames;queries++;
    return r.out;
  };
  for(let age=64;age<=2560;age+=64){
    wait(stream,64);frames+=64;
    if(sample()===map){hi=age;break;}
    lo=age;anchor=stream.save();
  }
  assert(lo>0&&hi!==null);
  const bracket=[lo,hi];
  while(hi-lo>1){
    const mid=Math.floor((lo+hi)/2);
    stream.load(anchor);wait(stream,mid-lo);frames+=mid-lo;
    if(sample()===title){lo=mid;anchor=stream.save();}else hi=mid;
  }
  return {bracket,T:hi,queries,frames};
}
// T can veto a prediction. It never supplies a destination. Six frames cover motion lookahead.
function decide(h,v,age,T,uncertainty=0){
  const vote=agree(h,v);
  if(!vote)return 'conflictOrEmpty';
  if(age===null||T===null)return 'unverifiedClock';
  if(h===title && age+uncertainty>=T)return 'expired';
  if(h===null && age+uncertainty>=T-6 && age-uncertainty<T)return 'lookahead';
  if(vote===title && age+uncertainty>=T)return 'expired';
  return vote;
}
async function measure(k,transfer){
  const rom=generate(k),wasm=fs.readFileSync(src('nes.wasm'));
  const clone=async()=>new WasmNES(await makeWNES(wasm,rom,core));
  const stream=await clone(),probe=await clone(),cam=await clone(),fresh=await clone();
  const sim=new core.NES(rom),judge=new core.NES(rom);sim.apu.synth=judge.apu.synth=false;
  const boot=sim.save(),nav=new Navigator(stream,{eye:'view'});
  // Frozen JS-007 weak viewer, with zero sprite votes and only VRAM 32..63 masked.
  nav.vw.import({vnoise:Array.from(new Uint8Array(4096).fill(1,32,64)),votes:[],probes:14,ver:1});
  const calibration=calibrate(nav,stream,probe,boot),T=calibration.T;
  const ages=[...new Set([64,127,512,1024,1536,1792,1800,2048,2432,2560,
    ...Array.from({length:33},(_,i)=>T+i-16)])].sort((a,b)=>a-b);
  const rows=[],metrics={};
  for(const prior of [false,true]){
    sim.load(boot);let elapsed=0;
    if(prior){wait(sim,32);elapsed=32+nav.act(sim,START);assert.equal(nav.look(sim),title);}
    for(const age of ages){
      wait(sim,age-elapsed);elapsed=age;
      assert.equal(nav.look(sim),key);
      const s=sim.save(),delta=motion(cam,s),h=model.H[+prior],v=model.V[delta]??null;
      const decisions={
        oldHistory:h,oldMotion:v||'unknown',oldBoth:agree(h,v)||'conflictOrEmpty',
        history:decide(h,null,age,T),motion:decide(null,v,age,T),both:decide(h,v,age,T),
        noSignals:decide(null,null,age,T),unknownClock:decide(h,null,null,T),
        untrustedWorld:decide(h,null,age,null),
        borrowed:decide(h,null,age,transfer??T),
        late8:decide(h,null,age-8,T),bounded8:decide(h,null,age-8,T,8),
        always:'always'
      };
      // Audit all branches on the same snapshot. Only charge a replay where requested.
      const replay=press(nav,fresh,s),actual=press(nav,judge,s);
      assert.deepEqual(replay,actual);
      for(const [name,d] of Object.entries(decisions)){
        const m=metrics[name]??={direct:0,wrong:0,replays:0,replayFrames:0,reasons:{}};
        if(label(d)){m.direct++;m.wrong+=+(d!==actual.out);}
        else {m.replays++;m.replayFrames+=replay.frames;m.reasons[d]=(m.reasons[d]||0)+1;}
      }
      rows.push([age,+prior,delta,label(h),label(v),label(actual.out),
        ...['history','motion','both','borrowed','late8','bounded8'].map(n=>label(decisions[n])||'check')]);
    }
  }
  for(const name of ['history','motion','both','noSignals','unknownClock','untrustedWorld','bounded8','always']){
    const m=metrics[name];
    assert.equal(m.wrong,0,name);assert.equal(m.direct+m.replays,rows.length);
  }
  assert(metrics.oldHistory.wrong>0&&metrics.oldMotion.wrong>0&&metrics.late8.wrong>0);
  if(k===5)assert(metrics.borrowed.wrong>0);
  for(const [age,prior,,,,out] of rows)
    assert.equal(out,prior||age>=T?'map':'title','check sampled switch against JS');
  return {variant:k,calibration,ages:ages.length,tests:rows.length,metrics,rows};
}
async function main(){
  const original=await measure(7),worlds=[original];
  for(const k of [5,9])worlds.push(await measure(k,original.calibration.T));
  const totals={};
  for(const name of Object.keys(original.metrics)){
    const items=worlds.map(w=>w.metrics[name]);
    const sum=x=>items.reduce((n,m)=>n+m[x],0);
    totals[name]={direct:sum('direct'),wrong:sum('wrong'),replays:sum('replays'),replayFrames:sum('replayFrames')};
  }
  const result={totals,id:'JS-008',janeEmu:'4c0f4fcffc4075430e631e8397af9e2d5a37c078',model,key,
    columns:'age priorStart changedPixels historyVote motionVote jsOutcome history motion both borrowed late8 bounded8'.split(' '),
    worlds};
  console.log(JSON.stringify(result));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
