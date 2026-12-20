"""JS-002. Run with Python 3 and a local copy of the pinned atom132.py."""
import hashlib
import json
import sys
from collections import Counter
from copy import deepcopy
from pathlib import Path

SOURCE = "1a5bd5e1d6d34e04e096374e8a18942a86e0c401b9fe646b5b6b8f13a3ba0f4a"


def reject(action, expected):
    try:
        action()
    except ValueError as err:
        assert str(err) == expected, str(err)
    else:
        raise AssertionError("accepted " + expected)


def trace(kernel, depth):
    """The child invokes the same operation before returning to its parent."""
    k = kernel(limit=depth)

    def branch(level):
        before = deepcopy(k.stack[-1])
        k.open("tangent", str(level))
        k.extrapolate("Check the child and return one result")
        k.verify(True)
        if level < depth:
            branch(level + 1)
        else:
            reject(lambda: k.open("extra", "test"), "depth limit")
        k.execute({"level": level})
        # Force a change in the immediate parent at every depth.
        parent = k.stack[-2]
        parent["probe"] = True
        snapshot = deepcopy((k.stack, k.log))
        reject(k.close, "parent drift")
        assert (k.stack, k.log) == snapshot
        del parent["probe"]
        k.close()
        after = deepcopy(k.stack[-1])
        item = after["findings"].pop()
        assert after == before
        assert item["child"] == level and item["result"] == {"level": level}

    branch(1)
    assert len(k.stack) == 1 and k.stack[0]["cursor"] == 19
    children = k.stack[0]["findings"]
    for level in range(1, depth + 1):
        assert len(children) == 1 and children[0]["result"] == {"level": level}
        children = children[0]["nested"]
    assert children == []
    returns = [(e["id"], e["parent"]) for e in k.log if e["kind"] == "RETURN"]
    assert returns == [(i, i - 1) for i in range(depth, 0, -1)]
    return len(returns)


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run with assertions enabled")
    path = Path(sys.argv[1])
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != SOURCE:
        raise SystemExit("Expected the unmodified K132 source at a90ab4e5")
    namespace = {"__name__": "k132", "__file__": str(path)}
    exec(compile(data, str(path), "exec"), namespace)
    original = namespace["run"]()
    assert (original["events"], original["returns"], original["parent_cursor"]) == (50, 10, 19)
    assert Counter(original["blocked"]) == {
        "premature execution": 3, "casual approval": 3, "premature closure": 3,
        "depth overflow": 3, "parent drift": 1,
    }
    depths = range(1, 13)
    total = sum(trace(namespace["Kernel"], d) for d in depths)
    print(json.dumps({"original": {"events": 50, "returns": 10, "blocked": 13},
                      "extended": {"depths": list(depths), "returns": total,
                                   "drift_rejections": total, "overflow_rejections": len(depths),
                                   "root_cursor": 19}}, indent=2))
