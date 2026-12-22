# Example preset file

A house style: an effect stack, a parameterized title animation, and a helper
function. Load with `setVars("example-styles.md");`.

```
# A reusable effect STACK (Round 14 ve stacking).
veTitleLook = glow: radius:220 blendMode:Add,
              sharpen: amount:1;

# A parameterized title animation (Round 11 params).
vaTitlePop(dur1 || 500ms) = animIn: props:[opacity: 0..100, scale: 0.8..1] durationMs: dur1 easing:easeOut,
                            animOut: props:[opacity: 100..0] durationMs: dur1 / 2;

# A helper: jitter a base duration (Round 15 rnd).
fun jitter(base) { return base + rnd(0..120); }
```
