Notes: veGlow1 - just normal glow
veColoredGlow1 - colored glow (passed color0, color1)
vaWordAnimator1 - word by word animator, targeted durations 1.8s+, targeted word count 4+
vaAnim1Top + vaAnim1Bottom/vaAnim2Bottom - used together, targeted duration of each layer 1.35s+, both top and bottom should end at the same timing. targeted words on either is 1 and more
vaAnim0Center - targeted duration of layer 1.35s+, targete words 1-3

## EFFECTS

```

veGlow1 = bevelAlpha: edgeThickness:2 lightAngle:-117 intensity:0.32,
          glowTest: radius:618.96875 exposure:0.5 threshold:1 thresholdSmooth:1
                    spread:50 tint:#42a4ff tintMode:"Soft Light" numSteps:128 downsample:100,
          dropShadow: opacity:100 distance:6 angle:68 softness:4,
          dropShadow: opacity:100 distance:6 angle:68 softness:21,
          dropShadow: opacity:45 distance:6 angle:68 softness:61;

veColoredGlow1(color0 || #ff0000, color1 || #ff9e9e) =
  "textureFlux": frequency:11.3341796875 brightness1:3 bgBrightness:1.0056640625
                 color0:color0 color1:color1,
  bevelAlpha: edgeThickness:0.6,
  glowTest: radius:618.96875 exposure:0.4 tintEnable:on tint:color0 tintMode:"Soft Light"
            numSteps:128 downsample:100,
  dropShadow: opacity:100 distance:6 angle:68 softness:4,
  dropShadow: opacity:100 distance:6 angle:68 softness:21,
  dropShadow: opacity:45 distance:6 angle:68 softness:61;

veGlow5pm = glowTest: radius:115.12 exposure:0.15 spread:34.48 tint:#75ff7e
                      tintMode:"Soft Light" numSteps:128 downsample:100,
            dropShadow: opacity:100 distance:6 angle:68.61 softness:4,
            dropShadow: opacity:100 distance:6 angle:68.61 softness:21,
            dropShadow: opacity:45 distance:6 angle:68.61 softness:61.22;

veColoredGlow5pm(color0 || #0dd91a, color1 || #c7ffec) =
  "textureFlux": frequency:10.96 brightness1:3 bgBrightness:1.01
                 color0:color0 color1:color1,
  bevelAlpha: edgeThickness:0.6,
  glowTest: radius:115.12 exposure:0.15 spread:34.48 tintEnable:on tint:color0
            tintMode:"Soft Light" numSteps:128 downsample:100,
  dropShadow: opacity:100 distance:6 angle:68.61 softness:4,
  dropShadow: opacity:100 distance:6 angle:68.61 softness:21,
  dropShadow: opacity:45 distance:6 angle:68.61 softness:61.22;
  
  
```

## functions

```


fun palette(input) {
  return switch(input) {
    1: (#e53935, #ffcdd2);  # red
    2: (#1e88e5, #bbdefb);  # blue
    3: (#43a047, #c8e6c9);  # green
    4: (#fb8c00, #ffe0b2);  # orange
    5: (#8e24aa, #e1bee7);  # purple
    6: (#00acc1, #b2ebf2);  # teal/cyan
    7: (#fdd835, #fff9c4);  # yellow
    8: (#d81b60, #f8bbd0);  # pink
    else: (#1976d2, #90caf9);
  };
}

```

## Color correction

`applyCC1()` — the user SELECTS many clips on the timeline, then calls
`applyCC1();`. It creates ONE adjustment layer spanning the selection's first
frame (min start) to its last frame (max end), on a free track above the
topmost selected clip, and hangs the fixed CC stack on it: sharpen → two
unsharp-mask passes → an advanced-looks grade → a subtle flicker. The whole
thing is one undo. The advancedLooks `lookStack` is a raw JSON string carried
verbatim in a backtick literal (no `\"` escaping).

```

fun applyCC1() {
  cc1 = createAdjustmentLayer: span: selected;
  addEffect(cc1): sharpen amount:0.5;
  addEffect(cc1): unsharpMask amount:1 radius:1;
  addEffect(cc1): unsharpMask amount:0.5 radius:7;
  addEffect(cc1): advancedLooks lookStack:`{"version":1,"inputColorSpace":"rec709","outputColorSpace":"rec709","linearGamma":true,"subjectIndex":0,"tools":[{"uid":"t_d6a65c27-e9ac-498b-9d3c-169ffa880120","type":"exposure","zone":"subject","enabled":true,"params":{"stops":0.45,"strength":100}},{"uid":"t_4be08156-3ab1-4f72-a877-02a8fafe6a96","type":"deflare","zone":"lens","enabled":true,"params":{"amount":28,"size":30,"expComp":0,"strength":100}},{"uid":"t_6a038b38-7238-499c-9947-4f69f7f1d5aa","type":"opticalDiffusion","zone":"matte","enabled":true,"params":{"density":58,"size":30,"highlightsOnly":false,"tint":"#ffffff","strength":41}},{"uid":"t_6a1567b7-e4ad-49b5-8ca0-35d85e025963","type":"diffusion","zone":"matte","enabled":true,"params":{"grade":0,"size":30,"highlightsOnly":false,"tint":"#ffffff","strength":100}},{"uid":"t_07d9603f-60d7-4bd3-be15-3ce1fa0fee7e","type":"diffusion","zone":"matte","enabled":true,"params":{"grade":100,"size":19,"highlightsOnly":false,"tint":"#ffffff","strength":20}},{"uid":"t_adfd5417-7004-4373-9c89-103b5d0d3055","type":"sCurve","zone":"post","enabled":true,"params":{"contrast":0,"midpoint":0.4,"strength":100}},{"uid":"t_1706a73b-3234-40f9-b4c7-efc3693d615a","type":"skyFilter","zone":"post","enabled":true,"params":{"amount":100,"tint":0,"strength":100}},{"uid":"t_3b3ec4ff-bc95-4811-b09c-1e8f2039187c","type":"colorista2Pop","zone":"post","enabled":true,"params":{"pop":100,"size":24,"strength":50}},{"uid":"t_27a6295d-3aa7-45f3-891e-62aef49ae0fb","type":"colorRanges","zone":"post","enabled":true,"params":{"exposure":0,"shadowR":-11,"shadowG":-14,"shadowB":-9,"midR":0,"midG":0,"midB":0,"highR":0,"highG":0,"highB":0,"strength":37}},{"uid":"t_a4647712-2679-4979-a371-3b1c2b07c40a","type":"hueRotation","zone":"post","enabled":true,"params":{"hue":-19,"strength":9}},{"uid":"t_74aed284-efcf-4135-b783-81238c9911a1","type":"fourWayColor","zone":"post","enabled":true,"params":{"exposure":0,"contrast":0,"midpoint":0.5,"width":0.25,"shadowR":0,"shadowG":0,"shadowB":0,"shadowSat":0,"midR":0,"midG":0,"midB":100,"midSat":100,"highR":0,"highG":0,"highB":0,"highSat":0,"masterR":0,"masterG":0,"masterB":-14,"masterSat":39,"strength":2}},{"uid":"t_9764e9ad-e7ed-4622-9977-d781c6070835","type":"channelMixer","zone":"post","enabled":true,"params":{"redR":200,"redG":5,"redB":13,"greenR":7,"greenG":100,"greenB":54,"blueR":40,"blueG":-7,"blueB":100,"monochrome":false,"strength":6}}]}`;
  addEffect(cc1): flicker rate:5 strength:15;
}

```

## Animations

```

vaWordAnimator1 = const: props:[scale: 1..1.1] constMode:span scope:layer,

                   animIn: props:[opacity: 0..1] durationMs:750 easing:linear scope:word stagger:{ms:175},

                   const: props:[rotation: 3..30] selectors:[{kind:wiggly, minAmount:0, maxAmount:1, wigglesPerSec:4, spatialPhase:0.6}],

                   animOut: props:[scale: 1..0] durationMs:450 stagger:{ms:0};



vaAnim1Top = animIn: props:[tracking: 15..0] durationMs:1011.25 easing:easeInOut scope:layer stagger:{order:"center-out"},

                animIn: props:[positionY: -25..0 (easeOut)] durationMs:2000 easing:easeInOut scope:layer,

                animIn: props:[opacity: 0..1] durationMs:300 easing:easeIn scope:layer,

                animOut: props:[opacity: 1..0] durationMs:480 easing:easeOut stagger:{ms:30, order:"reverse"};

vaAnim1Bottom = animIn: props:[tracking: 15..0] durationMs:1011.25 easing:easeInOut scope:layer stagger:{order:"center-out"},

             animIn: props:[positionY: 10..0 (easeOut)] durationMs:2000 easing:easeInOut scope:layer,

             animIn: props:[opacity: 0..1] durationMs:300 easing:easeIn scope:layer,

             animOut: props:[opacity: 1..0] durationMs:481.328125 easing:easeOut stagger:{ms:30, order:"reverse"};

vaAnim2Bottom = animIn: props:[tracking: 15..0] durationMs:1011.25 easing:easeInOut scope:layer stagger:{order:"center-out"},

                animOut: props:[opacity: 1..0] durationMs:481.328125 easing:easeOut stagger:{ms:30, order:"reverse"},

                animIn: props:[positionX: -255.9375..0, opacity: 0..1 (linear)] durationMs:1775 stagger:{ms:35.5},

                animIn: props:[scale: 0..1, opacity: 0..1 (linear)] durationMs:1000 stagger:{ms:20},

                animOut: props:[positionX: 0..255, opacity: 1..0 (linear)] durationMs:1028.140869140625 stagger:{ms:20.5628173828125, order:"reverse"},

                const: props:[scale: 0.9..1] constMode:span scope:layer;

vaAnim0Center = animOut: props:[opacity: 1..0] durationMs:481.328125 easing:easeOut stagger:{ms:30, order:"reverse"},

                animIn: props:[opacity: 0..1] durationMs:1344.2578125,

                const: props:[scale: 0.95..1.05] constMode:span scope:layer;

vaWWCap1 = animIn: props:[scale: 0.8..1] durationMs:350 scope:layer,

           const: props:[scale: 1..1.1] constMode:span scope:layer,

           animOut: props:[scale: 1..1.1] durationMs:350 scope:layer;

```

## WWcaptions — select layers → `WWcaptions();`

The user SELECTS one or more text/caption layers on the timeline, then calls
`WWcaptions();`. For EVERY selected layer it, as ONE undo:

- hangs the `vaWWCap1` animator (scale pop-in → span hold → pop-out) on it;
- adds the plain `veGlow1` glow;
- colors ONE **random word** of that layer's own text in one **random palette
  colour** — the `randomWord` token picks a uniform whitespace-separated,
  punctuation-stripped word from the CLIP's live text at execute time (so each
  selected caption draws its own word), and `palette(rnd(1..8))` reuses the
  shared palette (its vivid `color0`) for the fill. Both draws are per-layer
  independent.

`randomWord` is only meaningful inside `forAll(clips(…))` (it needs a concrete
target clip whose text it reads); the word is resolved against that clip, never
guessed at author time.

```

fun WWcaptions() {
  forAll(clips(selected)) {
    (vWwC0, vWwC1) = palette(rnd(1..8));
    setAnim: vaWWCap1;
    addEffect: veGlow1;
    styling: randomWord vWwC0;
  }
}

```

## WWtext — build WW captions from `(text, msIn)` rows → `WWtext(vtCaps);`

Unlike `WWcaptions()` (which decorates already-selected layers), `WWtext` is the
procedural build-from-scratch form: you pass only source text + start timing,
exactly like simple-editing.md's `simpleText`. The `(text, msIn)` table is
gapless — each caption runs to the next row's `msIn`; the last runs `vWwTailMs`
ms (ships 2000, retune below). All captions ride ONE shared placeholder
(`no_overwrite`). Created captions get `font:"LEMON MILK"` + `size:62` +
UPPERCASE; color inherits the editor's default — the WW look is the `vaWWCap1`
anim + `veGlow1` + the one random-word palette colour, not a text style.

```

vWwTailMs = 2000;

fun WWtext(caps) {
  ph = create_text_placeholder:
    start_time_ms: tableMin(caps, msIn)
    duration_ms: (tableMax(caps, msIn) + vWwTailMs) - tableMin(caps, msIn)
    no_overwrite: true;

  forAll(caps) {
    t = createText: text inside: ph
      font:"LEMON MILK" size:62
      palign: center
      at: msIn
      dur: cond { hasNext: next.msIn - msIn; else: vWwTailMs; };
    setMetrics(t): case: upper;
    (vWwC0, vWwC1) = palette(rnd(1..8));
    setAnim(t): vaWWCap1;
    addEffect(t): veGlow1;
    styling(t): randomWord vWwC0;
  }
}

```

~~~
setVars("ae-editing.md");
vtCaps(text, msIn) = {
  "HELLO", 0;
  "WORLD", 1500;
  "GOODBYE", 3000;
};
WWtext(vtCaps);
~~~

## zoomIn1 — capture selection → `zoomIn1(vArray);`

The user captures the selected clips' windows into an array, then passes it in:

~~~
vArray = get { clips(selected) -> inMs, outMs; };
zoomIn1(vArray);
~~~

For EVERY row the function creates one adjustment layer spanning exactly
`[inMs, outMs]`, placed ABOVE the topmost overlapping clip, carrying the
registry `zoom` effect keyframed from `1 + vZoomIn1PerSec × duration-in-seconds`
at the layer's start (a 5s clip starts at 1.05) down to `vZoomIn1Start` at its
end, ease-in-out interpolation on the end keyframe. The two vars are the user's
tuning knobs.

Note the keyframe-ease spelling: keyframe curves are snake_case
(`ease_in_out`) — the camelCase `easeInOut` is the separate ANIMATOR spelling
and silently degrades to linear on a keyframe.

```

vZoomIn1Start = 0.95;
vZoomIn1PerSec = 0.01;

fun zoomIn1(arr) {
  forAll(arr) {
    z = createAdjustmentLayer: at: inMs dur: (outMs - inMs);
    addEffect(z): zoom zoom: { @0ms (1 + vZoomIn1PerSec * ((outMs - inMs) / 1000)), @(outMs - inMs) vZoomIn1Start (ease_in_out) };
  }
}

```

## Animation duration padding (the user fills these; Claude never touches them)

Each animation grows its clip **outward** around Claude's `[msIn, msOut]`
window so the window's centre never moves — the lead-in is added BEFORE `msIn`
and the tail AFTER `msOut`. `animateV1` reads the row's `anim` and applies that
anim's pair:

- `newStart    = msIn − vAddStart<Anim> + vMove<Anim>`   (clamped to ≥ 0)
- `newDuration = (msOut − msIn) + vAddStart<Anim> + vAddEnd<Anim>`

`vMove<Anim>` then shifts the WHOLE clip (start AND end together, duration
unchanged) by that many ms — a pure time offset applied after the grow-outward
padding: `+1000` lands the caption 1000ms later, `−1000` 1000ms earlier. Every
pair (and every `vMove`) ships at `0` — the user tunes the real lead-in/tail
and offset per animation; Claude leaves them alone.

e.g. a 5000→6000 (1000ms) row tagged `vaAnim1Top` with `vAddStartAnim1Top:600`
and `vAddEndAnim1Top:400` becomes 4400→6400 (2000ms).

```

vAddStartAnim1Top = 400;       vAddEndAnim1Top = 600;
vAddStartAnim1Bottom = 400;    vAddEndAnim1Bottom = 600;
vAddStartAnim2Bottom = 400;    vAddEndAnim2Bottom = 600;
vAddStartAnim0Center = 300;    vAddEndAnim0Center = 700;
vAddStartWordAnimator1 = 150;  vAddEndWordAnimator1 = 300;

vMoveAnim1Top = 200;
vMoveAnim1Bottom = 200;
vMoveAnim2Bottom = 200;
vMoveAnim0Center = 200;
vMoveWordAnimator1 = 0;

# ── Caption text styles (captured from the user's real project — values are
# EXACT, do not round). Each style is a (font, size, placeholderOffsetPx,
# wrapPx) tuple; every caption additionally gets valign:middle + case:uppercase
# (applied inside animateV1). The user retunes fonts/sizes/offsets HERE.

fun styleAnim1Top() {
  return ("Altone Trial", 55, -10, 1600);
}

fun styleWordAnimator1() {
  return ("Altone Trial", 64, 0, 800);
}

# Bottom captions (vaAnim1Bottom / vaAnim2Bottom): WEIGHTED roll out of 7,
# re-drawn independently for EVERY caption row — cases 1/2/6/7 (4/7) are the
# Altone default; 3 / 4 / 5 (1/7 each) are the alternates.
fun styleBottomRoll() {
  return switch(rnd(1..7)) {
    1: ("Altone Trial", 50, -10, 1600);
    2: ("Altone Trial", 50, -10, 1600);
    3: ("Extra Beige", 55, -15, 1600);
    4: ("Designer", 55, -15, 1600);
    5: ("KOTRA_BOLD", 55, -15, 1600);
    6: ("Altone Trial", 50, -10, 1600);
    7: ("Altone Trial", 50, -10, 1600);
  };
}

# Center captions (vaAnim0Center): UNIFORM roll, 1/4 each, offset 0.
fun styleCenterRoll() {
  return switch(rnd(1..4)) {
    1: ("Altone Trial", 58, 0, 800);
    2: ("Extra Beige", 58, 0, 800);
    3: ("KOTRA_BOLD", 62, 0, 800);
    4: ("Designer", 58, 0, 800);
  };
}

```

## Caption styling helpers (Claude-authored)

`styleColor()` draws `rnd(1..10)` → one highlight color for the highlighted
word(s). `glowPair()` draws `rnd(1..10)` → a `(color0, color1)` pair for
`veColoredGlow1` (its two real params). Both re-roll on every call, so they
draw independently for every caption inside `animateV1`.

```

fun styleColor() {
  return switch(rnd(1..10)) {
    1: #ff5252;   2: #ff4081;   3: #e040fb;   4: #7c4dff;   5: #536dfe;
    6: #40c4ff;   7: #64ffda;   8: #b2ff59;   9: #ffeb3b;   10: #ffab40;
    else: #ffffff;
  };
}

fun glowPair() {
  return switch(rnd(1..10)) {
    1: (#e53935, #ffcdd2);   2: (#1e88e5, #bbdefb);   3: (#43a047, #c8e6c9);
    4: (#fb8c00, #ffe0b2);   5: (#8e24aa, #e1bee7);   6: (#00acc1, #b2ebf2);
    7: (#fdd835, #fff9c4);   8: (#d81b60, #f8bbd0);   9: (#3949ab, #c5cae9);
    10: (#00897b, #b2dfdb);  else: (#1976d2, #90caf9);
  };
}

```

## animateV1 (Claude picks the anim; the function only applies it)

`animateV1(captions)` is a PROCEDURAL function: call it as a statement and it
emits the whole styled-caption timeline as ONE undo. It does **zero** editorial
guessing — **Claude** reads the transcript, groups words into caption texts, and
CHOOSES the `anim` for every row. The function just mechanically applies that
choice per caption:

- reads the row's `anim` (one of the real presets — `vaAnim1Top` /
  `vaAnim1Bottom` / `vaAnim2Bottom` / `vaAnim0Center` / `vaWordAnimator1`) via a
  spec-valued `switch(anim)` and hangs that animator on the caption;
- applies that anim's **grow-outward padding**: the clip starts at
  `msIn − vAddStart<Anim>` and runs `(msOut − msIn) + vAddStart<Anim> +
  vAddEnd<Anim>`, so Claude's `[msIn, msOut]` window stays centred (negative
  starts clamp to 0);
- places it in the shared placeholder with the alignment the anim's NAME
  implies — `*Top` → `above`, `*Bottom` → `below`, everything else `center` —
  plus the rolled style's `offsetPx`;
- APPLIES THE ANIM'S TEXT STYLE (the `styleAnim1Top` / `styleBottomRoll` /
  `styleCenterRoll` / `styleWordAnimator1` table next to the vAdd/vMove vars):
  font + size at creation, then `valign: middle` + `case: upper` — BEFORE the
  per-word coloring, so the style never wipes the hl colors;
- styles the highlighted word(s) (`hl`, `hl2`) and adds a random glow.

ALL captions live inside **ONE** shared text placeholder, created BEFORE the
loop spanning `tableMin(captions, msIn)` … `tableMax(captions, msOut)`, placed
**`no_overwrite`** so it never clobbers. An overlapping `*Top`/`*Bottom` pair
naturally shares the placeholder (one child `above`, one `below`).

```

fun animateV1(captions) {
  ph = create_text_placeholder:
    start_time_ms: tableMin(captions, msIn)
    duration_ms: tableMax(captions, msOut) - tableMin(captions, msIn)
    no_overwrite: true;

  forAll(captions) {
    (vCapFont, vCapSize, vCapPhOffset, vCapWrap) = switch(anim) {
      "vaAnim1Top":      styleAnim1Top();
      "vaAnim1Bottom":   styleBottomRoll();
      "vaAnim2Bottom":   styleBottomRoll();
      "vaAnim0Center":   styleCenterRoll();
      "vaWordAnimator1": styleWordAnimator1();
    };

    thisText = createText: text inside: ph
      font: vCapFont size: vCapSize valign: middle wrap: vCapWrap
      at: switch(anim) {
        "vaAnim1Top":      msIn - vAddStartAnim1Top + vMoveAnim1Top;
        "vaAnim1Bottom":   msIn - vAddStartAnim1Bottom + vMoveAnim1Bottom;
        "vaAnim2Bottom":   msIn - vAddStartAnim2Bottom + vMoveAnim2Bottom;
        "vaAnim0Center":   msIn - vAddStartAnim0Center + vMoveAnim0Center;
        "vaWordAnimator1": msIn - vAddStartWordAnimator1 + vMoveWordAnimator1;
      }
      dur: switch(anim) {
        "vaAnim1Top":      (msOut - msIn) + vAddStartAnim1Top + vAddEndAnim1Top;
        "vaAnim1Bottom":   (msOut - msIn) + vAddStartAnim1Bottom + vAddEndAnim1Bottom;
        "vaAnim2Bottom":   (msOut - msIn) + vAddStartAnim2Bottom + vAddEndAnim2Bottom;
        "vaAnim0Center":   (msOut - msIn) + vAddStartAnim0Center + vAddEndAnim0Center;
        "vaWordAnimator1": (msOut - msIn) + vAddStartWordAnimator1 + vAddEndWordAnimator1;
      }
      palign: switch(anim) {
        "vaAnim1Top":      above;
        "vaAnim1Bottom":   below;
        "vaAnim2Bottom":   below;
        "vaAnim0Center":   center;
        "vaWordAnimator1": center;
      }
      offset: vCapPhOffset;

    setMetrics(thisText): case: upper;

    styling(thisText): hl styleColor() hl2 styleColor();

    setAnim(thisText): switch(anim) {
      "vaAnim1Top":      vaAnim1Top;
      "vaAnim1Bottom":   vaAnim1Bottom;
      "vaAnim2Bottom":   vaAnim2Bottom;
      "vaAnim0Center":   vaAnim0Center;
      "vaWordAnimator1": vaWordAnimator1;
    };

    vEffectVar = rnd(1..2);
    (vG0, vG1) = glowPair();
    addEffect(thisText): switch(vEffectVar) {
      1: veGlow1;
      2: veColoredGlow1(color0=vG0, color1=vG1);
    };
  }
}

```

## Array spec — Claude authors the table (animation included)

Get the words with `get sequence(selected): transcript:advanced;` — per-word
`[text, msIn, msOut]` JSON in timeline ms. Then Claude does the editorial work:
**FIX** any bad word timings, **GROUP** the words into caption texts, and for
EACH caption **CHOOSE** the `anim`. Build ONE table `vtCaptions` **sorted by
`msIn`** and call `animateV1(vtCaptions);`. Every row is one caption; timing is
ms.

| Column | Type   | Meaning |
|--------|--------|---------|
| `text` | string | caption text (`br` inside the string forces a line break) |
| `msIn` | number | caption start, ms (the window Claude wants centred) |
| `msOut`| number | caption end, ms (clip length before padding = `msOut - msIn`) |
| `anim` | string | the animation preset — one of `"vaAnim1Top"`, `"vaAnim1Bottom"`, `"vaAnim2Bottom"`, `"vaAnim0Center"`, `"vaWordAnimator1"`. This choice IS the placement (Top→above, Bottom→below, else center) and drives the grow-outward padding. |
| `hl`   | string | the highlighted word (exact, punctuation-stripped) |
| `hl2`  | string | second highlighted word (only when the caption has >3 words); otherwise repeat `hl` |

### apply-style step — per-anim style table, weighted for bottom

`animateV1` styles every caption from the row's `anim` alone — nothing for
Claude to author here. Each style is `(font, size, placeholderOffsetPx)`; all
captions also get `valign: middle` + `case: upper` (uppercase):

| anim | style |
|------|-------|
| `vaAnim1Top` | always Altone Trial 55, above, offset −10 |
| `vaAnim1Bottom` / `vaAnim2Bottom` | WEIGHTED roll per row (out of 5): 2/5 Altone Trial 55 offset −10; 1/5 Extra Beige 64.451171875 offset −15; 1/5 Designer 64.451171875 offset −15; 1/5 KOTRA_BOLD 68.87890625 offset −15 |
| `vaAnim0Center` | UNIFORM roll per row (1/4 each): Altone Trial 62 · Extra Beige 62 · KOTRA_BOLD 68 · Designer 62 — offset 0 |
| `vaWordAnimator1` | always Altone Trial 64.78515625, center, offset 0 |

Rolls re-draw INDEPENDENTLY for every caption row (each bottom/center caption
rolls its own style). The values live in the `styleAnim1Top` /
`styleBottomRoll` / `styleCenterRoll` / `styleWordAnimator1` functions next to
the vAdd/vMove vars — retune them there, not in `animateV1`.

Choosing `anim` (the Notes at the very top of this file are the guide):

- `vaAnim1Top` + `vaAnim1Bottom`/`vaAnim2Bottom` — a PAIR: two captions that
  share the same `msOut` and overlap in time. Tag the upper line `vaAnim1Top`,
  the lower `vaAnim1Bottom` (or `vaAnim2Bottom`). Each ≥ ~1.35s; 1+ words each.
- `vaAnim0Center` — a lone centred caption, 1–3 words, ≥ ~1.35s.
- `vaWordAnimator1` — a word-by-word reveal, 4+ words, ≥ ~1.8s.

```

vtCaptions(text, msIn, msOut, anim, hl, hl2) = {
  "quick sharp punch", 0, 1500, "vaAnim0Center", "punch", "punch";
  "the whole crowd went absolutely wild", 1500, 3800, "vaWordAnimator1", "wild", "crowd";
  "top line reads first", 4000, 6000, "vaAnim1Top", "first", "first";
  "bottom line lands with it", 4000, 6000, "vaAnim1Bottom", "lands", "lands";
};

```

~~~
animateV1(vtCaptions);
~~~

**The ONE ordering rule:** sort rows by `msIn`. A `*Top`/`*Bottom` pair is just
two rows with the same `msIn`/`msOut` and matching Top/Bottom anims — the shared
placeholder stacks them `above`/`below` automatically. There is no neighbour
magic and no guessing: the `anim` you tag on the row is exactly what you get.

## KR set — styles + animators (user-authored values; do not retune)

Naming note: the user's working names map onto the DSL grammar as
`kr_text1` → `krText1()` / `kr_text1up` → `krText1Up()` (callable style
functions — select layers, then `krText1();`) and `kr_anim1…` →
`vaKrAnim1` / `vaKrAnim2` / `vaKrAnim3` / `vaKrAnim1Top` / `vaKrAnim1Bottom`
(anim vars need the `va` prefix). Apply an animator to the selection with
`edit { forAll(clips(selected)) { setAnim: vaKrAnim1; } }`.

```

fun krText1() {
  forAll(clips(selected)) {
    setText: font:"KOTRA_BOLD" size:92 valign:middle;
  }
}

fun krText1Up() {
  forAll(clips(selected)) {
    setText: font:"KOTRA_BOLD" size:62 valign:middle;
  }
}

vaKrAnim1 = animIn: props:[positionX: -120..0, opacity: 0..1 (linear)] durationMs:750 stagger:{ms:45},

            animIn: props:[scale: 0.30874999999999997..1, opacity: 0..1 (linear)] durationMs:825 easing:back stagger:{ms:52.5},

            animOut: props:[blur: 0..16, opacity: 1..0 (linear)] durationMs:700,

            const: props:[scale: 1..1.1] constMode:span scope:layer;

vaKrAnim2 = const: props:[scale: 1..1.1] constMode:span scope:layer,

            animIn: props:[opacity: 0..1] durationMs:1 easing:step stagger:{ms:75},

            animOut: props:[scale: 1..0, opacity: 1..0 (linear)] durationMs:275 stagger:{ms:16.5, order:"reverse"};

vaKrAnim3 = const: props:[scale: 1..1.1] constMode:span scope:layer,

            animIn: props:[opacity: 0..1] durationMs:775 scope:word stagger:{ms:186},

            animOut: props:[positionX: 0..120, opacity: 1..0 (linear)] stagger:{ms:30, order:"reverse"};

vaKrAnim1Top = const: props:[scale: 1..1.1] constMode:span scope:layer,

               animIn: props:[positionY: 97.87890625..0] scope:layer,

               animIn: props:[opacity: 0..1] durationMs:300 scope:layer,

               animOut: props:[rotation: 0..90, opacity: 1..0 (linear)] durationMs:550 stagger:{ms:35};

vaKrAnim1Bottom = const: props:[scale: 1..1.1] constMode:span scope:layer,

                  animOut: props:[opacity: 1..0] durationMs:600 scope:word stagger:{ms:120},

                  animIn: props:[positionY: -100..0] durationMs:750 scope:layer,

                  animIn: props:[opacity: 0..1] scope:layer;

# ── caption-anim slots 1..7 (real bodies; used by the caption-anim
# assignment script — see the captionPlan design).
vaAnim1 = animIn: props:[scale: 0..1] durationMs:2000 stagger:{ms:60},
          animOut: props:[scale: 1..0] durationMs:2000 stagger:{ms:60, order:"reverse"},
          const: props:[rotation: -50..45.33] constMode:span selectors:[{kind:wiggly, mode:difference, minAmount:0, maxAmount:0.2, wigglesPerSec:1, temporalPhase:360}],
          const: props:[scale: 0.05..0.05] scope:layer;

vaAnim2 = animOut: props:[scale: 1..0] stagger:{ms:120, order:"reverse"},
          animIn: props:[opacity: 0..1] durationMs:2000 stagger:{ms:60},
          animIn: props:[scale: 0..1] stagger:{ms:120},
          const: props:[rotation: -15..15] constMode:span selectors:[{kind:wiggly, mode:difference, minAmount:0, maxAmount:0.2, wigglesPerSec:1, temporalPhase:360}],
          const: props:[scale: 0.1..0.1] scope:layer;

vaAnim3 = const: props:[scale: 0.95..1.1] constMode:span scope:layer,
          animIn: props:[opacity: 0..1] durationMs:550 stagger:{ms:50},
          animIn: props:[blur: 20..0] durationMs:550,
          animIn: props:[tracking: -25..0] durationMs:2000 scope:layer,
          const: props:[tracking: 2..-2 (linear)] constMode:span,
          animOut: props:[opacity: 1..0 (easeIn)] durationMs:550 stagger:{ms:50, order:"reverse"},
          animOut: props:[blur: 0..20] durationMs:550 stagger:{ms:50},
          animOut: props:[tracking: 0..25] durationMs:2000 scope:layer;

vaAnim4 = animIn: props:[scale: 0..1] scope:word stagger:{ms:300},  # bezier easing omitted
          animOut: props:[scale: 1..0] stagger:{ms:0},  # bezier easing omitted
          const: props:[scale: 0.05..0.05] scope:layer;

vaAnim5 = animIn: props:[opacity: 0..1] easing:linear scope:word stagger:{ms:300},
          const: props:[scale: 0.05..0.05] scope:layer,
          animOut: props:[scale: 1..0] durationMs:400 stagger:{ms:20, order:"reverse"},
          animOut: props:[opacity: 1..0] durationMs:400 scope:layer;

vaAnim6 = animIn: props:[opacity: 0..1] durationMs:1333 stagger:{ms:40.18},
          const: props:[positionY: -30.77..36.98] constMode:span easing:easeInOut scope:layer,
          const: props:[tracking: 2..-2 (linear)] constMode:span,
          animOut: props:[opacity: 1..0 (easeIn)] durationMs:1333 offsetMs:1000 stagger:{order:"reverse"};

vaAnim7 = animIn: props:[opacity: 0..1] durationMs:1333 stagger:{ms:40.18},
          const: props:[positionY: 37..-31] constMode:span easing:easeInOut scope:layer,
          const: props:[tracking: 2..-2 (linear)] constMode:span,
          animOut: props:[opacity: 1..0 (easeIn)] durationMs:1333 offsetMs:1000 stagger:{order:"reverse"};

# per-anim clip padding: ms added BEFORE word1 start / AFTER last word end
# when the assignment script creates each caption clip.
vAnim1PadBeforeMs = 500;  vAnim1PadAfterMs = 500;
vAnim2PadBeforeMs = 400;  vAnim2PadAfterMs = 400;
vAnim3PadBeforeMs = 350;  vAnim3PadAfterMs = 350;
vAnim4PadBeforeMs = 100;  vAnim4PadAfterMs = 400;
vAnim5PadBeforeMs = 100;  vAnim5PadAfterMs = 500;
vAnim6PadBeforeMs = 100;  vAnim6PadAfterMs = 1000;
vAnim7PadBeforeMs = 100;  vAnim7PadAfterMs = 1000;

# ── caption glow presets (assignment script). glowColored: color0 doubles as
# the deep-glow tint (tint:color0, tintEnable on). glowNormal's tint is
# faithful-to-dump (no tintEnable — inert until told otherwise).
veGlowNormal = glowTest: radius:194.61 exposure:0.21 aspectAngle:5.43 tint:#00ff1e numSteps:128 downsample:100,
               dropShadow: opacity:100 distance:6 angle:68.61 softness:4,
               dropShadow: opacity:100 distance:6 angle:68.61 softness:21;

veGlowColored(color0 || #0dd91a, color1 || #c7ffec) = textureFlux: frequency:10.96 brightness1:3 bgBrightness:1.01 color0:color0 color1:color1,
               bevelAlpha: edgeThickness:0.6,
               glowTest: radius:115.12 exposure:0.15 spread:34.48 tintEnable:on tint:color0 tintMode:"Soft Light" numSteps:128 downsample:100,
               dropShadow: opacity:100 distance:6 angle:68.61 softness:4,
               dropShadow: opacity:100 distance:6 angle:68.61 softness:21,
               dropShadow: opacity:45 distance:6 angle:68.61 softness:61.22;

# ── caption per-anim STYLES (data for the assignment fun; "VARRIED" = weighted
# random font/size pick per caption). All: tracking 7.5 (anim6: 7), valign
# middle, case uppercase.
#   anim1: 20% each — "Extra Beige" 115px / "Komika Axis" 85px / "Lasters" 105px
#          / "Walaweh" 115px / "Toasty Milk" 110px
#   anim2: 40% "Gobold Bold" 115px / 40% "Walaweh" 135px / 20% "Toasty Milk" 110px
#   anim3: 75% "Komika Axis" 100px / 25% "Extra Beige" 100px; wrap 1200px
#   anim4: "Altone Trial" 80px      anim5: "Altone Trial" 80px
#   anim6: "Altone Trial" 88px, tracking 7,   palign above offset -15px
#   anim7: "Altone Trial" 88px, tracking 7.5, palign below offset -15px
#
# ── caption word-STYLING treatment (assignment fun; needs range-styling build):
#   stroke treatment = stroke: white width: 4px  +  fill: none
#   roll = wordsOnScreen * rnd(1..4)
#     roll > 20 → TWO non-overlapping adjacent word pairs: one pair stroke
#                 treatment, the other pair random coloring (styleColor())
#     roll > 10 → ONE pair, 50/50 stroke vs coloring
#     roll <= 10 → no styling
#   (self-guarding: 2 words max 8 → never styled; two pairs require >20 → 6+ words)
#   applies to ALL caption layers regardless of glow type.
#   glow per caption: 65% veGlowNormal / 35% veGlowColored(glowPair()).

# ── animateV2 per-anim font/size rolls (weighted). Live now; consumed by
# animateV2 (draft below until the captionPlan/range-styling/randomPair/when
# builds ship).
fun styleV2Anim1() {
  return switch(rnd(1..5)) {
    1: ("Extra Beige", 115);   2: ("Komika Axis", 85);   3: ("Lasters", 105);
    4: ("Walaweh", 115);       else: ("Toasty Milk", 110);
  };
}

fun styleV2Anim2() {
  return switch(rnd(1..5)) {
    1: ("Gobold Bold", 115);   2: ("Gobold Bold", 115);
    3: ("Walaweh", 135);       4: ("Walaweh", 135);
    else: ("Toasty Milk", 110);
  };
}

fun styleV2Anim3() {
  return switch(rnd(1..4)) {
    1: ("Komika Axis", 100);   2: ("Komika Axis", 100);   3: ("Komika Axis", 100);
    else: ("Extra Beige", 100);
  };
}


fun animateV2(vtReplicas) {
  vtPlan = get captionPlan(vtReplicas);

  ph = create_text_placeholder:
    start_time_ms: tableMin(vtPlan, startMs)
    duration_ms: tableMax(vtPlan, endMs) - tableMin(vtPlan, startMs)
    no_overwrite: true;

  forAll(vtPlan) {
    # 1 ── pick the anim per the frozen rules (cond folds on columns;
    #      randomness rides switch(rnd) case values)
    vAnimN = cond {
      pairRole == "top": 6;
      pairRole == "bottom": 7;
      wordCount == 1 && spokenMs < 1300: 2;
      wordCount == 1: 1;
      wordCount == 2 && charCount > 11: 1;
      wordCount == 2: switch(rnd(1..3)) { 1: 1; 2: 1; else: 3; };
      wordCount == 3 && spokenMs > 2000: switch(rnd(1..2)) { 1: 4; else: 5; };
      wordCount == 3: 1;
      else: switch(rnd(1..2)) { 1: 4; else: 5; };
    };

    # 2 ── per-anim style (weighted font/size rolls live above)
    (vFont, vSize) = switch(vAnimN) {
      1: styleV2Anim1();  2: styleV2Anim2();  3: styleV2Anim3();
      6: ("Altone Trial", 88);  7: ("Altone Trial", 88);
      else: ("Altone Trial", 80);
    };

    # 3 ── per-anim pads (bound once; switch can't sit inside arithmetic)
    vPadB = switch(vAnimN) {
      1: vAnim1PadBeforeMs; 2: vAnim2PadBeforeMs; 3: vAnim3PadBeforeMs;
      4: vAnim4PadBeforeMs; 5: vAnim5PadBeforeMs; 6: vAnim6PadBeforeMs;
      else: vAnim7PadBeforeMs;
    };
    vPadA = switch(vAnimN) {
      1: vAnim1PadAfterMs; 2: vAnim2PadAfterMs; 3: vAnim3PadAfterMs;
      4: vAnim4PadAfterMs; 5: vAnim5PadAfterMs; 6: vAnim6PadAfterMs;
      else: vAnim7PadAfterMs;
    };

    # 4 ── create the caption inside the shared placeholder, padded per anim
    thisText = createText: text inside: ph
      font: vFont size: vSize valign: middle
      wrap: switch(vAnimN) { 3: 1200; else: 800; }
      at: startMs - vPadB
      dur: spokenMs + vPadB + vPadA
      palign: switch(vAnimN) { 6: above; 7: below; else: center; }
      offset: switch(vAnimN) { 6: -15; 7: -15; else: 0; };

    # NOTE: verify setMetrics accepts tracking: — else move tracking into createText
    setMetrics(thisText): case: upper tracking: switch(vAnimN) { 6: 7; else: 7.5; };

    # 4 ── word styling per the builtin's styleMode roll (when-guards fold on columns)
    when styleMode == "stroke" | styleMode == "both":
      styling(thisText): randomPair stroke: white width: 4px fill: none;
    when styleMode == "color" | styleMode == "both":
      styling(thisText): randomPair color: styleColor();

    # 5 ── glow 65/35 (13/20 = 65%)
    (vG0, vG1) = glowPair();
    addEffect(thisText): switch(rnd(1..20)) {
      1: veGlowNormal; 2: veGlowNormal; 3: veGlowNormal; 4: veGlowNormal;
      5: veGlowNormal; 6: veGlowNormal; 7: veGlowNormal; 8: veGlowNormal;
      9: veGlowNormal; 10: veGlowNormal; 11: veGlowNormal; 12: veGlowNormal;
      13: veGlowNormal;
      else: veGlowColored(color0=vG0, color1=vG1);
    };

    setAnim(thisText): switch(vAnimN) {
      1: vaAnim1; 2: vaAnim2; 3: vaAnim3; 4: vaAnim4; 5: vaAnim5;
      6: vaAnim6; else: vaAnim7;
    };
  }
}

```

## prompt: cap2
Caption this sequence by replica.

Run EXACTLY TWO commands, in this EXACT order — no other commands, no extra
calls in between, nothing before command 1 or after command 2:

COMMAND 1:
get sequence(selected): transcript;

(NORMAL transcript — do NOT use transcript:advanced. You do not need timings;
the script measures everything itself.)

COMMAND 2 — ONE single command block (setVars + the table + the call), never
split into separate calls:

setVars("ae-editing.md");
vtReplicas(text) = {
  "<replica 1 words>";
  "<replica 2 words>";
};
animateV2(vtReplicas);

DO NOT run any additional commands beyond these two — EVEN IF a command
returns a timeout, an error, or no response. Do not retry, do not re-send, do
not add a third command to "check" or "fix" anything. If a timeout or error
occurs, stop and report it as-is. Two commands total, no exceptions.

RULES:

1. YOUR ONLY JOB IS REPLICA SEGMENTATION. A replica = one uninterrupted
   utterance by ONE speaker. The transcript has NO speaker labels — you infer
   speaker changes PURELY from context: a reply, an answer to a question, a
   change of addressee, a voice obviously reacting to the previous line.
   Different person speaking = NEW row, always, even at zero gap.
   The SAME speaker continuing = the SAME row, even across long pauses —
   the script splits rows at pauses itself; you never do.

2. WORDS GO IN VERBATIM. Every transcript word, in transcript order,
   distributed across rows — never reworded, merged, dropped, or invented.
   The script aligns your rows word-by-word against the transcript; one
   changed or missing word breaks the entire pass.

3. Do NOT think about timings, pauses, word counts, line lengths, animations,
   fonts, or styling — the script decides all of it. You decide exactly one
   thing: where one speaker stops and another starts.

4. One row per replica, in order, nothing else in the table.

## Temporary keyboard shortcuts

A `shortcut <name> { … }` block declares temporary DSL keyboard shortcuts you
can load from the FX console with `shortcut load "ae-editing.md" <name>`. Each
`<combo>: <script>;` line binds a key combo (e.g. `shift+1`, `cmd+shift+k`) to a
raw DSL script; the script runs through `dsl:run` when the combo fires (the same
sticky `stack:` prelude applies, so `setVars("ae-editing.md")` in your stack
keeps the proc-funs below in scope). The block is INERT for a normal
`setVars("ae-editing.md")` — it is spliced out and only `shortcut load` pulls it.

Load the block below, then set your stack once (`stack: setVars("ae-editing.md")`)
so `Shift+1` colour-grades the current selection:

```

shortcut shortcut1 {
  shift+1: applyCC1();
}

```

## editing5pm shortcut pack (Claude-authored)

The full KR-animator keyboard pack — load with
`shortcut load "ae-editing.md" editing5pm` (FX console). Shift+1…5 apply the
five KR animators to the selection, Shift+6 hangs the 5pm glow (`veGlow5pm`),
Shift+7 hangs the 5pm colored glow with a fresh random `glowPair()` per clip
(the draws live in `glow5pm()` / `coloredGlow5pmRnd()` because a shortcut
entry is ONE statement).
Note Shift+1 collides with `shortcut1` — whichever block loads last wins.

```

fun coloredGlow1Rnd() {
  forAll(clips(selected)) {
    (vG0, vG1) = glowPair();
    addEffect: veColoredGlow1(color0=vG0, color1=vG1);
  }
}

fun glow5pm() {
  forAll(clips(selected)) {
    clearEffects;
    addEffect: veGlow5pm;
  }
}

fun coloredGlow5pmRnd() {
  forAll(clips(selected)) {
    clearEffects;
    (vG0, vG1) = glowPair();
    addEffect: veColoredGlow5pm(color0=vG0, color1=vG1);
  }
}

fun applycc2() {
  adj1 = createAdjustmentLayer: span:selected;
  addEffect(adj1): sapphireSharpen edgeThreshold:0.15;
  addEffect(adj1): bccUnsharpMask;
  addEffect(adj1): bccUnsharpMask radius:12 amount:0.25;
  addEffect(adj1): bccFilmGlow glowIntensity:55 glowRadius:17.77 glowThreshold:47.93;
  addEffect(adj1): advancedLooks lookStack:`{"version":1,"inputColorSpace":"rec709","outputColorSpace":"rec709","linearGamma":true,"subjectIndex":0,"tools":[{"uid":"t_911be89d-5472-4246-bfaf-c17329a8c3d6","type":"exposure","zone":"subject","enabled":true,"params":{"stops":0.55,"strength":100}},{"uid":"t_5dc2d7a2-1537-4a5e-a09c-c51c8e604b88","type":"vignette","zone":"lens","enabled":true,"params":{"amount":50,"radius":35,"feather":77,"expComp":0,"strength":100}},{"uid":"t_62675335-62a8-472e-9cd3-eb6959f7fb64","type":"curves","zone":"post","enabled":true,"params":{"contrast":-15,"shadows":-10,"midtones":11,"highlights":62,"strength":34}},{"uid":"t_d9c17c8c-18f8-4655-bdfe-2ac17e4faf2c","type":"hueSaturation","zone":"post","enabled":true,"params":{"hue":-21,"saturation":100,"strength":13}},{"uid":"t_650600e3-864d-48b8-a03a-e0b9d1e9434e","type":"warmCool","zone":"post","enabled":true,"params":{"temperature":6,"tint":27,"expComp":-0.1,"strength":100}}]}`;
  addEffect(adj1): chromaticAberration amount:2 angle:180 mode:Radial;
}

shortcut editing5pm {
  shift+1: edit { forAll(clips(selected)) { setAnim: vaKrAnim1; } };
  shift+2: edit { forAll(clips(selected)) { setAnim: vaKrAnim2; } };
  shift+3: edit { forAll(clips(selected)) { setAnim: vaKrAnim3; } };
  shift+4: edit { forAll(clips(selected)) { setAnim: vaKrAnim1Top; } };
  shift+5: edit { forAll(clips(selected)) { setAnim: vaKrAnim1Bottom; } };
  shift+6: glow5pm();
  shift+7: coloredGlow5pmRnd();
}

```

## prompt: captionpass1
Animate captions for this sequence.

Run EXACTLY TWO commands, in this EXACT order — no other commands, no
extra calls in between, nothing before command 1 or after command 2:

COMMAND 1:
get sequence(selected): transcript:advanced;

COMMAND 2 — YOU are the editor. Fix bad word timings, group the words into
caption texts, choose the animation for every row, then apply. This entire
step (setVars + vtCaptions + animateV1) is ONE single command block — do not
split it into separate calls.

DO NOT run any additional commands beyond these two — EVEN IF a command
returns a timeout, an error, or no response. Do not retry, do not re-send,
do not add a third command to "check" or "fix" anything. If a timeout or
error occurs, stop and report it as-is. Two commands total, no exceptions,
no matter what the response looks like.

RULES:

1. PAUSES ARE THE ONLY THING THAT DEFINE WHERE YOU SPLIT — not word count.
   Word count (rule 2) is a ceiling, not a trigger. This means:
   - HARD ABSOLUTE RULE: if there is a gap of ≥500ms (0.5s) between ANY two
     consecutive words, ANYWHERE in the transcript, those two words CANNOT
     appear inside the same caption text — not in the same row, not
     bridging top and bottom of the same pair, not anywhere. A ≥500ms gap
     is a hard wall between them, no exceptions. Before finalizing ANY
     caption's text, check every internal word-to-word gap inside it — if
     even ONE of those gaps is ≥500ms, that caption is WRONG and must be
     split at that exact point.
   - If a stretch of words has NO pause (or an insignificant one, <500ms)
     between them, you do NOT split it, even if that means breaking the
     5-word rule. Splitting must always happen exactly at a pause — never
     mid-flow just to satisfy a word limit.
     - WRONG: "hey how was your day" split as top: "hey how" / bottom: "was
       your day" — this splits inside continuous speech with no pause.
     - RIGHT: if "hey" has a pause after it and "how was your day" flows
       continuously, split there: top: "hey" / bottom: "how was your day".
   - If there IS a ≥500ms pause between words, you MUST split there — this
     is not optional. Example: "You (pause) didn't even go to Harvard" —
     "You" is its own caption/row, and "didn't even go to Harvard" is
     separate, because the pause is the split point, full stop.
   - This same logic applies to groups of words, not just single words — a
     whole phrase with no internal pauses stays together as one unit, even
     if that unit alone is close to or at the word limit.

2. 5-word maximum is PER PAIR, not global — each individual top+bottom pair
   must total ≤5 words. This resets for every new pair.
   - IDEAL SPLIT: aim for 3 (top) + 2 (bottom), or 2 (top) + 3 (bottom), as
     the default target whenever pauses allow it. Only deviate from this
     3-2 balance when the actual pause locations in the speech make it
     unavoidable — e.g. a natural pause falls after 1 word, or after 4
     words, forcing an uneven split. Do not deviate from 3-2 just for
     variety or preference; only real pause placement justifies it.
   - This is a ceiling that pauses can override (see rule 1) — if there's
     truly no pause to split on, exceeding 5 is allowed, but only slightly
     (e.g. 6, maybe 7 — never 8+). If you're hitting 8+ words, you're
     missing a real pause somewhere — go back and find it.
   - Rule 1's hard wall always wins over this rule. Never keep words
     together to preserve a 3-2 split or stay under 5 if a ≥500ms gap sits
     between them.

3. STRICT CUT THRESHOLD:
   - A gap of ≥500ms (0.5s) between words is a MANDATORY, NON-NEGOTIABLE
     cut point — see rule 1's hard wall. It doesn't matter where in the
     transcript this occurs or how it affects word counts — the words on
     either side of that gap are never placed in the same caption text.
   - A gap of <500ms is treated as "no real pause" — words on either side
     of it stay together as one continuous unit (see rule 1), regardless of
     word count, unless the total is already forming a natural phrase break
     elsewhere.
   - Do NOT split just to hit a word-count target if words are flowing
     continuously with no real pause; do NOT force everything into one giant
     caption either — see rule 6.

4. Top/Bottom pairing:
   - Each pair (top + bottom) totals ≤5 words, ideally as a 3-2 or 2-3 split
     (see rule 2), and never bridges a ≥500ms gap between the top and
     bottom row's boundary words (see rule 1).
   - Alternation is mandatory: top → bottom → top → bottom. Never
     bottom→bottom or top→top back to back.
   - Both rows in a pair share the SAME msOut = end time of the lower row's
     last word.
   - Each row has its OWN msIn = start time of that row's first word.
   - Use "vaAnim1Top" for the upper row and "vaAnim1Bottom" for the lower
     row. "vaAnim1Bottom" is the ONLY valid bottom animation — do NOT use
     "vaAnim2Bottom" or any other bottom variant anywhere in the output,
     under any circumstance.

5. Punctuation — strip commas and periods. KEEP question marks and other
   essential punctuation (e.g. "?", "!").

6. Grouping logic:
   - Top/Bottom pairs ("vaAnim1Top" / "vaAnim1Bottom") should be the
     DEFAULT choice and make up MOST of the captions in the sequence.
   - 1–2 words alone (bounded by ≥500ms pauses on either side) →
     "vaAnim0Center".
   - Longer continuous speech with no pauses → "vaWordAnimator1", split
     intelligently into multiple captions of up to 7 words each — never one
     giant caption.
   - "vaWordAnimator1" and "vaAnim0Center" are secondary choices, used only
     when the content genuinely calls for them (long unbroken speech, or an
     isolated 1-2 word beat) — not as a default.

7. No back-to-back repeats of "vaWordAnimator1" or "vaAnim0Center" — you
   cannot use "vaWordAnimator1" immediately followed by another
   "vaWordAnimator1", and you cannot use "vaAnim0Center" immediately followed
   by another "vaAnim0Center". This applies whether they're the same type
   twice in a row or alternating between each other in ways that dodge the
   rule — the point is these two types should not dominate consecutive
   captions.
   - The ONLY exception: if there is a pause of 1.5s (1500ms) or more
     between the end of one caption and the start of the next, the repeat is
     allowed.
   - Top/Bottom pairs are NOT restricted by this rule and can follow each
     other, or break up a run of vaWordAnimator1/vaAnim0Center captions.

8. Don't over-engineer — just because 7+ words *can* technically fit doesn't
   mean they should. Default to the 5-word pair rule; only stretch beyond it
   when pacing genuinely calls for it (see rules 1–2).

9. Speaker turns — a new speaker or an obvious reply is always a new
   caption, even if the gap is ~0ms.

10. Every word must be captured — no skipped words. Timing must be exact:
    msIn = start of caption's first word, msOut = end of caption's last word.

11. hl = the punch word (punctuation stripped). hl2 = a second punch word if
    the caption has >3 words, otherwise repeat hl.

Format for COMMAND 2:
setVars("ae-editing.md");
vtCaptions(text, msIn, msOut, anim, hl, hl2) = {
  "quick sharp punch", 0, 1500, "vaAnim0Center", "punch", "punch";
  "the whole crowd went wild", 1500, 3800, "vaWordAnimator1", "wild", "crowd";
  "top line reads first", 4000, 6000, "vaAnim1Top", "first", "first";
  "bottom line lands with it", 4000, 6000, "vaAnim1Bottom", "lands", "lands";
};
animateV1(vtCaptions);

Go smart about it.
##
