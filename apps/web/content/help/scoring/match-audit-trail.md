---
title: The match audit trail
description: Every match keeps a tamper-evident match record. With a paid plan or an Event Pass you can download it, signed.
order: 9
related: scoring/corrections, scoring/batch-import, api/keys
---

Every entry is an event in the match record. Corrections are new events, never edits, and each event is linked to the one before it by a hash. The fixture console shows the result of checking that chain: **Match record verified ✓**, or, for example, **Match record changed at #12**, the exact entry where it breaks if someone has changed the database directly.

## Download it

**Download match record** on the fixture console gives you the full trail. The same file is available from the API as `GET /api/v1/fixtures/{id}/audit`, as JSON, or as a readable PDF with `?format=pdf`. A key with the read scope can fetch it.

The download needs a plan that includes it, or an **Event Pass** for that competition. Without either, the console shows **Signed match record — paid plan** where the button would be, with a line beneath it that reads "Downloading the signed match record needs a paid plan or an Event Pass for this competition." See [plans](/help/billing/plans).

The file holds:

- the fixture, with its number, sides and status
- every event, with its id, its type, what it recorded, who recorded it and when, the event it voids if it is a void, the event it replaces if it is a correction, and its hashes
- `head_hash`, the hash of the last event, and `verified`, which is `true` when the chain is intact
- `signature`, described next

A match with no events yet downloads as an empty list, with no head hash and no signature. A match in play can be downloaded too.

## The signature

When the service has a signing key, the download is signed with Ed25519 over the fixture id, the head hash and the time of issue. A file you saved last week then proves what the match record said last week, even if the database is rewritten later. A deployment that has no signing key returns `"signature": null` and an empty key list. The match record and its hashes are still in the file.

## Check a download yourself

The public keys are at `/.well-known/seazn-audit-keys`. This is a short Node check:

```js
import { createPublicKey, verify } from "node:crypto";
const audit = /* the downloaded JSON's data */;
const keys = (await (await fetch("https://seaznsports.com/.well-known/seazn-audit-keys")).json()).keys;
const key = keys.find(k => k.key_id === audit.signature.key_id);
const msg = `${audit.fixture.id}|${audit.head_hash}|${audit.signature.issued_at}`;
verify(null, Buffer.from(msg), createPublicKey(key.public_key_pem),
       Buffer.from(audit.signature.signature, "base64")); // → true
```

> **Example**
> A player disputes a result a week later. You download the match record for that match. It shows the rally entries, the void and its replacement, and the finalize, each with who made it and when. The file's signature check returns `true`, so the file holds the match record as it stood when you downloaded it.
