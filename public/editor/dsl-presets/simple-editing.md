# simple-editing.md — gapless one-style caption timeline

The simplest possible caption preset: ONE fixed text style, ONE fixed
animator, and ONE procedural function that lays a whole run of back-to-back
("gapless") captions onto the timeline in a single undo. There is no editorial
guessing and no per-row style/anim roll — every caption looks identical. Load
it with `setVars("simple-editing.md")`, then hand `simpleText` a table of
`(text, msIn)` rows.

Every caption lives inside **ONE shared text placeholder** (created BEFORE the
loop, exactly like ae-editing.md's `animateV1`). The placeholder is the single
container that keeps the run together: the captions are gapless and
non-overlapping, so they all ride the placeholder's one sub-track back-to-back
instead of scattering across auto-picked free video tracks (the "some captions
have gaps" symptom — loose clips each pick their own free track based on the
occupancy at their moment, so consecutive captions can land on different track
rows and read as gaps on any single row). The placeholder is placed
`no_overwrite` so it never clobbers existing content.

## Name mapping (the user's working names → the DSL grammar)

- **`textstyle1`** — the caption text style. It is NOT a standalone callable
  here; its values live INSIDE `simpleText`, applied to every clip the function
  creates: `font:"LEMON MILK"`, `size:77.76171875`, `weight:800`,
  `color:#000000`, `valign:middle` (all at creation), then `case:uppercase`
  a `1000px` wrap box, and a `#ffffff` / `12px` outline stroke. Every clip is
  created `inside: ph`
  (the shared placeholder) with `palign: center`.
- **`textanim1`** — the animator, exposed as **`vaTextAnim1`** (anim vars must
  match `/^va[A-Z]/`). Scale pop-in (0.9→1 over 100ms) → a span-held
  1→1.05 constant → a scale pop-out (1→1.1 over 75ms), all layer-scoped.
- **`simpleText`** — the procedural function (like ae-editing.md's
  `animateV1`). Call it as a statement with a `(text, msIn)` table.

## The gapless rule (why there is no `msOut`)

Captions are **gapless**: each caption runs until the NEXT row's `msIn`, so its
duration is `next(msIn) - msIn`. You therefore only author the START of each
caption — the end is the next one's start. Rows must be sorted by `msIn`.

The LAST row has no successor, so it gets a fixed tail: **`vSimpleTailMs`**
(ships `2000`). Retune it here for a longer/shorter final caption.

Under the hood `simpleText` reads the next row with the engine's `next.<col>`
neighbor accessor, gated by `hasNext` (false on the last row → the `else`
branch supplies `vSimpleTailMs`). The duration expression is
`cond { hasNext: next.msIn - msIn; else: vSimpleTailMs; }` — see the
declarations block below. Because each caption's `start + duration` is exactly
the next caption's `start`, the run is gapless at every layer (the preview
snaps clip edges to the frame grid **end-anchored** — `round(endMs)` of one clip
equals `round(startMs)` of the next — so no frame-rounding gap ever opens up).

The **shared placeholder** spans the whole run: `tableMin(caps, msIn)` to
`tableMax(caps, msIn) + vSimpleTailMs` (the last caption's tail end). All
captions ride its single sub-track back-to-back.

## Declarations (loaded by setVars)

```

vSimpleTailMs = 2000;

vaTextAnim1 = animIn: props:[scale: 0.9..1] durationMs:100 scope:layer,
              const: props:[scale: 1..1.05] constMode:span scope:layer,
              animOut: props:[scale: 1..1.1] durationMs:75 scope:layer;

fun simpleText(caps) {
  ph = create_text_placeholder:
    start_time_ms: tableMin(caps, msIn)
    duration_ms: (tableMax(caps, msIn) + vSimpleTailMs) - tableMin(caps, msIn)
    no_overwrite: true;

  forAll(caps) {
    t = createText: text inside: ph
      font:"LEMON MILK" size:77.76171875 weight:800 color:#000000 valign:middle
      wrap:1000px
      palign: center
      at: msIn
      dur: cond { hasNext: next.msIn - msIn; else: vSimpleTailMs; };
    setMetrics(t): case: upper;
    setStroke(t): color:#ffffff width:12px;
    setAnim(t): vaTextAnim1;
  }
}

```

## Usage

Author a `(text, msIn)` table sorted by `msIn`, then call `simpleText`. Each
row's caption runs to the next row's `msIn`; the last runs `vSimpleTailMs` ms.

~~~
setVars("simple-editing.md");
vtCaps(text, msIn) = {
  "HELLO", 0;
  "WORLD", 1500;
  "GOODBYE", 3000;
};
simpleText(vtCaps);
~~~

Result: ONE shared placeholder spanning `0 → 5000` (min `msIn` → last-row
`msIn` + `vSimpleTailMs`), holding three children: `HELLO` 0→1500 (1500ms),
`WORLD` 1500→3000 (1500ms), `GOODBYE` 3000→5000 (2000ms = `vSimpleTailMs`) —
all parented to that ONE placeholder, all on its single sub-track, gapless.
Every clip: `LEMON MILK` 77.76171875 / weight 800 / `#000000` / valign middle /
UPPERCASE / `#ffffff` 12px stroke, carrying `vaTextAnim1`.
