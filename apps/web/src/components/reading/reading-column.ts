// The reading column shared by a blog post and the help pages drawn in HelpShell: centred, 704px (44rem), narrower only
// when the window is. Width and centring only; each tree's layout gives the page its 16px gutters.
// The width is held by the line length: at the 20px serif a line must stay at 80 characters or fewer
// (e2e/help.spec.ts "the reading column holds a reading line"). 800px drew 82 on that test's paragraph.
export const READING_COLUMN = "mx-auto max-w-[44rem]";
