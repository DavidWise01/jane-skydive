"""Independent JS-012 simulation audit. Accept a results file or an exported sweep."""
import json
import sys
from pathlib import Path
from collections import OrderedDict, Counter, deque

path = Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).resolve().parents[1]/"evidence"/"JS-012.json"
raw=json.loads(path.read_text())
curves=raw.get("curves",raw)
ids=list(range(770))
worlds=[ids[i:i+110] for i in range(0,770,110)]
orders={
    "original":ids+ids[::-1]+[x for step in zip(*worlds) for x in step],
    "sequential":ids*3,
    "grouped":[i for k in range(0,770,55) for i in ids[k:k+55]*3],
    "shift":ids+ids[-55:]*14+ids[330:385]*14,
}

def verify(order, policy, cap):
    resident=OrderedDict()
    visits=Counter()
    history=deque()
    hits=admit=0
    for item in order:
        if item in resident:
            hits+=1
            resident.move_to_end(item)
        else:
            keep=True
            if len(resident)==cap:
                first=next(iter(resident))
                if policy=="fixed":
                    keep=False
                if policy in ("aging","strict"):
                    keep=visits[item]>visits[first] or (policy=="aging" and visits[first]==0)
                if keep:
                    resident.popitem(last=False)
            if keep:
                admit+=1
                resident[item]=None
        if policy in ("aging","strict"):
            history.append(item)
            visits[item]+=1
            if len(history)>64:
                visits[history.popleft()]-=1
    return hits,admit

for name,order in orders.items():
    assert len(order)==2310 and len(set(order))==770
    for policy in ("strict","aging","fixed","lru"):
        curve=curves[name][policy]
        for cap in range(1,771):
            h=curve["hits"][cap-1]
            a=curve["admissions"][cap-1] if "admissions" in curve else (cap if policy=="fixed" else 2310-h)
            assert verify(order,policy,cap)==(h,a),(name,policy,cap)
    print(name,3080,"matched")
for r in raw.get("runs",[]):
    assert verify(orders[r["order"]],r["policy"],r["cap"])==(r["hit"],r["admit"])
    assert r["frames"]==20*r["admit"]+(20 if r["dualBypass"] else 10)*r["bypass"] and r["wrong"]==0
print("12320 combinations verified")
