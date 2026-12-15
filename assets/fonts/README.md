# Web fonts

Served from this site instead of Google Fonts, so pages don't wait on a second and third server before they can paint.

- Anton (Regular) and Source Serif 4 (regular, semibold, italic), the same WOFF2 files and unicode-range subsets
  that fonts.googleapis.com serves to current browsers (css2 API, `display=swap`).
- Source Serif 4 upright files were cut to the weight range 400–900 with
  `fonttools varLib.instancer <file> wght=400:900` (the site uses only 400 and 600; glyphs at those weights are unchanged).
- Licence: SIL Open Font License 1.1, see `OFL-Anton.txt` and `OFL-SourceSerif4.txt`.
