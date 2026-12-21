# Ask for the organisation's name after first login

**Why:** an organisation created automatically carries a placeholder name ("My organization", or "{name} organisers" from a claimed draft) that players see on public pages, and nothing asks about it.

**What the organiser sees** (organisation home, above the time zone note, same style):
- Title: Your organisation is called "<name>"
- Body: Players see this name on your public pages.
- A name field, **Save name**, **Keep this name**.

**Rules**
- Only viewers who may edit the organisation see it.
- Gone for good after Save or Keep, and after any rename elsewhere (Settings).
- Saving uses the existing organisation PATCH (the slug changes, the old one redirects), so the page moves to the new address.
- Organisations named by their owner, and organisations that already exist, never see it.
- All strings in en, es, fr, nl. Help follows in the same PR.

**Approaches**
- **A (chosen):** a stored "name not chosen yet" mark, set where the app invents the name (`ensureActiveOrg`, the claim funnel), cleared by rename or Keep. One migration (default false). Works in every language.
- B: compare the name with "My organization". No migration, but misses the localised funnel name and "Keep" has nowhere to be remembered.

**Order:** build after `feat/schedule-and-standings` merges; the banner style (`components/org-time-zone-note.tsx`) comes from that branch.

**Not in scope:** onboarding redesign, logo or colour prompts.
