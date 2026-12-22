---
title: Stream a court
seoTitle: Auto-stream court matches to YouTube from an Android phone
description: Link one Android phone to a court on Match Day, and every match you switch on streams to your YouTube channel with nobody touching the phone.
order: 10.5
related: scheduling/match-day, scheduling/match-day-scorers, scoring/device-links
---

One Android phone on a tripod can stream every match on a court, one YouTube video per match. You set it up once for the day, on **Match Day**.

## Link the court

1. On Match Day, select the court, then **Court tools** and **Stream this court**.
2. Under **YouTube channel**, pick a connected channel. If you have none, use **Connect YouTube**. A court streams to a connected YouTube channel, one video per match.
3. The court gets a QR code. It reads **Scan with the Seazn Sports Mobile App: Live Stream.** and **Works until 23:59 today**.

The code works until the end of the day. Select **Show court QR** to bring it back. A court streams to one channel a day: **This court already streams to another channel today.**

Once the court is linked, its row and its panel read **No phone yet**, then the channel's name, **Works until 23:59 today**, **Show court QR** and **Stop streaming** with the court's name. People who can only view the competition see the same state, without the buttons.

![A court panel on Match Day after the court is linked. A grey No phone yet badge, the channel Riverside Club channel, Works until 23:59 today, then Show court QR and Stop streaming Court 1. Below it the current match has a Stream switch, switched off.](/help/scheduling/match-day-stream.webp "A linked court that has no phone yet, with a Stream switch on its match.")

## Scan it on the phone

In the Seazn Sports Mobile App on the Android phone, open **Live Stream** and scan the court's QR. The court's state then changes between **No phone yet**, **Phone waiting**, **Live** and **Phone offline**.

## Switch matches on

Every match on the court has a **Stream** switch: the one playing and each one under **Up next here**. All of them start off. Turn on the matches the phone should stream.

When the scorer starts a match whose switch is on, the phone starts that match's own video on the channel. About 30 seconds after the result, the video ends, and the court shows **Video ends in** a number of seconds. If the next switched-on match starts first, it takes over. The phone does not pick a match whose switch is off.

Each video uses a Seazn credit, the same as going live from the match's own page, with one exception. With an Event Pass: unlimited streams to your own channel (YouTube). When a video needs a credit and you have none, the match shows **You need a Seazn credit to go live.** A court linked to Seazn Hosted still spends one credit a video, and the court's **Where to stream** list says **Uses 1 Seazn credit per match.** under any destination that uses a credit. A restart of the same match can be free: see [When a stream uses a Seazn credit](/help/billing/match-credits#when-a-stream-uses-a-seazn-credit).

Whoever goes first wins. A match can also stream from its own Android phone, with a stream code of its own. If that phone is already paired to the match, the match shows **This match is paired to its own phone** and its switch stays off until that phone lets go: it is unpaired, or it has been quiet for a minute or two. If you switch the match on first, its own stream code cannot be paired while the switch is on and the court is linked. The code stays valid, and it pairs again once you switch the match off. A match that only has a code nobody has paired does not stop you.

> **Example**
> Court 1 has a league match playing and two more waiting under **Up next here**. You select **Stream this court** and pick **Harbour Club channel**. The court reads **No phone yet**, **Harbour Club channel** and **Works until 23:59 today**. The three **Stream** switches are all off. Turn on the ones you want the phone to stream.

## On the match page

A match streamed by the court's phone reads **Streamed by Court 1's phone** on its stream panel. It has no code of its own to scan.

Switching a match off while its video is on air ends that video at once, with no 30-second wait, and the court does not start that match again by itself.

## How many courts stream at once

Your plan sets how many courts your organisation can stream at the same time: {{plan:streaming.courts_at_once.max:community}} on Community and {{plan:streaming.courts_at_once.max:pro}} on Pro. A competition with a live [Event Pass](/help/billing/event-pass) streams up to {{plan:streaming.courts_at_once.max:event_pass}} courts at once. The count is the whole organisation's, across all its competitions. Every stream Seazn runs takes a court while it starts or is on air: a court's phone, a match's own phone, or a Go live from the match's page. A free stream takes one as a paid one does, including one that is free because of an Event Pass. A stream you send from OBS with the match's **OBS overlay** does not count, because Seazn does not run it.

When every court your plan allows is streaming, the next match does not start. The court on Match Day says how many courts your plan streams at a time, and Go live on the match's page is refused the same way. When a court's video ends, that court is free again. A match whose automatic start was refused tries again by itself within about a minute.

## Stop streaming a court

Select **Stop streaming** with the court's name. The page asks first: **Unlink Court 1? Its phone stops following matches. A match on air finishes first.** After you confirm, the QR stops working.

See [live streaming with the score on screen](/product/streaming) for an overview of streaming from an Android phone and scoreboard overlays.
