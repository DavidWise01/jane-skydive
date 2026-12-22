// JS-011. Run with Node 24 and Python 3. Pass the root of jane-emu at the pinned revision.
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
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'js011-'));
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
// Each integer indexes one distinct, exact cartridge/state/START tuple.
// Schedules contain exactly three visits to every tuple. Every miss must be admitted.
function schedules(n=770) {
  const ids=Array.from({length:n},(_,i)=>i);
  const interleaved=ids.map(i=>(i%7)*110+Math.floor(i/7));
  const blocks=[];
  for(let i=0;i<n;i+=55){
    const b=ids.slice(i,i+55);blocks.push(...b,...b,...b);
  }
  return {original:[...ids,...ids.slice().reverse(),...interleaved],
    grouped:blocks,sequential:[...ids,...ids,...ids]};
}
function sweep(seq){
  const N=770, distances=new Int32Array(N),stack=[];
  const counts=new Int32Array(N);
  for(const id of seq){
    counts[id]++;
    const i=stack.indexOf(id);
    if(i>=0){distances[i]++;stack.splice(i,1);}
    stack.unshift(id);
  }
  assert(counts.every(n=>n===3));
  const next=new Int32Array(seq.length),after=new Int32Array(N).fill(seq.length);
  for(let t=seq.length-1;t>=0;t--){const id=seq[t];next[t]=after[id];after[id]=t;}
  const hits={lru:[],fifo:[],optimal:[]};
  let cumulative=0;
  for(let cap=1;cap<=N;cap++){
    // LRU hits exactly when the number of distinct intervening keys is below capacity.
    cumulative+=distances[cap-1];hits.lru.push(cumulative);
    const queue=new Int32Array(cap),seen=new Uint8Array(N);
    let f=0,tail=0,size=0;
    for(const id of seq){
      if(seen[id]){f++;continue;}
      if(size===cap)seen[queue[tail]]=0;else size++;
      seen[id]=1;queue[tail]=id;tail=(tail+1)%cap;
    }
    hits.fifo.push(f);
    // Offline comparison only. On a full miss, discard the resident used furthest ahead.
    const slots=new Int32Array(cap),at=new Int32Array(N).fill(-1),due=new Int32Array(cap);
    let h=0,used=0;
    for(let t=0;t<seq.length;t++){
      const id=seq[t];let j=at[id];
      if(j>=0)h++;
      else{
        if(used<cap)j=used++;
        else{
          j=0;
          for(let i=1;i<cap;i++)if(due[i]>due[j])j=i;
          at[slots[j]]=-1;
        }
        slots[j]=id;at[id]=j;
      }
      due[j]=next[t];
    }
    assert(h>=Math.max(cumulative,f));hits.optimal.push(h);
  }
  const thresholds={};
  for(const [name,arr] of Object.entries(hits)){
    const win=arr.map(h=>h*2>seq.length);
    thresholds[name]={firstWin:win.indexOf(true)+1,winFrom:win.lastIndexOf(false)+2,
      ties:arr.flatMap((h,i)=>2*h===seq.length?[i+1]:[])};
    assert.equal(arr.at(-1),1540);
  }
  return {thresholds,hits};
}
const traces=schedules();
const curves=Object.fromEntries(Object.entries(traces).map(([name,seq])=>[name,sweep(seq)]));

// Bound the number of answers globally across all images. Count the encoded
// image once per resident namespace. Evidence, emulators and test inputs are external.
class Bounded {
  #tables=new Map();
  #order=new Set();
  constructor(cap,policy){
    assert(Number.isInteger(cap)&&cap>0);
    assert(['lru','fifo'].includes(policy));
    this.cap=cap;this.policy=policy;
    this.evictions=0;this.keyBytes=0;this.peakBytes=0;this.peakEntries=0;
  }
  get size(){return this.#order.size;}
  get images(){return this.#tables.size;}
  request(w,s,a,fault=''){
    assert(Number.isInteger(a)&&a>=0&&a<=255);
    const image=w.image,key=a+'|'+encode(s);
    const entry=this.#tables.get(image)?.get(key);
    if(entry){
      if(this.policy==='lru'){this.#order.delete(entry);this.#order.add(entry);}
      return {status:'hit',result:entry.result};
    }
    // Acquire and check the candidate before displacing any resident.
    if(fault==='offline')return {status:'hold'};
    const one=w.replay(s,a);
    let two=w.verify(s,a);
    if(fault==='disagree')two={...two,out:two.out==='title'?'map':'title'};
    if(!same(one,two))return {status:'hold'};
    if(this.size===this.cap){
      const victim=this.#order.values().next().value;
      this.#order.delete(victim);
      const table=this.#tables.get(victim.image);
      assert(table.delete(victim.key));
      this.keyBytes-=Buffer.byteLength(victim.key);
      if(!table.size){this.#tables.delete(victim.image);this.keyBytes-=Buffer.byteLength(victim.image);}
      this.evictions++;
    }
    if(!this.#tables.has(image)){
      this.#tables.set(image,new Map());this.keyBytes+=Buffer.byteLength(image);
    }
    const added={image,key,result:one};
    this.#tables.get(image).set(key,added);this.#order.add(added);
    this.keyBytes+=Buffer.byteLength(key);
    this.peakBytes=Math.max(this.peakBytes,this.keyBytes);
    this.peakEntries=Math.max(this.peakEntries,this.size);
    assert(this.size<=this.cap&&this.images<=this.size);
    return {status:'admit',result:one};
  }
}
function exercise(rows,order,policy,cap){
  const mem=new Bounded(cap,policy),seq=traces[order],seen=new Set();
  let hits=0,misses=0,reloads=0,frames=0,wrong=0;
  const exception=[];
  for(const id of seq){
    const r=rows[id],d=mem.request(r.w,structuredClone(r.s),START);
    assert(d.result);
    if(d.status==='hit')hits++;
    else {misses++;reloads+=+seen.has(id);frames+=2*d.result.frames;}
    seen.add(id);
    wrong+=+!same(d.result,r.expected);
    if(r.variant==='needle'&&r.age===1285&&!r.prior)exception.push([d.status,d.result.out]);
  }
  assert.equal(wrong,0);assert.equal(seen.size,770);
  assert.equal(hits,curves[order].hits[policy][cap-1]);
  assert.equal(misses,770+reloads);assert.equal(frames,20*misses);
  assert.equal(mem.peakEntries,cap);assert.equal(mem.evictions,misses-cap);
  assert.equal(exception.length,3);
  const data={order,policy,cap,hits,misses,reloads,evictions:mem.evictions,wrong,frames,
    peakEntries:mem.peakEntries,peakKeyBytes:mem.peakBytes,exception};
  console.error(JSON.stringify(data));return data;
}
async function faults(needle){
  const a=needle.w,s=needle.s,rom=generate('needle'),other=generate('needle',true);
  assert.equal(rom.length,other.length);
  const changedBytes=rom.reduce((n,v,i)=>n+(v!==other[i]),0);assert.equal(changedBytes,1);
  const b=await world(other);wait(b.sim,1285);
  const t=b.sim.save();assert.deepEqual(s,t);assert.equal(encode(s),encode(t));
  const trials=[];
  for(const policy of ['lru','fifo']){
    const mem=new Bounded(1,policy),events=[];
    function run(w,state,action,fault,status,out,evictions){
      const d=mem.request(w,structuredClone(state),action,fault);
      assert.equal(d.status,status);assert.equal(d.result?.out??null,out);
      if(d.result)assert(same(d.result,w.audit(state,action)));
      assert.equal(mem.evictions,evictions);assert.equal(mem.size,1);assert.equal(mem.images,1);
      events.push([w===a?'A':'B',action,fault||'normal',status,out,evictions]);
    }
    run(a,s,8,'','admit','map',0);
    const before=mem.keyBytes;
    run(b,t,8,'offline','hold',null,0);
    run(b,t,8,'disagree','hold',null,0);
    assert.equal(mem.keyBytes,before);
    run(a,s,8,'','hit','map',0);
    run(b,t,8,'','admit','title',1);
    run(a,s,8,'','admit','map',2);
    run(a,s,0,'','admit','title',3);
    run(a,s,8,'','admit','map',4);
    assert.equal(mem.keyBytes,before);
    trials.push({policy,events});
  }
  return {changedBytes,equalSaves:true,capacity:1,trials};
}
async function main(){
  const rows=[];
  for(const w of panel.worlds){rows.push(...await collect(w));console.error('loaded',w.variant);}
  assert.equal(rows.length,770);
  const ids=new Map();
  let baseline=0;
  for(const r of rows){
    if(!ids.has(r.w.image))ids.set(r.w.image,new Set());
    const set=ids.get(r.w.image),key=encode(r.s);assert(!set.has(key));set.add(key);
    const fresh=r.w.audit(r.s,START);assert(same(r.expected,fresh));
    assert.equal(fresh.frames,10);baseline+=fresh.frames;
  }
  assert.equal(ids.size,7);assert.equal(baseline,7700);ids.clear();
  const controls=await faults(rows.find(r=>r.variant==='needle'&&r.age===1285&&!r.prior));
  const runs=[];
  for(const [schedule,policy,cap] of [
    ['grouped','lru',55],['grouped','lru',54],
    ['original','lru',curves.original.thresholds.lru.firstWin],
    ['original','fifo',curves.original.thresholds.fifo.firstWin]
  ])runs.push(exercise(rows,schedule,policy,cap));
  console.log(JSON.stringify({id:'JS-011',janeEmu:panel.janeEmu,unique:770,requests:2310,
    baselineFrames:3*baseline,curves,runs,controls}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
