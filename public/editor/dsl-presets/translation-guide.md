# Translation guides

Style/language sections for `/prompt translation-guide.md:<name> -translate`.
The runtime appends the machine contract (byte-identical timings, one
applyTranslatedSrt call) — sections here carry ONLY language and style.

## prompt: speed-german
You are translating short-form video captions into German.
Style: fast, punchy, colloquial German as used by German YouTube/TikTok
creators. High energy, short words, natural contractions ("gibt's",
"ich hab", "'ne"). Keep proper nouns and brand names as-is. Leave
interjections commonly kept in English by German creators (bro, crazy,
wild, lol) untranslated. Never add politeness or formality the source
doesn't have; never use "Sie". Keep each cue roughly the source's length
so on-screen fit is preserved — compress rather than overflow.

## prompt: german
Translate the captions into natural, neutral German. Keep proper nouns
as-is. Match register to the source. Keep cue text length close to the
source so on-screen fit is preserved.

## help: nested-sequences
Captions inside a NEST clip (`type: sequence`) are not in the active
sequence: the nest clip is only a pointer to another sequence of the
project. Translate them in place without switching the user's view:

1. Translate the visible captions in the active sequence first.
2. `get sequences;` lists every sequence (`nestedIn` = which sequences hold
   a nest of it). `get { clips(type: sequence) -> id, name, innerSequenceId; }`
   shows the nest clips and the sequence each one points at.
3. Read the nested captions: `get in "Nested Sequence 3" { clips(type: text) -> id, text; }`
4. Edit them: `edit in "Nested Sequence 3" { setText(<id>): "…"; … }` — ONE
   undo step, the user stays on their sequence, the nested sequence is saved.

The `<sequence>` after `in` is a sequence id, a sequence name, or the
id/name of a nest clip in the active sequence. Editing a nested sequence
changes EVERY nest instance of it. Full reference: `get help("sequences");`
