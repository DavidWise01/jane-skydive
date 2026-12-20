"""JS-004. Run with Python 3 and a local copy of the pinned atom132.py.

Adds two things to the unchanged K132 kernel by subclassing it:
  1. every frame records an owner, and every step on a frame must name it
  2. the OPEN event records every field the parent digest covers
Then reruns the JS-003 probes. Expected: C refused, D finishes, A and B unchanged
(those two fixes are not applied here). The JS-002 depth trace is rerun as a regression.
"""
import hashlib
import json
import sys
from copy import deepcopy
from pathlib import Path

SOURCE = "1a5bd5e1d6d34e04e096374e8a18942a86e0c401b9fe646b5b6b8f13a3ba0f4a"


def load(path):
    data = Path(path).read_bytes()
    if hashlib.sha256(data).hexdigest() != SOURCE:
        raise SystemExit("Expected the unmodified K132 source at a90ab4e5")
    ns = {"__name__": "k132", "__file__": str(path)}
    exec(compile(data, str(path), "exec"), ns)
    return ns["Kernel"], ns["digest"]


def make_owned(Kernel, digest):
    class Owned(Kernel):
        def _mine(self, owner):
            if len(self.stack) < 2 or self.stack[-1].get("owner") != owner:
                raise ValueError("wrong owner")

        def open(self, domain, question, owner):
            if len(self.stack) - 1 >= self.limit:
                raise ValueError("depth limit")
            frozen = digest(self.stack[-1])
            self.serial += 1
            self.stack.append(dict(id=self.serial, domain=domain, state="OPEN", question=question,
                                   parent_hash=frozen, findings=[], owner=owner))
            self.emit("OPEN", child=self.serial, parent_hash=frozen,
                      domain=domain, question=question, owner=owner)

        def extrapolate(self, plan, owner):
            self._mine(owner)
            super().extrapolate(plan)

        def verify(self, approved, owner):
            self._mine(owner)
            super().verify(approved)

        def execute(self, observations, owner):
            self._mine(owner)
            super().execute(observations)

        def close(self, owner):
            self._mine(owner)
            super().close()

    return Owned


def rebuild(Owned, log):
    """Replay the log into a fresh kernel. Uses only what the log recorded."""
    k = Owned(limit=99)
    by_id = {0: k.stack[0]}
    for e in log:
        kind = e["kind"]
        if kind == "OPEN":
            f = dict(id=e["child"], domain=e.get("domain"), state="OPEN", question=e.get("question"),
                     parent_hash=e["parent_hash"], findings=[], owner=e.get("owner"))
            k.stack.append(f)
            by_id[f["id"]] = f
            k.serial = max(k.serial, f["id"])
        elif kind == "EXTRAPOLATE":
            by_id[e["id"]].update(state="PLANNED", plan=e["plan"])
        elif kind == "VERIFY":
            by_id[e["id"]]["state"] = "VERIFIED"
        elif kind == "EXECUTE":
            by_id[e["id"]].update(state="EXECUTED", result=deepcopy(e["result"]))
        elif kind == "RETURN":
            f = k.stack.pop()
            k.stack[-1]["findings"].append(dict(child=f["id"], result=deepcopy(f["result"]),
                                                nested=deepcopy(f["findings"])))
    k.log = deepcopy(log)
    return k


def step(k, domain, owner):
    k.open(domain, "q:" + domain, owner)
    k.extrapolate("probe", owner)
    k.verify(True, owner)


def fails(fn, msg):
    try:
        fn()
    except ValueError as err:
        return str(err) == msg
    return False


def probe_shared_stack(Owned):
    k = Owned()
    step(k, "A", "A")
    step(k, "B", "B")
    refused_exec = fails(lambda: k.execute({"by": "A"}, "A"), "wrong owner")
    refused_close = fails(lambda: k.close("A"), "wrong owner")
    untouched = k.stack[-1]["state"] == "VERIFIED" and "result" not in k.stack[-1]
    # control: each caller closes its own frame, in order
    k.execute({"by": "B"}, "B"); k.close("B")
    k.execute({"by": "A"}, "A"); k.close("A")
    f = k.stack[0]["findings"][0]
    nested_ok = f["result"] == {"by": "A"} and f["nested"][0]["result"] == {"by": "B"}
    return {"A_refused_on_B_frame_execute": refused_exec, "A_refused_on_B_frame_close": refused_close,
            "B_frame_untouched": untouched, "owners_close_own_frames": nested_ok}


def probe_crash(Owned):
    k = Owned()
    step(k, "Jane", "jane")
    step(k, "Lattice", "jane")
    step(k, "Evidence", "jane")
    k.execute({"unique": 1}, "jane")
    live = deepcopy(k.stack)
    r = rebuild(Owned, k.log)
    stack_identical = r.stack == live
    r.close("jane")
    r.execute({"independent": False}, "jane"); r.close("jane")
    r.execute({"disposition": "request evidence"}, "jane"); r.close("jane")
    # control: the uncrashed kernel, driven the same way, ends identical
    k.close("jane")
    k.execute({"independent": False}, "jane"); k.close("jane")
    k.execute({"disposition": "request evidence"}, "jane"); k.close("jane")
    same_end = r.stack == k.stack
    # known-bad: a log with the OPEN fields stripped must still refuse, as in JS-003
    stripped = deepcopy(k.log[:12])
    for e in stripped:
        if e["kind"] == "OPEN":
            e.pop("domain"); e.pop("question")
    s = rebuild(Owned, stripped)
    still_guards = fails(lambda: s.close("jane"), "parent drift")
    return {"rebuilt_stack_identical": stack_identical, "finished_after_crash": True,
            "matches_uncrashed_run": same_end, "stripped_log_still_refused": still_guards,
            "events": len(k.log)}


def probe_reverted_edit(Owned):
    k = Owned()
    step(k, "t", "x")
    k.execute({"ok": 1}, "x")
    k.stack[0]["cursor"] = 20
    k.stack[0]["cursor"] = 19
    n = len(k.log)
    k.close("x")
    return {"reverted_edit_accepted": len(k.log) == n + 1}


def probe_truncated(Owned, digest):
    k = Owned()
    for d in ("a", "b", "c"):
        step(k, d, d); k.execute({d: 1}, d); k.close(d)
    def ok(log):
        return all(e["hash"] == digest({a: b for a, b in e.items() if a != "hash"})
                   and e["previous"] == (log[i - 1]["hash"] if i else "0" * 64)
                   for i, e in enumerate(log))
    return {"prefixes_that_verify": sum(ok(k.log[:m]) for m in range(1, len(k.log))),
            "prefixes_tested": len(k.log) - 1}


def regression(Owned):
    """JS-002's nested trace, depths 1-12, with owners. Each depth uses its own owner."""
    total = 0
    for depth in range(1, 13):
        k = Owned(limit=depth)
        for lv in range(1, depth + 1):
            step(k, "tangent", "o%d" % lv)
        assert fails(lambda: k.open("extra", "q", "o0"), "depth limit")
        for lv in range(depth, 0, -1):
            k.execute({"level": lv}, "o%d" % lv)
            k.stack[-2]["probe"] = True
            assert fails(lambda: k.close("o%d" % lv), "parent drift")
            del k.stack[-2]["probe"]
            if lv > 1:
                assert fails(lambda: k.close("o%d" % (lv - 1)), "wrong owner")
            k.close("o%d" % lv)
        returns = [(e["id"], e["parent"]) for e in k.log if e["kind"] == "RETURN"]
        assert returns == [(i, i - 1) for i in range(depth, 0, -1)]
        assert k.stack[0]["cursor"] == 19
        total += len(returns)
    return {"depths": 12, "returns_in_order": total}


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run with assertions enabled")
    Kernel, digest = load(sys.argv[1])
    Owned = make_owned(Kernel, digest)
    out = {"C_shared_stack": probe_shared_stack(Owned), "D_crash_rebuild": probe_crash(Owned),
           "A_reverted_edit": probe_reverted_edit(Owned), "B_truncated_log": probe_truncated(Owned, digest),
           "regression_JS002": regression(Owned)}
    c, d, a, b, r = out.values()
    assert all(c.values())
    assert d["rebuilt_stack_identical"] and d["matches_uncrashed_run"] and d["stripped_log_still_refused"]
    assert a["reverted_edit_accepted"] and b["prefixes_that_verify"] == b["prefixes_tested"]
    assert r["returns_in_order"] == 78
    print(json.dumps(out, indent=2))
