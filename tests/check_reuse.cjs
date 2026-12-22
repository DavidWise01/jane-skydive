// JS-010. Run with Node 24 and Python 3. Pass the root of jane-emu at the pinned revision.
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

const ref=JSON.parse(fs.readFileSync(path.resolve(process.argv[3]||path.join(__dirname,'../evidence/JS-008.json'))));
assert.equal(ref.id,'JS-008');

const START=8,title=ref.model.H[0],map=ref.model.H[1];
const label=x=>x===title?'title':x===map?'map':null;
function generate(k,shift=false){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'js010-'));
  const file=path.join(dir,'world.nes');
  try {
    cp.execFileSync('python3',['-B','-c',[
      'import sys',
      'sys.path.insert(0,sys.argv[1])',
      'import make_world as w',
      "assert w.INTRO_GATE.count('cmp #7')==1",
      "kind=sys.argv[3]",
      "if kind.isdigit(): w.INTRO_GATE=w.INTRO_GATE.replace('cmp #7','cmp #'+kind)",
      "else:",
      " assert kind in ('window','needle')",
      " hook=' beq nostart\\n lda stage\\n bne tomap'",
      " assert w.INTRO_GATE.count(hook)==1",
      " extra=' lda ilo\\n cmp #1\\n bne regular\\n' if kind=='needle' else ''",
      " w.INTRO_GATE=w.INTRO_GATE.replace(hook,' beq nostart\\n lda ihi\\n cmp #5\\n bne regular\\n'+extra+' jmp tomap\\nregular: lda stage\\n bne tomap')",
      "if sys.argv[4]=='1':",
      " assert kind=='needle'",
      " w.INTRO_GATE=w.INTRO_GATE.replace(' lda ilo\\n cmp #1\\n bne regular',' lda ilo\\n cmp #2\\n bne regular')",
      'w.build(sys.argv[2],alive=True,intro=True,walker=True)'
    ].join('\n'),path.join(root,'tests'),file,String(k),String(+shift)]);
    const rom=fs.readFileSync(file);
    if(k===7){
      cp.execFileSync('python3',['-B',path.join(root,'tests/make_world.py'),file,'--alive','--intro','--walker']);
      assert.deepEqual(rom,fs.readFileSync(file));
    }
    return rom;
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
function wait(sim,n){sim.pads[0]=0;for(let i=0;i<n;i++)sim.runFrame();}

const panel=JSON.parse(fs.readFileSync(process.argv[4]||path.join(__dirname,'../evidence/JS-009.json')));
assert.equal(panel.id,'JS-009');assert.equal(panel.janeEmu,ref.janeEmu);
const wasm=fs.readFileSync(src('nes.wasm'));
const bytes=b=>Buffer.from(b.buffer,b.byteOffset,b.byteLength).toString('base64');
// Lossless for the closed JS save schema in this fixture. Keep exact typed bytes,
// ordered keys and scalar values. Reject unsupported values rather than round them.
function encode(s){
  return JSON.stringify(s,(_,v)=>{
    if(ArrayBuffer.isView(v))return {$type:v.constructor.name,$bytes:bytes(v)};
    if(v===undefined)return {$missing:true};
    if(typeof v==='number'){
      assert(Number.isFinite(v));if(Object.is(v,-0))return {$negativeZero:true};
    }
    if(v&&typeof v==='object')assert(Array.isArray(v)||Object.getPrototypeOf(v)===Object.prototype);
    return v;
  });
}
const same=(a,b)=>!!a&&!!b&&a.out===b.out&&a.frames===b.frames;
const tick=()=>performance.now();
const timing={keys:0,verification:0,baseline:0};
async function world(rom){
  const image=bytes(rom);
  const js=()=>{const n=new core.NES(rom);n.apu.synth=false;return n;};
  const clone=async()=>new WasmNES(await makeWNES(wasm,rom,core));
  const sim=js(),judge=js(),probe=await clone(),audit=await clone();
  const nav=new Navigator(probe,{eye:'view'});
  nav.vw.import({vnoise:Array.from(new Uint8Array(4096).fill(1,32,64)),votes:[],probes:14,ver:1});
  function runner(engine){
    return (s,a)=>{
      engine.load(s);
      const frames=nav.act(engine,a),out=label(nav.look(engine));
      assert(out);return Object.freeze({out,frames});
    };
  }
  return {image,sim,nav,verify:runner(judge),replay:runner(probe),audit:runner(audit)};
}
// Lifetime is one run with a frozen engine, viewer and action timing.
// The same ROM bytes construct both engines and select the namespace.
class Memory{
  #tables=new Map();
  entries=0; keyBytes=0;
  request(w,s,a,fault=''){
    assert(Number.isInteger(a)&&a>=0&&a<=255);
    const t=tick(),key=a+'|'+encode(s);
    const table=this.#tables.get(w.image);
    const hit=table?.get(key);
    timing.keys+=tick()-t;
    if(hit)return {status:'hit',result:hit};
    if(fault==='offline')return {status:'hold'};
    const start=tick(),one=w.replay(s,a);
    let two=w.verify(s,a);
    timing.verification+=tick()-start;
    if(fault==='disagree')two={...two,out:two.out==='title'?'map':'title'};
    if(!same(one,two))return {status:'hold'};
    if(!table){this.#tables.set(w.image,new Map());this.keyBytes+=Buffer.byteLength(w.image);}
    this.#tables.get(w.image).set(key,one);
    this.entries++;this.keyBytes+=Buffer.byteLength(key);
    return {status:'admit',result:one};
  }
}
async function collect(record){
  const w=await world(generate(record.variant)),{sim,nav}=w,boot=sim.save(),rows=[];
  for(const prior of [0,1]){
    sim.load(boot);let elapsed=0;
    if(prior){wait(sim,32);elapsed=32+nav.act(sim,START);}
    for(const [age,p,actual,,frames] of record.panel){
      if(p!==prior)continue;
      wait(sim,age-elapsed);elapsed=age;
      const view=nav.look(sim);assert.equal(view,ref.key);
      rows.push({w,s:sim.save(),age,prior,view,expected:{out:actual,frames},variant:record.variant});
    }
  }
  assert.equal(rows.length,110);return rows;
}
function control(rows,key){
  const seen=new Map();let wrong=0,hits=0;
  for(const r of rows){
    const k=key(r);
    if(seen.has(k)){hits++;if(!same(seen.get(k),r.expected))wrong++;}
    else seen.set(k,r.expected);
  }
  return {hits,wrong,entries:seen.size};
}
async function challenge(needle){
  const first=generate('needle'),second=generate('needle',true);
  assert.equal(first.length,second.length);
  const changedBytes=first.reduce((n,v,i)=>n+(v!==second[i]),0);
  assert.equal(changedBytes,1);
  const b=await world(second);wait(b.sim,1285);
  const a=needle.w,s=needle.s,t=b.sim.save();
  assert.deepEqual(s,t);assert.equal(encode(s),encode(t));
  const cache=new Memory(),trace=[];
  for(const [w,state,action,expected] of [
    [a,s,8,'map'],[b,t,8,'title'],[a,s,8,'map'],[b,t,8,'title'],[a,s,0,'title'],[a,s,0,'title']
  ]){
    const result=cache.request(w,structuredClone(state),action);
    assert.equal(result.result.out,expected);
    assert(same(result.result,w.audit(state,action)));
    trace.push([w===a?'original exception':'shifted exception',action,result.status,expected]);
  }
  assert.deepEqual(trace.map(x=>x[2]),['admit','admit','hit','hit','admit','hit']);
  const unsafe=control([{s,expected:{out:trace[0][3],frames:10}},{s:t,expected:{out:trace[1][3],frames:10}}],r=>encode(r.s));
  assert.equal(unsafe.wrong,1);
  // Exercise hold paths separately so previous hits cannot mask the injected problem.
  const empty=new Memory(),faults=[];
  for(const reason of ['offline','disagree','','']){
    const q=empty.request(a,s,START,reason);
    faults.push([reason||'normal',q.status,empty.entries]);
  }
  assert.deepEqual(faults.map(x=>x.slice(1)),[['hold',0],['hold',0],['admit',1],['hit',1]]);
  return {age:1285,changedBytes,identicalSaves:true,unsafe,trace,faults};
}
async function main(){
  const groups=[];
  for(const w of panel.worlds){groups.push(await collect(w));console.error('loaded',w.variant);}
  const cold=groups.flat(),reverse=[...cold].reverse(),interleaved=[];
  for(let i=0;i<110;i++)for(const g of groups)interleaved.push(g[i]);
  const cache=new Memory(),passes=[],exceptions=[];
  const byWorld=groups.map(g=>({variant:g[0].variant,admit:0,hit:0,wrong:0}));
  for(const [name,rows] of [['cold',cold],['reverse',reverse],['interleaved',interleaved]]){
    const m={name,requests:rows.length,hit:0,admit:0,wrong:0,baselineFrames:0,dualFrames:0};
    for(const r of rows){
      // Copy before lookup. A different object must still find the same memory.
      const s=structuredClone(r.s);
      const q=cache.request(r.w,s,START);
      const start=tick(),fresh=r.w.audit(s,START);
      timing.baseline+=tick()-start;
      assert(same(fresh,r.expected));assert(q.result);
      const bad=Number(!same(q.result,fresh));
      const w=byWorld.find(x=>x.variant===r.variant);
      m[q.status]++;w[q.status]++;w.wrong+=bad;m.wrong+=bad;
      m.baselineFrames+=fresh.frames;
      if(q.status==='admit')m.dualFrames+=2*q.result.frames;
      if(r.age===1285&&!r.prior)exceptions.push([name,r.variant,q.status,q.result.out]);
    }
    assert.equal(m.wrong,0);assert.equal(m.hit,name==='cold'?0:770);
    passes.push(m);console.error('finished',name);
  }
  const timings={...timing};
  const sum=k=>passes.reduce((n,m)=>n+m[k],0);
  const totals=Object.fromEntries(['requests','hit','admit','wrong','baselineFrames','dualFrames'].map(k=>[k,sum(k)]));
  const controls={
    viewAndAction:control(cold,r=>r.view+'|8'),
    ageHistoryAction:control(cold,r=>r.age+'|'+r.prior+'|8'),
    stateAction:control(cold,r=>encode(r.s)+'|8')
  };
  const result={id:'JS-010',janeEmu:ref.janeEmu,totals,passes,byWorld,
    entries:cache.entries,encodedKeyBytes:cache.keyBytes,controls,exceptions,
    challenge:await challenge(cold.find(r=>r.variant==='needle'&&r.age===1285&&!r.prior))};
  console.error('Local panel milliseconds, excluded from deterministic JSON',JSON.stringify(timings));
  console.log(JSON.stringify(result,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
