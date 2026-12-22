# jane-skydive

An observation log about how similar ideas show up in AI programs. Each entry pairs dated sources with a specific behavior and identifies what the comparison can establish.

## Research log

- [JS-012 · What should Jane keep?](evidence/JS-012.md) — Test selective admission, the cost of bypass and a failed single replay. [Results](evidence/JS-012.json).
- [JS-011 · The cost of forgetting](evidence/JS-011.md) — Vary memory capacity, revisit order and eviction policy while testing the one-byte change. [Results](evidence/JS-011.json).
- [JS-010 · One byte, two memories](evidence/JS-010.md) — Verify once, reuse exact requests and measure when checking costs more than replay. [Results](evidence/JS-010.json).
- [JS-009 · Can Jane trust a borrowed timer?](evidence/JS-009.md) — Check four changed deadlines and two temporary exceptions against fresh replay. [Results](evidence/JS-009.json).
- [JS-008 · When a memory expires](evidence/JS-008.md) — Test START across three intro lengths with missing signals, a delayed clock and a borrowed deadline. [Cases](evidence/JS-008.json).
- [JS-007 · Redundant self-improvement](evidence/JS-007.md) — Learn from button history and visible motion, then test whether both can fail together. [Results](evidence/JS-007/summary.json).
- [JS-006 · Memory inheritance when perception changes](evidence/JS-006.md) — Recheck inherited moves and replay full routes from power-on. [Run the experiment](tests/check_inheritance.cjs) · [Five seeds](evidence/JS-006/summary.json).
- [JS-005 · Jane’s cortex from observation to action](evidence/JS-005.md) — Trace controller ownership and replay the entire map across a change in perception. [Probe](tests/check_cortex.cjs) · [Results](evidence/JS-005-run.json).
- [JS-004 · Who owns the controls when a plan comes back?](evidence/JS-004.md) — Add owners and a complete open record to the test kernel, then ask the same question of Jane EMU's planner and Skydive. [Reproduce](tests/check_owned.py).
- [JS-003 · What the return check cannot see](evidence/JS-003.md) — Probe the K132 stack with an undone edit, a shortened log, two callers and a crash. [Reproduce the 4 probes](tests/check_recovery.py).
- [JS-002 · A Tangent can open a Tangent](evidence/JS-002.md) — Trace the E.V.E. transcript through the K132 stack and compare it with Amazon Q and Kiro. [Reproduce the 12 depth tests](tests/check_tangent.py).
- [JS-001 · Continuous observation and action](#js-001--can-the-agent-keep-watching-while-it-acts) — Compare Jane’s START experiment with Skydive.

## JS-001 · Can the agent keep watching while it acts?

**Recorded December 20, 2026** · [Jane EMU](https://github.com/DavidWise01/jane-emu/tree/1614c5c444d05421c319a2ae127befe302cc56da/jane) × [OpenAI Skydive](https://openai.com/index/meet-skydive/)

Jane had a problem on the title screen. The game could start a demonstration fight on its own. To an agent looking for movement, the demo looked like a real fight. How could Jane tell whether pressing START would make a difference?

Jane’s December build lets the game keep running while background workers explore possible moves. OpenAI describes Skydive receiving live desktop video while its actions are still underway. **Both designs let observation overlap with action.** Jane also gets to rewind a simulated console and try an alternative. The Skydive announcement leaves open how it attributes an outcome to an action.

| Question | Jane EMU v2.0+1 | Skydive as documented by OpenAI |
| --- | --- | --- |
| What can it observe? | Emulated memory for planning and rendered pixels for the START test | Live desktop video, typed instructions and streaming voice |
| What happens while it acts? | Two available workers can split the move evaluations and return a plan for an upcoming frame | The model continues receiving the desktop feed as inputs execute |
| Can the user take over? | The input loop gives the human controller priority | Mouse movement can interrupt the agent |
| Can it try the same moment twice? | Yes, by restoring a saved emulator state | No equivalent replay mechanism is described in the announcement |

[Planning and workers](https://github.com/DavidWise01/jane-emu/blob/1614c5c444d05421c319a2ae127befe302cc56da/jane/src/page.html#L143-L159) · [Human input and action selection](https://github.com/DavidWise01/jane-emu/blob/1614c5c444d05421c319a2ae127befe302cc56da/jane/src/page.html#L318-L338) · [Skydive engineering description](https://openai.com/index/meet-skydive/)

### The START experiment

1. Save one console state. Run 90 frames without input.
2. Restore that state. Hold START for six frames, release it and finish the same 90-frame interval.
3. Compare every fourth pixel in the two final frames. A difference at **3,840 or more of 15,360 sampled positions** meets the 25% threshold. Jane can then attempt START if the controller and timing checks allow it.

The comparison asks whether START changes the screen. A separate test asks whether the player actually entered a fight. It clears prior browser memory and checks for both the ring floor and a game-specific RAM value within 60 seconds. That distinction matters because a different screen could still be another menu.

[Simulation](https://github.com/DavidWise01/jane-emu/blob/1614c5c444d05421c319a2ae127befe302cc56da/jane/src/page.html#L143) · [Decision threshold and timing](https://github.com/DavidWise01/jane-emu/blob/1614c5c444d05421c319a2ae127befe302cc56da/jane/src/page.html#L301-L315) · [Fresh-session test](https://github.com/DavidWise01/jane-emu/blob/1614c5c444d05421c319a2ae127befe302cc56da/jane/tests/t_fresh.py)

### What changed across versions?

The [Jane development notes](https://github.com/DavidWise01/jane-emu/blob/1614c5c444d05421c319a2ae127befe302cc56da/jane/README.md#L204-L216) report these first-visit times from title screen to real fight.

| Build | Reported time | Change |
| --- | ---: | --- |
| v1.9 | 142 s | The demo could fool the motion detector |
| v2.0 | 25 s | Added the paired START experiment |
| v2.0+1 | 15 s | Moved the experiment to the second worker to reduce waiting |

These are developer observations from different runs. The authors withdrew an earlier 42-second baseline because the session had remembered a room. This review checked the source and test criteria without rerunning the cartridge or benchmarking Skydive.

### Dates and evidence

- **December 10** · [Jane merge 1614c5c](https://github.com/DavidWise01/jane-emu/commit/1614c5c444d05421c319a2ae127befe302cc56da) includes the paired experiment and worker scheduling.
- **December 14** · [OpenAI announced Skydive](https://openai.com/index/meet-skydive/), four calendar days after the Jane merge.
- **December 19** · A [Rattletoads maze replay log](https://github.com/sadovsky/rattletoads/blob/7af22b3312cc7d22b859d38288404e664dfbb006/results/phase4/replay-checks.txt) records a related test. The original controller trace passes at frame 1,216. Removing the move at frame 600 makes the same check fail. This checks a recorded route against a specified outcome.
- **December 20** · [The Reddit discussion](https://www.reddit.com/r/hermesagent/comments/1yp1el5/ysk_the_future_of_computing_skydive_rattle/) brought Skydive and Rattletoads into the same conversation.

**Version correction.** The [earlier TOPH Cortex record](https://github.com/DavidWise01/toph-cortex/blob/e3979f324f775efe99c2d92d02e169d617ce1c0f/memory/corpus-spine/research/time-dilation-evidence-skydive-rattletoads-20261220.json) tested Jane’s Perception v60 with synthetic frames. Its recommendation to compare START with no input was already implemented in the separate December Jane EMU build. The older result applies to the detector tested there.

GitHub listed Jane EMU as public on December 20. The merge date and announcement date establish a chronology. They leave the first public availability of Jane’s code, the projects’ development start dates and any influence between teams unknown.
