---
title: AI Schedule
seoTitle: AI multi-court clash-free tournament scheduler
description: Describe your timetable in plain words, check how it was read, and apply the proposal only when you are happy with it.
order: 5
related: scheduling/ai-instructions, scheduling/ai-dates, scheduling/ai-review, scheduling/ai-credits, scheduling/ai-several-divisions
---

**AI Schedule** turns a sentence such as "Finish by 6pm and play at most 4 matches a day" into a proposed timetable. It only proposes. Nothing changes on the board until you apply it, and one tap undoes the apply. It is available on every plan. What it spends is your organisation's AI credits, covered in [what a run costs](/help/scheduling/ai-credits).

![The AI Schedule console for a six-player league, with the three steps along the top, the instruction box, three example sentences and the Before you run checklist.](/help/scheduling/ai-console.webp "The AI Schedule console before a run: the steps along the top, the instruction box, and the Before you run checklist.")

## Open the console

1. Open the division's **Schedule** tab. It opens on **Board**.
2. Select **Advanced**, in the bar above the board. It is shut each time the board opens.
3. Select **✦ AI Schedule**. Its hint reads **Plan, refine or repair the schedule with AI**.

Three steps run along the top: **Brief**, **Schedule** and **Apply**. You ask in the brief, read the proposal on the Schedule step, and apply it if you are happy. The console plans times and courts only; it does not assign officials, which you do on the Officials tab. See [AI Officials](/help/scheduling/ai-officials).

## Write the brief

Type in **What should the schedule do?** Plain language works best: describe times, courts and rest gaps. You can also:

- Select an example sentence, such as **Give every team at least 30 minutes rest between games.**
- Use **Add a wish**: **Finish by**, **Before / after**, **Keep apart**, **Final last** or **Pin slots**. Each wish writes a sentence into the instruction, and you can edit the text freely afterwards. **Finish by** writes a time limit the checker can read. The other four name one team, one match or one court, which the checker has no rule for, so the card lists those sentences under **Couldn't use** and they reach the AI only as your own words.

Then choose a run type:

- **Generate** builds a fresh timetable.
- **Refine** adjusts the current proposal. It is switched off until you have one: **Refine needs a proposal first — generate one, then adjust it.**
- **Repair** fixes just the matches that need it. When some do, open **Advanced**: a line such as **2 fixtures need repair** sits at the top of the panel, with a **Fix with AI** button.

Before you run, the **Before you run** checklist shows what the planner will work with: **Courts**, **Session windows**, **Blackouts**, **Constraints**, **Movable fixtures** and **Pinned**. A warning links you to where to fix it, for example **No windows set — the AI treats any time as fair game.** with a **Set up** link.

## The path to a timetable

1. [Check what your sentence means](/help/scheduling/ai-instructions). This spends no credit and shows the rules it was read as.
2. Run it, and [review the proposal](/help/scheduling/ai-review).
3. Apply it, or discard it.

The dates a plan covers come from your division's settings or from your sentence. See [the dates a plan covers](/help/scheduling/ai-dates). To plan several divisions in one pass, see [scheduling several divisions together](/help/scheduling/ai-several-divisions).

## What it leaves alone

Pinned matches stay where they are, and a locked schedule cannot be planned: **This schedule is locked. Unlock it to plan with AI.** See [pinned slots and locking the schedule](/help/scheduling/locks).

## What is sent

The console sends this division's scheduling picture: the matches it may move, the entrants in them, your courts, play hours, blackouts and constraints, and other divisions' bookings on shared courts as blocked time. The brief goes to one of our AI providers, Anthropic (Claude), Google (Gemini) or xAI (Grok), only to produce the proposal. They do not use your data to train their models, and requests routed through a gateway also carry zero-data-retention terms. The providers are listed on the [sub-processors page](/legal/sub-processors).

See [tournament scheduling and clash checks](/product/scheduling) to try the board and replay real AI schedule runs.
