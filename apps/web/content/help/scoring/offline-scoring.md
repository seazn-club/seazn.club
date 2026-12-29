---
title: Scoring without signal
seoTitle: Offline sports scoring app without Wi-Fi or 4G
description: Lost signal in the middle of a match does not lose the match. Entries queue on the device and send when you are back online.
order: 13
related: scoring/conflicts, scoring/device-links
---

Courtside signal drops. The pad keeps working: every entry shows on the pad straight away and waits in a queue until it can be sent.

## What you see

The pad's status line shows where the queue stands.

- **Offline — actions are saved and will send once you're back online.** Your connection is down. Keep scoring.
- **Saving is slow — retrying…** Your connection is fine, but the server is busy or did not answer in time. Nothing is lost: the entries stay saved, the pad sends them again every few seconds and each one goes in once. Keep scoring.
- **3 waiting to send**, then **2 waiting to send**, then **1 waiting to send**. Entries are waiting, or going out one at a time. The number counts down.
- **All saved.** Everything is in the match record.

On a phone, the cricket, badminton, football, tennis, field hockey, ice hockey, chess, carrom and **Any other game** pads say the same in fewer words at the top: **Offline**, **Retrying**, **3 waiting**, and a tick with **All saved**.

> **Example**
> Badminton, Mira against Jonas. The venue loses signal. You tap Mira, Jonas, Mira, and the pad shows 2-1 while the status line reads Offline. The match has recorded only its start. When the phone is back online the status changes to **All saved** within a moment, and the match record holds the three rallies in the order you tapped them.

## What is kept

- **Entries are saved on the device.** Reloading the page does not lose them: after a reload the score and the queue come back.
- **Leaving the page sends what is waiting.** An entry that is still in its few seconds' hold (the window to name a player or take it back), or that is waiting for another try, is sent as soon as you leave the match page by a link. The pad keeps trying for a moment after you leave. Without a connection at that moment, an entry that was waiting is not sent. Reloading or closing the tab makes the same attempt, but a browser can shut the page before the entry is on its way, so it is the least certain way to leave. Whenever an entry does not go out, it stays saved and is sent when you open the match again. While anything is unsent, most desktop browsers ask you to confirm before the tab closes. Switching to another app or locking the screen does not end the hold; you can still take the entry back when you return.
- **The queue lives only on the device that made the entries.** A second phone looking at the same match still shows the score the match record has. It cannot see your queue.
- **Order.** Entries from one device go out in the order they were made.
- **Two exceptions.** An entry can come [too late, after another device's](#two-devices-offline-at-once). And if the match was given other players while you were offline, the entries you made for the old ones are not recorded for the new ones. The pad [tells you](/help/scoring/device-links#if-the-players-change-while-the-link-is-open), and you enter the score again.

## When the queue sends

A device that knows it is back online sends its queue by itself, oldest entry first, with no tap.

The pad also sends the queue when you come back to it: switch back to the tab, or unlock the phone. That never ends the hold on an entry; it only sends what is already waiting.

Sometimes the connection is poor but the phone does not report it as offline, for example a hall with a Wi-Fi network that has no internet. Then the status line can stay on **Offline** for up to a minute after the connection is good again, until the pad tries by itself. To send at once, reload the page, or carry on scoring: the next entry you make sends the whole queue, oldest first. The status then goes to **All saved**.

The status line tells the two causes apart. **Offline** means the pad could not reach the server at all, so the fix is on your side: the signal or the Wi-Fi. **Saving is slow — retrying…** means the pad did reach the server and the server did not take the entry yet. There is nothing to fix; the pad tries again sooner than it does when offline, and the status goes to **All saved** once the server takes the entry.

## Switching devices

If you hand the match to another phone while entries are still waiting to send on the first, they stay on the first phone. Bring that phone back online first, or the match will be missing those entries until it is.

## Two devices offline at once

Each device sends its own entries when it comes back, so the match record holds them in the order the devices reconnected, not the order the taps were made. Both devices then show the same score.

In football, field hockey and ice hockey, an entry whose match time is earlier than the other device's last one can be refused, and the pad then says "That time is earlier than the last entry. Check the clock and try again."

> **Example**
> Phone A taps Mira twice and phone B taps Jonas three times, both offline. A reconnects first, then B. The match record holds Mira, Mira, Jonas, Jonas, Jonas and both phones show 2-3. If the order matters to the rally count (the server, the court side), [void](/help/scoring/corrections) and re-enter. For two entries that land close together, see [score conflicts](/help/scoring/conflicts).

See [offline and QR code scoring](/product/remote-scoring) for how the Android app queues taps on court.
