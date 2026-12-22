"""Independent count check for JS-011. Run with Python 3 from any directory."""
from pathlib import Path
import json,heapq,collections
curves=json.loads((Path(__file__).resolve().parents[1]/'evidence'/'JS-011.json').read_text())['curves']
ids=list(range(770))
groups=[ids[i:i+110] for i in range(0,770,110)]
schedules={"original":ids+ids[::-1]+[x for batch in zip(*groups) for x in batch],
           "sequential":ids*3,"grouped":[j for i in range(0,770,55) for j in ids[i:i+55]*3]}
for name,seq in schedules.items():
 assert set(collections.Counter(seq).values())=={3}
 dates=[None]*len(seq);future={}
 for i in range(len(seq)-1,-1,-1):
  dates[i]=future.get(seq[i],len(seq));future[seq[i]]=i
 for cap in range(1,771):
  counts=[]
  for lru in [True,False]:
   mem=collections.OrderedDict();h=0
   for x in seq:
    if x in mem:
     h+=1
     if lru:mem.move_to_end(x)
    else:
     if len(mem)>=cap:mem.popitem(last=False)
     mem[x]=None
   counts.append(h)
  h=0;mem={};heap=[]
  for x,f in zip(seq,dates):
   if x in mem:h+=1
   elif len(mem)==cap:
    while True:
     ago,y=heapq.heappop(heap)
     if mem.get(y)==-ago:
      del mem[y];break
   mem[x]=f
   heapq.heappush(heap,(-f,x))
  counts.append(h)
  assert counts==[curves[name]["hits"][k][cap-1] for k in ["lru","fifo","optimal"]]
 print(name,3*770,"passed")
