# dsl-presets/

Git-tracked DSL preset files loaded at RUN time by the `setVars` statement:

```
setVars("example-styles.md");
edit { addEffect(t1): veTitleLook; setAnim(t1): vaTitlePop(dur1=800); }
```

These files are **not for the model to read** — they inject variables into the
running script's scope, exactly as if their declarations were written inline
at the `setVars` position (reassignment is last-wins; later `setVars` calls or
inline declarations override earlier ones).

Rules:
- **Declarations only**: `v` / `ve` / `va` / `vt` assignments (including
  parameterized heads) and `fun` declarations. Any other statement is an
  error naming the file + line.
- **Markdown-aware**: if the file contains fenced code blocks
  (<code>```…```</code>), ONLY the fences are parsed (concatenated in order);
  otherwise the whole file is DSL (`#` comments work).
- Filenames resolve **inside this directory only** (no paths); an
  extensionless name gets `.md` appended. Multiple files:
  `setVars("a.md", "b.md");` — applied in order.
- Everything the DSL can declare works here: parameterized presets, `fun`s
  with `switch`/`rnd`, tables (`vt`).

See `example-styles.md` for a working file.

## Troubleshooting

- **`<file> has no ``` code fences — …`** (often surfaced as a parse error on
  a `#` heading, e.g. `invalid color literal "#"`): your file mixes markdown
  prose with DSL but has no fenced code blocks. Put every declaration inside
  <code>```…```</code> fences (any language tag works: <code>```dsl</code>);
  everything outside fences is ignored. A file that is PURE DSL needs no
  fences at all.
