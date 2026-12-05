BarlowCondensed-ExtraBold.ttf: the Barlow Condensed 800 face, from github.com/google/fonts (ofl/barlowcondensed), SIL Open Font License (OFL-BarlowCondensed.txt beside it).
TEST-ONLY. The app serves the same design as the Google Fonts woff2 that next/font loads for weights 600/700/800 (src/lib/fonts.ts); the stream overlay's live
points cell is weight 800, and assets/fonts holds only the Bold and SemiBold files. The guards in ../digit-fit.test.ts read this file so that the 800 digit
metrics (tabular advance 520, ink 714 above / 12 below, per mille) are the font's own and not a number typed into a test.
Cross-checked 2026-12-04 against the production woff2 (Chrome: canvas actualBoundingBox + tabular-nums advance at 1000 px): identical.
