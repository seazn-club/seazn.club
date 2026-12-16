---
title: Timezones — venue time and your time
description: Set the venue timezone once for your organisation, see how every page and the board read it, and set your own timezone separately.
order: 6
related: scheduling/board, scheduling/constraints, scheduling/ai-dates
---

A match happens on the venue's clock. You set that clock once, for the whole organisation, and every schedule is shown in it: the board and its days, the History tab, the public pages and the printed scorer sheets all read the same time for the same match, whatever timezone your computer is in. A division has no timezone of its own. Your own timezone is a separate setting that only changes your own times.

![The Organisation defaults card on the organisation's Settings page, with the Scheduling timezone box open and a search for dubai showing Dubai under Middle East, with its country, current local time and GMT offset.](/help/scheduling/org-timezone.webp "Scheduling timezone: type a city and the list shows each zone's country, current local time and GMT offset.")

## The note that asks for it

You are never asked for a timezone while you create an organisation. Until one is set, people who can change the organisation's settings see a note on the organisation's home page and on each division's **Schedule** tab: **Match times are shown in UTC for now.**

- Select **Use** followed by your device's timezone to set it at once. The button is not there when your device is on UTC, or does not say which zone it is in.
- Select **Choose another** to search for the zone where you play, then **Use this time zone**.

If any match already has a time, the note shows it before it saves. It takes your next match and reads it both ways, for example: **Today they show in UTC. In Europe/Madrid, a match shown as Sat, 16 Jan, 09:00 will show as Sat, 16 Jan, 10:00. The matches themselves do not move.** Select **Yes, use Europe/Madrid** to confirm, or **Back**.

The note goes as soon as a zone is set. People who cannot change the settings never see it.

## Set the venue timezone

1. Open **Settings**, then **Organisation**.
2. In **Organisation defaults**, find **Scheduling timezone**. Its description reads: **The venue zone for this organisation. Every schedule — fixture times, day grouping, exports, public pages — is shown in it. Set it to where you play, not to where you are.**
3. Select the box that reads **Search a city or country** and type a city. The list narrows as you type.
4. Pick the zone and save.

Each row shows the country, the current local time there and the GMT offset. With the box empty, zones are grouped under regions such as **Europe** and **Middle East**, and the zones you are likely to want sit at the top under **Suggested**.

A London organiser running an event in Malaga sets **Madrid**. Their own timezone stays London.

Leave it unset and the box reads **Not set — schedules use UTC**.

> **Example**
> A division's **Start date & time** is stored as 08:00 UTC on 5 December. With the organisation's timezone set to Dubai, the division's schedule **Times** tab shows **Times shown in Asia/Dubai** and a start of 12:00. Change the organisation to Madrid and the same stored start reads 09:00. The stored instant never moves; only the clock it is shown on changes.

Changing the timezone re-labels existing times and does not move any match. Set it before you publish a timetable, so nobody sees the old clock.

### Searching

Type a city. **dubai** finds Dubai and **madrid** finds Madrid. A country does not always list its cities: **india** listed Indianapolis and Knox, and **UAE** found nothing. If you see **No timezone matches** followed by your search, try the city instead.

### Older divisions

Some older divisions still carry a timezone saved before this setting moved up to the organisation. It is not used any more: the organisation's zone is the only one. A division with a saved Kolkata zone, in an organisation set to Madrid, shows **Times shown in Europe/Madrid**. The same division in an organisation with no timezone shows **Times shown in UTC**.

## Set your own timezone

Your own timezone is separate from the venue's. The screen says: **Schedules always show the venue’s time; this controls your own times (your schedule, activity, billing) and the local-time hint beside every venue time.**

1. Open **Settings**, then **Preferences**.
2. In **Timezone**, search for a city, or select **Detect** to use your device's zone. **Current time here** previews your choice.
3. The screen confirms with **Timezone saved.**

Leave it on **Use my browser’s timezone** and it follows whichever device you are on.

Your choice never moves a venue's schedule.
