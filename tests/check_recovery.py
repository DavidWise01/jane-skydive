"""JS-003. Run with Python 3 and a local copy of the pinned atom132.py.

Probes the four gaps JS-002 left open, using the unchanged K132 kernel:
  A. an edit that is reversed before return (the check sees only the end state)
  B. a log cut short at the tail (the chain has no external anchor)
  C. two callers sharing one stack (frames carry no owner)
  D. a crash mid-Tangent, rebuilt from the event log alone
Each probe has a control that must pass, so a silent probe cannot look like safety.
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


def chain_ok(log, digest):
    for i, e in enumerate(log):
        if e["hash"] != digest({a: b for a, b in e.items() if a != "hash"}):
            return False
        if e["previous"] != (log[i - 1]["hash"] if i else "0" * 64):
            return False
    return True


def step(k, domain, plan="probe"):
    k.open(domain, "q:" + domain)
    k.extrapolate(plan)
    k.verify(True)


def probe_reverted_edit(Kernel):
    """A. Change the parent, change it back, then return."""
    k = Kernel()
    step(k, "tangent")
    k.execute({"ok": 1})
    k.stack[0]["cursor"] = 20          # an edit the child never sees
    k.stack[0]["cursor"] = 19          # reversed before return
    returns_before = len([e for e in k.log if e["kind"] == "RETURN"])
    k.close()                          # accepted
    accepted = len([e for e in k.log if e["kind"] == "RETURN"]) == returns_before + 1
    logged = any("cursor" in json.dumps(e) for e in k.log)
    # control: the same edit left in place is caught
    c = Kernel()
    step(c, "tangent")
    c.execute({"ok": 1})
    c.stack[0]["cursor"] = 20
    try:
        c.close()
        control = False
    except ValueError as err:
        control = str(err) == "parent drift"
    return {"reverted_edit_accepted": accepted, "edit_in_log": logged, "control_caught": control}


def probe_truncated_log(Kernel, digest):
    """B. Drop the last events. Does the chain still verify?"""
    k = Kernel()
    for d in ("a", "b", "c"):
        step(k, d)
        k.execute({d: 1})
        k.close()
    n = len(k.log)
    tail_cut = [chain_ok(k.log[:m], digest) for m in range(1, n)]
    # control: altering a middle event breaks the chain
    bad = deepcopy(k.log)
    bad[n // 2]["plan"] = "rewritten"
    return {"events": n, "prefixes_that_verify": sum(tail_cut), "prefixes_tested": n - 1,
            "middle_edit_detected": not chain_ok(bad, digest)}


def probe_shared_stack(Kernel):
    """C. Caller A opens a Tangent, caller B opens one on top, A closes."""
    k = Kernel()
    step(k, "A")                       # A's frame, id 1
    step(k, "B")                       # B's frame, id 2, child of A's
    k.execute({"by": "A"})             # A executes the top frame, thinking it is its own
    k.close()
    closed = [e for e in k.log if e["kind"] == "RETURN"][-1]["id"]
    owner_field = any(key in k.stack[-1] for key in ("owner", "caller"))
    return {"frame_A_closed": closed == 1, "frame_B_closed_by_A": closed == 2,
            "owner_field_present": owner_field,
            "B_frame_result": k.stack[-1]["findings"][-1]["result"]}


def rebuild(Kernel, log):
    """Replay events into a fresh kernel without calling the guarded methods."""
    k = Kernel(limit=99)
    by_id = {0: k.stack[0]}
    for e in log:
        kind = e["kind"]
        if kind == "OPEN":
            f = dict(id=e["child"], domain=None, state="OPEN", question=None,
                     parent_hash=e["parent_hash"], findings=[])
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


def probe_crash(Kernel, digest):
    """D. Crash three Tangents deep. Rebuild from the log. Can work resume?"""
    k = Kernel()
    step(k, "Jane")
    step(k, "Lattice")
    step(k, "Evidence")
    k.execute({"unique": 1})
    live = deepcopy(k.stack)
    r = rebuild(Kernel, k.log)
    depth_match = len(r.stack) == len(live)
    states_match = [f["state"] for f in r.stack] == [f["state"] for f in live]
    lost = sorted({key for f in live[1:] for key in ("domain", "question") if f[key] is not None})
    try:
        r.close()
        resumed = True
        reason = None
    except ValueError as err:
        resumed = False
        reason = str(err)
    # control 0: restore only the two fields the log lacks; the same close now succeeds
    patched = rebuild(Kernel, k.log)
    for f, g in zip(patched.stack[1:], live[1:]):
        f["domain"], f["question"] = g["domain"], g["question"]
    try:
        patched.close()
        patched_ok = True
    except ValueError:
        patched_ok = False
    # control 1: a crash with every Tangent already closed rebuilds the root findings exactly
    c = Kernel()
    for d in ("x", "y"):
        step(c, d)
        step(c, d + "-inner")
        c.execute({d: 2})
        c.close()
        c.execute({d: 1})
        c.close()
    closed_ok = rebuild(Kernel, c.log).stack[0]["findings"] == c.stack[0]["findings"]
    # control 2: the live kernel, never crashed, closes normally
    k.close()
    return {"depth_restored": depth_match, "states_restored": states_match,
            "fields_missing_from_log": lost, "rebuilt_close_succeeds": resumed,
            "rebuilt_close_error": reason, "close_after_restoring_two_fields": patched_ok,
            "closed_work_rebuilds_exactly": closed_ok,
            "uncrashed_close_succeeds": True}


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run with assertions enabled")
    Kernel, digest = load(sys.argv[1])
    out = {
        "A_reverted_edit": probe_reverted_edit(Kernel),
        "B_truncated_log": probe_truncated_log(Kernel, digest),
        "C_shared_stack": probe_shared_stack(Kernel),
        "D_crash_rebuild": probe_crash(Kernel, digest),
    }
    a, b, c, d = out.values()
    assert a["control_caught"] and not a["edit_in_log"]
    assert b["middle_edit_detected"] and b["prefixes_that_verify"] == b["prefixes_tested"]
    assert c["frame_B_closed_by_A"] and not c["owner_field_present"]
    assert d["closed_work_rebuilds_exactly"] and d["depth_restored"] and d["states_restored"]
    assert a["reverted_edit_accepted"] and d["close_after_restoring_two_fields"]
    assert not d["rebuilt_close_succeeds"] and d["rebuilt_close_error"] == "parent drift"
    print(json.dumps(out, indent=2))
