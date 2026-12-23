// THE APPROVED WORDING of the four-locale dictionary strings that make claims
// about the Event Pass and the extra-organisation rate.
//
// ── WHY THIS FILE EXISTS ─────────────────────────────────────────────────────
// Sibling of _approved-copy.ts, which does the same job for the help articles,
// and it exists for the same measured reason.
//
// Every rule in dictionary-copy-truth reads the sentence and decides whether it
// is false. Four independent measurements in this wave say that shape scores on
// the examples its author imagined and collapses on anyone else's:
//
//   task 3: 12/12 on its own tuned set, 6/30 on a fresh set by the same author
//   task 4: 16/16 on its own rewordings, 0/32 on an adversarial set
//   task 4 round 2: still 0/9 on the reviewer's percentage-shaped rate clauses
//
// And the falsehood that survived TWO rounds of vocabulary widening was not
// exotic at all — pricing.faq.groups.a said "half your plan's rate", bare, in
// all four locales, three cards from the answer that had just been corrected to
// "no more than half". The pattern for it EXISTED (en.halfClaim spells that
// phrase out); nothing ever pointed the rule at that key.
//
// This file is the positive half. It does not generalise, so there is no
// phrasing that evades it, and it does not depend on anyone remembering to
// write a pattern for a claim family: the string either is the approved string
// or it is not.
//
// ── IF A TEST SENT YOU HERE ──────────────────────────────────────────────────
// The test is a GATE, not a bug. You changed one of these strings, and the
// change needs one deliberate step before it ships:
//
//   1. Read your new wording against the code it describes — the source of
//      truth is named in each entry's `why`, and it is a file path, not a
//      memory.
//   2. Paste the failing test's "on disk:" string into that entry's `text`.
//   3. Say in the commit message what changed and what you checked it against.
//
// Because all four locales sit side by side, a translation that drifts from the
// English is visible here as a diff rather than invisible in another file.
import type { DictionaryLocale } from "@/lib/copy-truth";

export interface ApprovedValue {
  /** Which dictionary file the key lives in. */
  file: "marketing" | "ui";
  /** Flat dotted key. Dictionaries are FLAT JSON — never nested. */
  key: string;
  /** What the string claims, and the code that decides whether it is true. */
  why: string;
  /** The approved wording, per locale. */
  text: Record<DictionaryLocale, string>;
}

export const APPROVED_DICTIONARY_COPY: ApprovedValue[] = [
  {
    file: "marketing",
    key: "pricing.pass.note",
    why: "the pass's DURATION, on the public pricing card. Duration since plan-limits C2 (migration V582, lib/event-pass-window.ts): the pass ends at the earlier of PASS_WINDOW_DAYS from the competition's first match and PASS_SAFETY_STOP_DAYS from the purchase. The figures are slots ({window}, {stop}) filled in the language's own plural from those constants, never typed in the dictionary. Owner-approved sentence of 2026-12-08 (page 2026-12-08_event-pass-dates-options, section 4).",
    text: {
      en: "One-time. No subscription. {window} from your first match.",
      es: "Pago único. Sin suscripción. {window} desde tu primer partido.",
      fr: "Ponctuel. Sans abonnement. {window} à compter de votre premier match.",
      nl: "Eenmalig. Geen abonnement. {window} vanaf je eerste wedstrijd.",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.vsPro",
    why: "what the pass is FOR, one line beside the ticket on the public pricing page (owner-approved 2026-12-13). Two claims, both read from the plan table: 'more divisions' (the pass holds more per competition than Pro) and 'bigger draws' (the pass holds more teams or players per division than Pro), and a window, the same {window} the ticket's note prints (lib/event-pass-dates.ts passSpanFor). The page shows the line only while passOutgrowsPro (lib/pass-comparison.ts) says both claims hold.",
    text: {
      en: "An Event Pass is built for one big event: more divisions and bigger draws than Pro, for {window}.",
      es: "Un Pase de Evento está hecho para un gran evento: más divisiones y cuadros más grandes que Pro, durante {window}.",
      fr: "Un Pass Événement est fait pour un grand événement : plus de divisions et des tableaux plus grands que Pro, pendant {window}.",
      nl: "Een Event Pass is gemaakt voor één groot evenement: meer divisies en grotere velden dan Pro, gedurende {window}.",
    },
  },
  {
    file: "marketing",
    key: "pricing.faq.eventPass.a",
    why: "what the pass buys, for how long, and the size of the one-time credit grant. REWRITTEN 2026-09-05 (owner decision: the L rung comes off sale): the answer described two sizes and told the reader to 'pick the size at checkout', and there is one size on sale, so both halves were describing a purchase that cannot be made. It now describes the rung a buyer can actually reach. Every figure re-read against the code before this text was pinned: caps from plan_entitlements through `capsPhrase` in lib/pricing-cards.ts (event_pass = 25 divisions and a NULL entrants cell since V577, so the answer reads the format-maximum wording from `pricing.faq.eventPass.capsFormatMax`; a numeric cap reads `pricing.faq.eventPass.caps`; the entry is hidden when the caps do not read), the grant as the `{credits}` placeholder, filled by the pricing page from the offered rung's own `ai.credits.monthly` row (the same row lib/pass-ai-credits.ts pays at purchase; the entry is hidden when that row does not read, like the caps), the fee pair, which is `{passFee}` against `{communityFee}` since A2b (filled by the pricing page from registration.fee_bps on event_pass and on community through feeNumber, so a reprice or a decimal rate cannot leave it typed; the entry is hidden when a rate does not read), the duration from V328/V334. Pinned per locale by 'the Event Pass answer quotes the live caps of every rung on sale' in dictionary-copy-truth, which reads SELLABLE_PASS_KEYS and additionally forbids the HIDDEN rung's numbers appearing here — the L rung said 'no entrant limit at all' in all four locales for a whole wave after V393 gave it a real 512-entrant cap, so no rule anywhere lets a cap go back to a word. The rung's own matrix is still checked (pricing-matrix.test.ts, entitlements-sql-parity.test.ts): dormant, not deleted. C2b (2026-12-08): the duration sentence is the owner-approved one (30 days from the first match, buy early if you like, ends 90 days after the purchase at the latest); the figures are the {window} and {stop} slots from lib/event-pass-window.ts, and the free slot is stated as lasting until the pass ends. C3 (2026-12-08): the count is a phrase of its own with a plural (`pricing.faq.eventPass.credits`), and the answer says the credits expire when the pass ends (event-pass/credits.ts).",
    text: {
      en: "One competition, for {window} from its first match. Buy it early if you like: the {window} wait for the first match, and the pass ends {stop} after you buy it at the latest. The pass ({pass}) gives that competition {caps}. You also get advanced formats, exports and realtime, a one-time AI credit top-up ({credits}) that expires when the pass ends, and a {passFee}% platform fee on its entry fees instead of Community’s {communityFee}% — and it stops counting against your free active-competition slot until the pass ends. A competition holds one pass and keeps it. Your club logo and card entry fees work on every plan already, pass or no pass. Other competitions in your org stay on Community limits.",
      es: "Una competición, durante {window} desde su primer partido. Cómpralo con antelación si quieres: los {window} esperan al primer partido, y el pase termina como muy tarde {stop} después de comprarlo. El pase ({pass}) le da a esa competición {caps}. Además obtienes formatos avanzados, exportaciones y tiempo real, una recarga de créditos de IA de una sola vez ({credits}) que caduca cuando termina el pase, y una comisión de plataforma del {passFee}% sobre sus cuotas de inscripción en lugar del {communityFee}% de Community — y deja de contar en tu cupo gratuito de competiciones activas hasta que termine el pase. Una competición tiene un solo pase y lo conserva. El logotipo de tu club y las cuotas con tarjeta ya funcionan en todos los planes, con pase o sin él. Otras competiciones de tu organización se mantienen con los límites de Community.",
      fr: "Une compétition, pendant {window} à compter de son premier match. Achetez-le en avance si vous le souhaitez : les {window} attendent le premier match, et le pass se termine au plus tard {stop} après son achat. Le pass ({pass}) donne à cette compétition {caps}. Vous bénéficiez aussi des formats avancés, des exports et du temps réel, d’une recharge ponctuelle de crédits IA ({credits}) qui expire à la fin du pass, ainsi que de {passFee} % de frais de plateforme sur ses frais d’inscription au lieu des {communityFee} % de Communauté — et elle cesse de compter dans votre quota gratuit de compétition active jusqu’à la fin du pass. Une compétition détient un seul pass et le conserve. Le logo de votre club et les frais d’inscription par carte fonctionnent déjà sur tous les forfaits, avec ou sans pass. Les autres compétitions de votre organisation restent soumises aux limites Communauté.",
      nl: "Één competitie, gedurende {window} vanaf de eerste wedstrijd. Koop hem gerust vroeg: de {window} wachten op de eerste wedstrijd, en de pass loopt uiterlijk {stop} na aankoop af. De pass ({pass}) geeft die competitie {caps}. Je krijgt ook geavanceerde formats, exports en realtime, een eenmalige AI-creditbijboeking ({credits}) die vervalt als de pass afloopt, plus {passFee}% platformkosten op de inschrijfgelden in plaats van de {communityFee}% van Community — en telt de competitie niet meer mee voor je gratis actieve-competitieplek tot de pass afloopt. Een competitie heeft één pass en houdt die. Het logo van je club en inschrijfgelden per kaart werken al bij elk abonnement, met of zonder pass. Andere competities in je organisatie blijven op de Community-limieten.",
    },
  },
  {
    file: "marketing",
    key: "pricing.faq.eventPass.credits.one",
    why: "the count of AI credits in the Event Pass FAQ answer, in the language's own plural (a pass row of 1 read \"+1 AI credits\"). The number is the pass's own ai.credits.monthly row, filled by pricing/page.tsx; the answer around it says the credits are given once and expire when the pass ends.",
    text: {
      en: "+{count} AI credit",
      es: "+{count} crédito de IA",
      fr: "+{count} crédit IA",
      nl: "+{count} AI-credit",
    },
  },
  {
    file: "marketing",
    key: "pricing.faq.eventPass.credits.other",
    why: "the count of AI credits in the Event Pass FAQ answer, in the language's own plural (a pass row of 1 read \"+1 AI credits\"). The number is the pass's own ai.credits.monthly row, filled by pricing/page.tsx; the answer around it says the credits are given once and expire when the pass ends.",
    text: {
      en: "+{count} AI credits",
      es: "+{count} créditos de IA",
      fr: "+{count} crédits IA",
      nl: "+{count} AI-credits",
    },
  },
  {
    file: "marketing",
    key: "pricing.faq.eventPass.caps",
    why: "the two caps clause of the Event Pass FAQ answer, when both cells are numbers: `{divisions}` and `{entrants}` are the pass's `divisions.per_competition.max` and `entrants.per_division.max` rows, filled by `capsPhrase` in lib/pricing-cards.ts. The words around them say the entrants cap is PER DIVISION.",
    text: {
      en: "{divisions} divisions and {entrants} teams or players per division",
      es: "{divisions} divisiones y {entrants} equipos o jugadores por división",
      fr: "{divisions} divisions et {entrants} équipes ou joueurs par division",
      nl: "{divisions} divisies en {entrants} teams of spelers per divisie",
    },
  },
  {
    file: "marketing",
    key: "pricing.faq.eventPass.capsFormatMax",
    why: "the same clause when the pass's `entrants.per_division.max` cell is NULL (V577): entrants are limited only by the format's own maximum, never 'unlimited'. `{divisions}` is the pass's `divisions.per_competition.max` row. The division count must still be a number: a NULL division cell hides the whole FAQ entry rather than print this half.",
    text: {
      en: "{divisions} divisions, with entrants up to the format's maximum",
      es: "{divisions} divisiones, con participantes hasta el máximo del formato",
      fr: "{divisions} divisions, avec des participants jusqu'au maximum du format",
      nl: "{divisions} divisies, met deelnemers tot het maximum van het format",
    },
  },
  {
    file: "marketing",
    key: "pricing.faq.upgraded.a",
    why: "what happens to a pass when the org is on Pro and when Pro is cancelled. Source of truth: V344 org_has_feature — since #327/#337 the pass arm applies under ANY plan and only ever grants, and lib/entitlements.ts overlays the two matrices as the BETTER of each axis (lib/pass-vs-plan.ts). So 'the pass sits dormant', which V338's community-only arm made true, is now false: an L holder who subscribes to Pro keeps L's 512-entrant cap against Pro's 256 (V393 capped the rung; it had been unlimited) AND gains Pro's uncapped divisions. The canceled arm still resolves 'community', and pass rows are deleted only on refund/dispute (usecases/billing-events/disputes.ts, lib/billing.ts), never on a plan change. C2b (2026-12-08): the pass now carries the competition on its own until the pass ends (it no longer stops with the competition's own lifecycle; it ends by its clock), and stays tied to the competition it was bought for. Owner-approved sentence.",
    text: {
      en: "While you're on Pro, Pro's limits apply across the whole organisation — and on the competition you passed, the two are read together: whichever limit is higher wins, so nothing the pass bought is taken back. If you ever cancel Pro, the pass carries that competition on its own until the pass ends. A pass is tied to the competition it was bought for.",
      es: "Mientras estés en Pro se aplican los límites de Pro en toda la organización — y en la competición con pase se leen los dos juntos: gana el límite más alto, así que no se pierde nada de lo que compraste. Si alguna vez cancelas Pro, el pase sostiene esa competición por sí solo hasta que termine el pase. Un pase está ligado a la competición para la que se compró.",
      fr: "Tant que vous êtes en Pro, les limites de Pro s'appliquent à toute l'organisation — et sur la compétition dotée d'un pass, les deux sont lues ensemble : la limite la plus élevée l'emporte, donc rien de ce que le pass a acheté n'est repris. Si vous annulez Pro, le pass porte seul cette compétition jusqu’à la fin du pass. Un pass est lié à la compétition pour laquelle il a été acheté.",
      nl: "Zolang je Pro hebt gelden de limieten van Pro voor de hele organisatie — en op de competitie met pass worden de twee samen gelezen: de hoogste limiet wint, dus niets van wat de pass kocht wordt teruggenomen. Zeg je Pro op, dan draagt de pass die competitie alleen tot de pass afloopt. Een pass hoort bij de competitie waarvoor hij gekocht is.",
    },
  },
  {
    file: "marketing",
    key: "pricing.faq.groups.a",
    why: "the extra-organisation rate, and the entry-fee rate a Community org drops to on joining. 'half your plan's rate' unqualified is false — the seed FLOORS the rider to the charm grid (usd pro monthly 1499 -> 699 = 46.6%), so only 'no more than half' is true in every plan x interval x currency combination. Source of truth: config/stripe-plans.json graduated tiers, via riderClaimShape. The rate-drop clause is `{communityFee}` to `{proFee}` since A2b (registration.fee_bps on community and pro, filled by the pricing page through feeNumber; it was typed 5% -> 2%, and Pro is 3% on the live rows). The entry is hidden when a rate does not read.",
    text: {
      en: "Yes. A subscription is a billing group: it can hold several organisations under one card and one invoice, and each organisation after the first costs no more than half your plan’s rate. Every organisation in the group runs on the group’s plan, so joining a Pro group takes an organisation’s entry-fee rate from {communityFee}% to {proFee}%. Payouts are untouched — each organisation keeps its own Stripe account and its own bank details.",
      es: "Sí. Una suscripción es un grupo de facturación: puede incluir varias organizaciones con una sola tarjeta y una sola factura, y cada organización a partir de la primera cuesta no más de la mitad de la tarifa de tu plan. Todas las organizaciones del grupo funcionan con el plan del grupo, así que unirse a un grupo Pro baja la comisión de inscripción de una organización del {communityFee}% al {proFee}%. Los pagos no cambian: cada organización conserva su propia cuenta de Stripe y sus propios datos bancarios.",
      fr: "Oui. Un abonnement est un groupe de facturation : il peut réunir plusieurs organisations sous une seule carte et une seule facture, et chaque organisation après la première coûte au plus la moitié du tarif de votre forfait. Toutes les organisations du groupe fonctionnent avec le forfait du groupe : rejoindre un groupe Pro fait passer les frais d’inscription d’une organisation de {communityFee} % à {proFee} %. Les reversements ne changent pas : chaque organisation conserve son propre compte Stripe et ses propres coordonnées bancaires.",
      nl: "Ja. Een abonnement is een facturatiegroep: het kan meerdere organisaties omvatten met één kaart en één factuur, en elke organisatie na de eerste kost hoogstens de helft van het tarief van je abonnement. Elke organisatie in de groep draait op het abonnement van de groep, dus toetreden tot een Pro-groep brengt het inschrijfkostenpercentage van een organisatie van {communityFee}% naar {proFee}%. Uitbetalingen veranderen niet: elke organisatie houdt haar eigen Stripe-account en haar eigen bankgegevens.",
    },
  },
  // ── The Pro Plus CARD (v17 gap wave 7, #299) ───────────────────────────────
  //
  // `pricing.faq.proPlus.a` was the ANSWER three cards down the page; it is
  // deleted with the plan (retired-plan copy sweep, V393). These
  // six keys are the CARD itself — the frame plus its five bullets — and until
  // this task they were the only Pro Plus surface nothing pinned. The result was
  // a page that disagreed with itself: the FAQ had dropped "AI-assisted
  // scheduling" as a differentiator while the card two screens above still sold
  // it. Pinned as its own claim family, the way the pass-permanence and
  // half-rate families already are.
  //
  // `pricing.plus.*` (the Pro Plus card's frame, its five bullets, its price
  // suffix and its eight-item roadmap) retired here — R14 (entitlements v18
  // W3): nothing on /pricing has rendered this key family since W2 deleted
  // the Pro Plus card, and pruning the dictionary is this wave's. The
  // in-app "Pro Plus panel" (`billing.plus.*`, in dictionaries/en/ui.json and
  // its three siblings) that this file used to cross-check these bullets
  // against is ALSO unrendered by any component in this tree today (verified
  // 2026-09-06) — a second orphan from the same retirement, left untouched
  // here as out of this task's scope (a `/pricing`-page redesign, not a
  // dictionary-wide sweep) and flagged in the task report for a future
  // cleanup.
  {
    file: "ui",
    key: "upgrade.intro",
    why: "the in-app Event Pass purchase page BEFORE any match is played, read immediately before paying (/o/[orgSlug]/c/[compSlug]/upgrade). The owner-approved sentence of 2026-12-08 (page 2026-12-08_event-pass-dates-options, section 2). Three claims: the pass lasts {window} from the competition's FIRST match (V582 clock_started_at), there is no subscription, and the pass ends {stop} after purchase at the latest (safety stop, V582). Both figures are slots: {window} and {stop} come from lib/event-pass-window.ts (PASS_WINDOW_DAYS, PASS_SAFETY_STOP_DAYS) in the language's own plural, never typed here.",
    text: {
      en: "One payment upgrades this competition for {window}, starting at its first match. No subscription. The pass ends {stop} after you buy it at the latest.",
      es: "Un solo pago mejora esta competición durante {window}, a partir de su primer partido. Sin suscripción. El pase termina como muy tarde {stop} después de comprarlo.",
      fr: "Un seul paiement améliore cette compétition pendant {window}, à partir de son premier match. Pas d’abonnement. Le pass se termine au plus tard {stop} après son achat.",
      nl: "Eén betaling upgradet deze competitie gedurende {window}, vanaf de eerste wedstrijd. Geen abonnement. De pass loopt uiterlijk {stop} na aankoop af.",
    },
  },
  {
    file: "ui",
    key: "upgrade.introPlayed",
    why: "the same page once matches have been played (competition_has_play, the purchase's own test): the clock then starts at purchase, so the sentence says the {window} start when you buy. The owner-approved sentence of 2026-12-08 (section 2). Source of truth: V582 competition_passes insert path stamps clock_started_at at purchase when competition_has_play is true.",
    text: {
      en: "One payment upgrades this competition for {window}. Matches have already been played here, so the {window} start when you buy. No subscription.",
      es: "Un solo pago mejora esta competición durante {window}. Aquí ya se han jugado partidos, así que los {window} empiezan al comprar. Sin suscripción.",
      fr: "Un seul paiement améliore cette compétition pendant {window}. Des matchs ont déjà été joués ici : les {window} commencent donc à l’achat. Pas d’abonnement.",
      nl: "Eén betaling upgradet deze competitie gedurende {window}. Hier zijn al wedstrijden gespeeld, dus de {window} beginnen bij aankoop. Geen abonnement.",
    },
  },
  {
    file: "ui",
    key: "upgrade.creditsNote",
    why: "the buy page's sentence about the pass's credits, read immediately before paying. Two claims: both kinds are given once, at purchase (grantPassAiCredits, grantPassStreamCredits), and both expire when the pass ends (the pass buckets of both ledgers, V582 section 3; event-pass/credits.ts judges the end with pass_ends_at).",
    text: {
      en: "The pass comes with AI credits and Seazn credits, given once. They expire when the pass ends.",
      es: "El pase incluye créditos de IA y créditos Seazn, una sola vez. Caducan cuando termina el pase.",
      fr: "Le pass comprend des crédits IA et des crédits Seazn, une seule fois. Ils expirent à la fin du pass.",
      nl: "Bij de pass krijg je eenmalig AI-credits en Seazn-credits. Ze vervallen als de pass afloopt.",
    },
  },
  {
    file: "ui",
    key: "credits.pass.expires",
    why: "the note beside an Event Pass's credits on Settings > Credits and on an Online Chess receipt. Source of truth: event-pass/credits.ts, which leaves the credits of an ended pass out of every balance and every spend.",
    text: {
      en: "expire when the pass ends",
      es: "caducan cuando termina el pase",
      fr: "expirent à la fin du pass",
      nl: "vervallen als de pass afloopt",
    },
  },
  {
    file: "ui",
    key: "upgrade.active.body",
    why: "the same page once the pass is held. Says only that the competition is upgraded until the pass ends (the date sits on the line above it) and which things are unlocked; never a figure of days.",
    text: {
      en: "This competition is upgraded until the pass ends — divisions, entrants, formats, fees, branding and exports are all unlocked here.",
      es: "Esta competición está mejorada hasta que termine el pase — divisiones, participantes, formatos, cuotas, personalización y exportaciones están todos desbloqueados aquí.",
      fr: "Cette compétition est améliorée jusqu’à la fin du pass — divisions, participants, formats, frais, image de marque et exports sont tous débloqués ici.",
      nl: "Deze competitie is geüpgraded tot de pass afloopt — divisies, deelnemers, formats, kosten, branding en exports zijn hier allemaal ontgrendeld.",
    },
  },
  {
    file: "ui",
    key: "upgrade.buyError.ended",
    why: "the 410 the checkout answers for a finished or archived competition (api/billing/pass-checkout/route.ts has the same sentence in English). It no longer talks about an end date, because a past end date no longer closes a competition to a pass (C2).",
    text: {
      en: "This competition is finished or archived, so an Event Pass can’t be bought for it.",
      es: "Esta competición ha finalizado o está archivada, así que no se puede comprar un Event Pass para ella.",
      fr: "Cette compétition est terminée ou archivée : un Event Pass ne peut pas être acheté pour elle.",
      nl: "Deze competitie is afgelopen of gearchiveerd, dus er kan geen Event Pass voor worden gekocht.",
    },
  },
  {
    file: "ui",
    key: "billing.passOffer.note",
    why: "the Settings -> Billing offer card (components/billing-pass-offer.tsx). Two claims: the pass's duration, and that a passed competition stops counting against competitions.max_active until the pass ends — the latter is enforced by `not exists (select 1 from competition_passes ...)` in usecases/competitions.ts and usecases/entitlement-freeze.ts (liveUnpassedCompetition; after the pass ends a competition with a division under way stays out for PASS_UNDER_WAY_DAYS more, which this one-line sentence does not describe: the help page does). Duration since plan-limits C2 (migration V582, lib/event-pass-window.ts): the pass ends at the earlier of PASS_WINDOW_DAYS from the competition's first match and PASS_SAFETY_STOP_DAYS from the purchase. The figures are slots ({window}, {stop}) filled in the language's own plural from those constants, never typed in the dictionary. Owner-approved sentence of 2026-12-08 (page 2026-12-08_event-pass-dates-options, section 4). The card says this full sentence only to a viewer whose own plan cell competitions.max_active is a number (Community): Pro's is NULL, there is no limit to stop counting against, and Pro is shown billing.passOffer.noteUncapped instead (lib/billing-pass-pitch.ts planCapsActiveCompetitions).",
    text: {
      en: "For {price} once, upgrade a single competition for {window} from its first match — and a competition with a pass stops counting against your active-competition limit until the pass ends.",
      es: "Por {price} una sola vez, mejora una única competición durante {window} desde su primer partido — y una competición con pase deja de contar para tu límite de competiciones activas hasta que termine el pase.",
      fr: "Pour {price} en une fois, améliorez une seule compétition pendant {window} à compter de son premier match — et une compétition avec un pass cesse de compter dans votre limite de compétitions actives jusqu’à la fin du pass.",
      nl: "Voor {price} eenmalig upgrade je één competitie gedurende {window} vanaf de eerste wedstrijd — en een competitie met een pass telt niet meer mee voor je limiet van actieve competities tot de pass afloopt.",
    },
  },
  {
    file: "ui",
    key: "billing.passOffer.noteUncapped",
    why: "the Settings -> Billing offer card (components/billing-pass-offer.tsx) for a viewer whose plan has NO limit on active competitions (Pro: competitions.max_active is NULL), so it must not promise to lift one. It is billing.passOffer.note without the clause about the active-competition limit: only the duration claim stays, which is the same one: {window} is filled from PASS_WINDOW_DAYS (lib/event-pass-window.ts), never typed here (plan-limits C2, migration V582). Billing redesign PR 6 Task 11 fix round 1.",
    text: {
      en: "For {price} once, upgrade a single competition for {window} from its first match.",
      es: "Por {price} una sola vez, mejora una única competición durante {window} desde su primer partido.",
      fr: "Pour {price} en une fois, améliorez une seule compétition pendant {window} à compter de son premier match.",
      nl: "Voor {price} eenmalig upgrade je één competitie gedurende {window} vanaf de eerste wedstrijd.",
    },
  },
  {
    file: "marketing",
    key: "pricing.final.subhead",
    why: "the closing CTA under the cards, and it makes three claims at once: that signing up needs no card, that a SINGLE EVENT can be upgraded (the Event Pass, competition-scoped per V328/V334), and that the whole club can be upgraded instead (Pro/Pro Plus, org-scoped). Found by PRICING_KEY_DISPOSITION, which is the point of that rule — nobody had noticed this string made a claim at all. NO-CARD source of truth: there is no `customers.create` call anywhere in non-test source (only createTaxId / createBalanceTransaction / customers.update / customers.retrieve), so nothing mints a Stripe customer on sign-up; the customer id arrives on the subscription/session at checkout (lib/billing.ts). Rounds 4-5 cited a usecases/orgs module for this; no such file has ever existed in this repo, so that citation sent every reader nowhere.",
    text: {
      en: "No card required. Upgrade a single event, or the whole club, when it grows.",
      es: "Sin tarjeta. Mejora un solo evento, o todo el club, cuando crezca.",
      fr: "Aucune carte requise. Améliorez un seul événement, ou tout le club, lorsqu'il grandit.",
      nl: "Geen kaart nodig. Upgrade één evenement of de hele club wanneer die groeit.",
    },
  },
  // ── Every /pricing string that quotes MONEY or an ALLOWANCE (fix round 1) ──
  //
  // Added after a fresh probe set — written once the card rules were final —
  // found two of this class open and invisible: `pricing.plus.per` flipped from
  // "/month" to "/year" beside a monthly figure, and the Pro Plus credit chip
  // re-sold a monthly allowance as a one-time top-up. Both are one-word edits,
  // both make a money claim false, and neither touched a card array.
  //
  // Most of these interpolate their NUMBER from the matrix or the seed, which is
  // exactly why the words around it need pinning: the figure stays right while
  // the sentence stops meaning what it meant. `PRICING_KEY_DISPOSITION` in
  // dictionary-copy-truth.test.ts now makes every `pricing.*` key either pinned
  // here or exempt with a reason, so this list cannot quietly stop growing.
  {
    file: "marketing",
    key: "pricing.streams.perMonth.one",
    why: "the Community and Pro streaming-credit chips (owner 2026-11-16: the cards promote streaming credits, not AI credits). The COUNT is interpolated live from streaming.credits.monthly; the pin guards the CADENCE: a subscription column is granted every month.",
    text: {
      en: "{count} Seazn credit / month",
      es: "{count} crédito Seazn / mes",
      fr: "{count} crédit Seazn / mois",
      nl: "{count} Seazn-credit / maand",
    },
  },
  {
    file: "marketing",
    key: "pricing.streams.perMonth.other",
    why: "the Community and Pro streaming-credit chips (owner 2026-11-16: the cards promote streaming credits, not AI credits). The COUNT is interpolated live from streaming.credits.monthly; the pin guards the CADENCE: a subscription column is granted every month.",
    text: {
      en: "{count} Seazn credits / month",
      es: "{count} créditos Seazn / mes",
      fr: "{count} crédits Seazn / mois",
      nl: "{count} Seazn-credits / maand",
    },
  },
  {
    file: "marketing",
    key: "pricing.streams.passGrant.one",
    why: "the Event Pass streaming-credit chip. A pass's streaming.credits.monthly row is a ONE-OFF amount granted when the pass is bought (usecases/stream-credits.ts: a pass key never grants monthly), so \"one-time\" is load-bearing, and so is \"expire when the pass ends\": the credits sit in the pass bucket of org_stream_credits (V582 section 3) and event-pass/credits.ts leaves them out of every balance from pass_ends_at on.",
    text: {
      en: "+{count} Seazn credit, one-time. It expires when the pass ends.",
      es: "+{count} crédito Seazn, una sola vez. Caduca cuando termina el pase.",
      fr: "+{count} crédit Seazn, une seule fois. Il expire à la fin du pass.",
      nl: "+{count} Seazn-credit, eenmalig. Hij vervalt als de pass afloopt.",
    },
  },
  {
    file: "marketing",
    key: "pricing.streams.passGrant.other",
    why: "the Event Pass streaming-credit chip. A pass's streaming.credits.monthly row is a ONE-OFF amount granted when the pass is bought (usecases/stream-credits.ts: a pass key never grants monthly), so \"one-time\" is load-bearing, and so is \"expire when the pass ends\": the credits sit in the pass bucket of org_stream_credits (V582 section 3) and event-pass/credits.ts leaves them out of every balance from pass_ends_at on.",
    text: {
      en: "+{count} Seazn credits, one-time. They expire when the pass ends.",
      es: "+{count} créditos Seazn, una sola vez. Caducan cuando termina el pase.",
      fr: "+{count} crédits Seazn, une seule fois. Ils expirent à la fin du pass.",
      nl: "+{count} Seazn-credits, eenmalig. Ze vervallen als de pass afloopt.",
    },
  },
  {
    file: "marketing",
    key: "pricing.streams.matchHours.one",
    why: "the unit word for the match length a streaming credit covers, in the pricing note, the streaming page's ticket and FAQ and the home flow's price line. The NUMBER is `MAX_DURATION_MINUTES / 60` (server/relay/config.ts), formatted by `streamLength` in lib/stream-figures.ts, which also picks the plural with Intl.PluralRules for the locale (French takes the singular below 2: \"1,5 heure\"). The pin guards the unit: 'hour' where the figure is hours.",
    text: {
      en: "{count} hour",
      es: "{count} hora",
      fr: "{count} heure",
      nl: "{count} uur",
    },
  },
  {
    file: "marketing",
    key: "pricing.streams.matchHours.other",
    why: "the unit word for the match length a streaming credit covers, in the pricing note, the streaming page's ticket and FAQ and the home flow's price line. The NUMBER is `MAX_DURATION_MINUTES / 60` (server/relay/config.ts), formatted by `streamLength` in lib/stream-figures.ts, which also picks the plural with Intl.PluralRules for the locale (French takes the singular below 2: \"1,5 heure\"). The pin guards the unit: 'hour' where the figure is hours.",
    text: {
      en: "{count} hours",
      es: "{count} horas",
      fr: "{count} heures",
      nl: "{count} uur",
    },
  },
  {
    file: "marketing",
    key: "pricing.streams.matchMinutes.one",
    why: "the unit word for the same match length when the cap is not a whole number of tenths of an hour (100 minutes is never rounded to \"1.7 hours\"). Chosen by `streamLength` in lib/stream-figures.ts from `MAX_DURATION_MINUTES` (server/relay/config.ts). The pin guards the unit: 'minute' where the figure is minutes.",
    text: {
      en: "{count} minute",
      es: "{count} minuto",
      fr: "{count} minute",
      nl: "{count} minuut",
    },
  },
  {
    file: "marketing",
    key: "pricing.streams.matchMinutes.other",
    why: "the unit word for the same match length when the cap is not a whole number of tenths of an hour (100 minutes is never rounded to \"1.7 hours\"). Chosen by `streamLength` in lib/stream-figures.ts from `MAX_DURATION_MINUTES` (server/relay/config.ts). The pin guards the unit: 'minute' where the figure is minutes.",
    text: {
      en: "{count} minutes",
      es: "{count} minutos",
      fr: "{count} minutes",
      nl: "{count} minuten",
    },
  },
  {
    file: "marketing",
    key: "pricing.credits.perMonth",
    why: "the Community and Pro credit chips. The COUNT is interpolated live from ai.credits.monthly, so the pin guards the CADENCE around it — \"/ month\" is the claim, and re-wording it to a one-time top-up (or vice versa) makes the chip false while the number stays right. Source of truth: plan_entitlements ai.credits.monthly, rendered by pricing/page.tsx.",
    text: {
      en: "{count} AI credits / month",
      es: "{count} créditos de IA / mes",
      fr: "{count} crédits IA / mois",
      nl: "{count} AI-credits / maand",
    },
  },
  {
    file: "marketing",
    key: "pricing.credits.passGrant",
    why: "the Event Pass credit chip. The pass's grant is its own ai.credits.monthly row, paid once at purchase (lib/pass-ai-credits.ts), never monthly, so \"one-time\" is the load-bearing word and a recurring re-wording is the exact inverse claim RECURRING_GRANT_PATTERNS exists for. One rung is on sale (PASS_KEYS), and the chip quotes that rung's grant through {count}, read by pricing/page.tsx from the same `offeredRung` as the headline price above it, so the two figures on the card are about one product. It still renders while the ladder above it is suppressed, whenever loadMatrix fails soft, so it is the one credit figure a buyer is guaranteed to see.",
    text: {
      en: "+{count} AI credits, one-time",
      es: "+{count} créditos de IA, una sola vez",
      fr: "+{count} crédits IA, une seule fois",
      nl: "+{count} AI-credits, eenmalig",
    },
  },
  {
    file: "marketing",
    key: "pricing.credits.perMonthOperator",
    why: "the Pro Plus credit chip. Same cadence claim as pricing.credits.perMonth, plus \"operator wallet\" (SPEC-2 §11: the wallet is org-scoped and shared across a billing group). Measured as a gap — re-selling this monthly allowance as a one-time top-up was invisible to every rule.",
    text: {
      en: "{count} AI credits / month · operator wallet",
      es: "{count} créditos de IA / mes · monedero de operador",
      fr: "{count} crédits IA / mois · portefeuille opérateur",
      nl: "{count} AI-credits / maand · operator-portemonnee",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.per",
    why: "the unit beside the Event Pass price. The pass is bought per COMPETITION, once (V328/V334, and lib/billing.ts:884 is the ONLY non-test `insert into competition_passes` — one row per competition) — not per month and not per org. Rounds 4-5 cited a usecases/competition-passes module; no such file has ever existed in this repo.",
    text: {
      en: " / event",
      es: " / evento",
      fr: " / événement",
      nl: " / evenement",
    },
  },
  {
    file: "marketing",
    key: "pricing.community.price",
    why: "Community’s headline price. It is genuinely free — no plans row, no Stripe price, and config/stripe-plans.json has no community product — so this is the one card where a price word is a claim about the absence of a charge.",
    text: {
      en: "Free",
      es: "Gratis",
      fr: "Gratuit",
      nl: "Gratis",
    },
  },
  {
    file: "marketing",
    key: "pricing.addons.seaznCredits",
    why: "the credit-pack add-on line (owner, 2026-12-14: the strip says Seazn credits, not AI credits). The amount is interpolated as {price}: the LOWEST Seazn credit pack on sale in the viewer's currency, at the price a buyer pays (`shownStreamPack` over `streamPacksOnSale()`, so the list price, or the sale price while the credit-pack switch is on), and the item is dropped when no pack on sale carries a price in that currency, never \"from $0\". What is pinned here is the WORDING around it: \"from\" is load-bearing because larger packs cost more, and \"Seazn credits\" is the match-credit currency (`lib/stream-credit-packs.ts`), not the AI wallet. Packs never expire, which is why no duration qualifier belongs here.",
    text: {
      en: "Seazn credits from {price}",
      es: "Créditos Seazn desde {price}",
      fr: "Crédits Seazn à partir de {price}",
      nl: "Seazn-credits vanaf {price}",
    },
  },
  {
    file: "marketing",
    key: "pricing.addons.onlineChess",
    why: "the Online Chess add-on label (owner, 2026-12-14). It names the thing a club buys, a tournament, with no price on the strip: Online Chess is paid in Seazn credits, once, before the first online round opens (content/help/sports/chess.md, Online Chess: sizes and credits), so a money figure here would be a second authority beside the help table's.",
    text: {
      en: "Online chess tournament",
      es: "Torneo de ajedrez en línea",
      fr: "Tournoi d'échecs en ligne",
      nl: "Online schaaktoernooi",
    },
  },
  {
    file: "marketing",
    key: "pricing.addons.org",
    why: "the extra-organisation add-on label. Its RATE is the “no more than half the base rate” claim pinned on pricing.faq.groups.a and verified against the seed’s graduated tiers by riderClaimShape.",
    text: {
      en: "Extra org",
      es: "Organización adicional",
      fr: "Organisation supplémentaire",
      nl: "Extra organisatie",
    },
  },
  // `pricing.pass.ladder.caps` / `.capsUnlimited` (the M/L ladder's caps line)
  // retired here R14 (entitlements v18 W3): the ladder UI they described is
  // gone from /pricing, replaced by the ticket's stub (below).
  {
    file: "marketing",
    key: "pricing.pass.stub.caps",
    why: "the Event Pass ticket's stub, slot 1 (R14). Both numbers are interpolated live from plan_entitlements (divisions.per_competition.max / entrants.per_division.max on event_pass) — the SAME caps line the retired ladder printed, now on the ticket. \"×\" is what makes the two figures read as one ceiling, not two unrelated counts.",
    text: {
      en: "{divisions} divisions × {entrants} teams or players",
      es: "{divisions} divisiones × {entrants} equipos o jugadores",
      fr: "{divisions} divisions × {entrants} équipes ou joueurs",
      nl: "{divisions} divisies × {entrants} teams of spelers",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.stub.capsFormatMax",
    why: "the same stub slot when entrants.per_division.max reads NULL, which is what the pass's cell reads since V577. NULL here is each format's own maximum (a league, a bracket and a ladder each stop somewhere), never 'unlimited': the wording says 'up to the format's maximum' and must never promise a size the product cannot start. Rendered by `capsPhrase` in lib/pricing-cards.ts, which is also the only reader of the pass's two caps cells for the FAQ answer; the division count stays interpolated and must be a number.",
    text: {
      en: "{divisions} divisions, entrants up to the format's maximum",
      es: "{divisions} divisiones, participantes hasta el máximo del formato",
      fr: "{divisions} divisions, participants jusqu'au maximum du format",
      nl: "{divisions} divisies, deelnemers tot het maximum van het format",
    },
  },
  {
    file: "marketing",
    key: "pricing.card.feePill",
    why: "the platform-fee pill on the Free and Pro cards (R14). The NUMBER is interpolated live from registration.fee_bps (community 5, pro 2 — V398), so the pin guards the two words around it: dropping \"platform\" would read as the REGISTRANT'S fee rather than the org's platform cut, which is the exact distinction pricing.matrix.fees / feeCell already draws in the comparison table.",
    text: {
      en: "{fee}% fee on card entry fees",
      es: "{fee}% de comisión en inscripciones con tarjeta",
      fr: "{fee} % de frais sur les inscriptions par carte",
      nl: "{fee}% kosten op inschrijfgeld per kaart",
    },
  },
  // ── THE IN-APP COMPARISON PANEL (fix round 4) ─────────────────────────────
  //
  // `billing.community.f1-f7` and `billing.pro.f1-f7`, rendered in Settings →
  // Billing. Added because round 3 argued that polarity-against-the-matrix was
  // "strictly stronger" than a pin, and that was MEASURABLY FALSE: polarity
  // checks the hand-written key→feature mapping and NEVER READS THE STRING, so
  // restoring the original defect verbatim — f5 "Entry fees (Stripe payouts)"
  // under a ✗ — shipped 109/109 green. Measured rate on copy mutations: 2/11.
  //
  // The two are COMPLEMENTS, not substitutes. Polarity fails when the MATRIX
  // moves under fixed copy; the pin fails when the COPY moves under a fixed
  // matrix. Neither sees the other's defect.
  {
    file: "ui",
    key: "billing.community.f1",
    why: "Community’s active-competition cap, in the in-app Settings → Billing panel (rendered with a ✓). Source of truth: plan_entitlements competitions.max_active on community. Pinned numerically against that row by pricing-cards.test.ts. W2 (entitlements v18, V393) re-cut the cap 10 -> 3; the panel and the public Community card both said 10, overselling the free tier threefold in four languages. F2 (plan-limits): the figure is no longer typed here — the row carries a placeholder the billing page fills from plan_entitlements (lib/billing-plan-rows.ts), so this pin guards the WORDS and pricing-cards.test.ts proves the rendered figure.",
    text: {
      en: "{competitions} active competitions",
      es: "{competitions} competiciones activas",
      fr: "{competitions} compétitions actives",
      nl: "{competitions} actieve competities",
    },
  },
  {
    file: "ui",
    key: "billing.community.f2",
    why: "Community’s division and entrant caps, same panel, ✓ row. Source of truth: plan_entitlements divisions.per_competition.max and entrants.per_division.max on community. Both digits are asserted against those rows, as WHOLE TOKENS, in all four locales — but only since fix round 5: the divisions digit was asserted by nothing while this sentence already claimed it was, and the entrants digit used toContain, which passed “640 entrants” for a cap of 64. If you are re-approving this row, the check behind it is pricing-cards.test.ts ‘billing.community.f1/f2 carry the live caps’. F2 (plan-limits): the figure is no longer typed here — the row carries a placeholder the billing page fills from plan_entitlements (lib/billing-plan-rows.ts), so this pin guards the WORDS and pricing-cards.test.ts proves the rendered figure.",
    text: {
      en: "{divisions} divisions, {entrants} teams or players each",
      es: "{divisions} divisiones, {entrants} equipos o jugadores cada una",
      fr: "{divisions} divisions, {entrants} équipes ou joueurs chacune",
      nl: "{divisions} divisies, elk {entrants} teams of spelers",
    },
  },
  {
    file: "ui",
    key: "billing.community.f2.formatMax",
    why: "Community’s division cap and entrant ceiling when entrants.per_division.max is NULL: the divisions figure is a {divisions} placeholder the billing page fills from plan_entitlements, and the sentence says the format’s own maximum applies instead of quoting an entrants number — it must never read “unlimited”. The billing page builds it only for a stored NULL (lib/billing-plan-rows.ts, F2-2); a finite cap uses billing.community.f2 and a missing row prints a dash in that row's entrants place.",
    text: {
      en: "{divisions} divisions, entrants up to the format's maximum",
      es: "{divisions} divisiones, participantes hasta el máximo del formato",
      fr: "{divisions} divisions, participants jusqu'au maximum du format",
      nl: "{divisions} divisies, deelnemers tot het maximum van het format",
    },
  },
  {
    file: "ui",
    key: "billing.pro.f1.capped",
    why: "Pro’s competition and division allowances when competitions.max_active is CAPPED: the sentence quotes both caps through {competitions} and {divisions} placeholders and never says “unlimited”. The billing page builds it for a capped or unreadable competitions row (lib/billing-plan-rows.ts, F2-2) so the divisions figure survives; billing.pro.f1 is the sentence for the stored NULL.",
    text: {
      en: "{competitions} active competitions, {divisions} divisions each",
      es: "{competitions} competiciones activas, {divisions} divisiones cada una",
      fr: "{competitions} compétitions actives, {divisions} divisions chacune",
      nl: "{competitions} actieve competities, {divisions} divisies elk",
    },
  },
  {
    file: "ui",
    key: "billing.community.f3",
    why: "Community’s public-dashboard cap, ✓ row. Source of truth: plan_entitlements dashboard.public.max on community. The number is asserted as a whole token, not a substring — a `toContain(\"1\")` would have passed “10 public dashboards”. W2: the cap has been 3 (V393) and is now 2 (V396), and this row said 1 through all three values — the plural changes with it in every language. The tightening to 2 is only honest because the same wave stopped `assertPublicQuota` counting finished and passed competitions, so the cap meters live surfaces rather than history. F2 (plan-limits): the figure is no longer typed here — the row carries a placeholder the billing page fills from plan_entitlements (lib/billing-plan-rows.ts), so this pin guards the WORDS and pricing-cards.test.ts proves the rendered figure.",
    text: {
      en: "{dashboards} public dashboards",
      es: "{dashboards} paneles públicos",
      fr: "{dashboards} tableaux de bord publics",
      nl: "{dashboards} openbare dashboards",
    },
  },
  {
    file: "ui",
    key: "billing.community.f4",
    why: "that Community can take online registrations AND card entry fees, ✓ row, at the community platform cut, which the row does not type: a {fee} placeholder the billing page fills from registration.fee_bps (A2b). Source of truth: plan_entitlements registration.enabled / registration.paid (both true on community) and registration.fee_bps. THIS ROW WAS FALSE until fix round 3: it read “Free-event registration”, the exact framing pricing-cards.ts records the public card being corrected away from, while f5 separately denied entry fees outright.",
    text: {
      en: "Online registration & entry fees ({fee}%)",
      es: "Inscripción online y cuotas de inscripción ({fee}%)",
      fr: "Inscription en ligne et frais d’inscription ({fee} %)",
      nl: "Online inschrijving & inschrijfgelden ({fee}%)",
    },
  },
  {
    file: "ui",
    key: "billing.community.f5",
    why: "what Community does NOT get — rendered with a ✗. Source of truth: plan_entitlements exports.branded and dashboard.player_profiles, both false on community. THIS ROW WAS FALSE until fix round 3: it read “Entry fees (Stripe payouts)” with a ✗ while registration.paid is TRUE on community, i.e. it told a Community org it could not take money.",
    text: {
      en: "Branded exports & player cards",
      es: "Exportaciones con tu marca y fichas de jugador",
      fr: "Exports à votre image et fiches joueur",
      nl: "Exports met je eigen merk & spelerskaarten",
    },
  },
  {
    file: "ui",
    key: "billing.community.f6",
    why: "the org theme colour and badge removal, ✗ row. Source of truth: plan_entitlements dashboard.theme AND dashboard.branding, both false on community — TWO rows since V397 split them, and the row names both things, so both are pinned. THIS ROW WAS FALSE until fix round 3: it read “Branding & exports” with a ✗ while `branding` AND `exports` are both TRUE on community (V310) — only dashboard.branding and exports.branded are denied.",
    text: {
      en: "Theme colour & badge removal",
      es: "Color del tema y quitar la insignia",
      fr: "Couleur du thème et retrait du badge",
      nl: "Themakleur & badge verwijderen",
    },
  },
  {
    file: "ui",
    key: "billing.community.f7",
    why: "live scores updating instantly, ✗ row. Source of truth: plan_entitlements realtime, false on community. Wording owner-approved 2026-12-11 (second page; changed after the first approval): it said \"Realtime scoreboard\" until plan-limits gate-fix point 5 (owner, 2026-12-11) gave the comparisons a \"Live scores update instantly\" row, and the card now says the row's own words (pricing.matrix.realtime.scores).",
    text: {
      en: "Live scores update instantly",
      es: "Los marcadores en directo se actualizan al instante",
      fr: "Les scores en direct se mettent à jour instantanément",
      nl: "Live scores worden direct bijgewerkt",
    },
  },
  {
    file: "ui",
    key: "billing.pro.f1",
    why: "Pro’s competition and division allowances, ✓ row. Source of truth: plan_entitlements competitions.max_active (still null — unlimited) and divisions.per_competition.max (20 since V393) on pro. The two rows used to share one word and W2 split them: one bullet covering two rows outlives a change to either, which is exactly how this came to promise unlimited divisions against a cap the resolver enforces at 20. The check behind it now requires the WORD for the null row and the NUMBER for the capped one, and forbids any other digit. F2 (plan-limits): the figure is no longer typed here — the row carries a placeholder the billing page fills from plan_entitlements (lib/billing-plan-rows.ts), so this pin guards the WORDS and pricing-cards.test.ts proves the rendered figure.",
    text: {
      en: "Unlimited competitions, {divisions} divisions each",
      es: "Competiciones ilimitadas, {divisions} divisiones cada una",
      fr: "Compétitions illimitées, {divisions} divisions chacune",
      nl: "Onbeperkt aantal competities, {divisions} divisies elk",
    },
  },
  {
    file: "ui",
    key: "billing.pro.f2",
    why: "Pro’s entrant cap, ✓ row. Source of truth: plan_entitlements entrants.per_division.max on pro; the digit is asserted against that row in all four locales. F2 (plan-limits): the figure is no longer typed here — the row carries a placeholder the billing page fills from plan_entitlements (lib/billing-plan-rows.ts), so this pin guards the WORDS and pricing-cards.test.ts proves the rendered figure.",
    text: {
      en: "{entrants} teams or players per division",
      es: "{entrants} equipos o jugadores por división",
      fr: "{entrants} équipes ou joueurs par division",
      nl: "{entrants} teams of spelers per divisie",
    },
  },
  {
    file: "ui",
    key: "billing.pro.f2.formatMax",
    why: "Pro’s entrant cap when entrants.per_division.max is NULL (V577): there is no plan cap and each format’s own maximum applies. The row says exactly that and quotes no number — it must never read “unlimited”. The billing page builds it only for a stored NULL (lib/billing-plan-rows.ts); a numeric cap uses billing.pro.f2.",
    text: {
      en: "Entrants per division up to the format's maximum",
      es: "Participantes por división hasta el máximo del formato",
      fr: "Participants par division jusqu'au maximum du format",
      nl: "Deelnemers per divisie tot het maximum van het format",
    },
  },
  {
    file: "ui",
    key: "billing.pro.f3",
    why: "that Pro takes online registrations and entry fees at its own platform cut. Source of truth: plan_entitlements registration.enabled / registration.paid and registration.fee_bps on pro; the percentage is NOT typed here: the row carries a {fee} placeholder the billing page fills from that row (planFeeBps -> feeNumber, A2b), asserted by pricing-cards.test.ts.",
    text: {
      en: "Online registration + entry fees ({fee}%)",
      es: "Inscripción en línea + cuotas de inscripción ({fee}%)",
      fr: "Inscription en ligne + frais d'inscription ({fee} %)",
      nl: "Online inschrijving + inschrijfgelden ({fee}%)",
    },
  },
  {
    file: "ui",
    key: "billing.pro.f4",
    why: "player stats and scorecard entry, ✓ row. Source of truth: plan_entitlements stats.player, true on pro and false on community. Was \"Ball-by-ball & rally scoring\" until W1 (entitlements v18, owner ruling 2026-08-30): V390 deleted scoring.ball_by_ball and scoring.rally_by_rally outright, so that bullet stood in a ✓ column pinned to no row at all — and sold Community a capability it now has in full.",
    text: {
      en: "Player stats & scorecards",
      es: "Estadísticas de jugadores y planillas",
      fr: "Statistiques des joueurs et feuilles de match",
      nl: "Spelersstatistieken & scorekaarten",
    },
  },
  {
    file: "ui",
    key: "billing.pro.f5",
    why: "the org theme colour, ✓ row — the same row Community’s f6 denies, and the row SPEC-1 §5 once ticked for the Event Pass in error. Source of truth: plan_entitlements dashboard.theme, true on pro. It was `dashboard.branding` until V397: that key gated the colour AND badge removal, V396 made badge removal enterprise-only, and this ✓ row would have gone false while the string still promised Pro its branding. The STRING is unchanged and correct — “Custom branding” is the colour — only the row it is pinned to moved.",
    text: {
      en: "Custom branding",
      es: "Marca personalizada",
      fr: "Personnalisation de la marque",
      nl: "Aangepaste branding",
    },
  },
  {
    file: "ui",
    key: "billing.pro.f6",
    why: "exports, ✓ row. Source of truth: plan_entitlements `exports`, true on pro — note it is ALSO true on community, so this row is honest but is not a differentiator; the differentiator is exports.branded.",
    text: {
      en: "CSV / PDF exports",
      es: "Exportaciones CSV / PDF",
      fr: "Exports CSV / PDF",
      nl: "CSV / PDF-exports",
    },
  },
  {
    file: "ui",
    key: "billing.pro.f7",
    why: "live scores updating instantly, ✓ row. Source of truth: plan_entitlements realtime, true on pro. Wording owner-approved 2026-12-11 (second page; changed after the first approval): it said \"Realtime scoreboard\" until plan-limits gate-fix point 5 (owner, 2026-12-11); the card now says the row's own words (pricing.matrix.realtime.scores).",
    text: {
      en: "Live scores update instantly",
      es: "Los marcadores en directo se actualizan al instante",
      fr: "Les scores en direct se mettent à jour instantanément",
      nl: "Live scores worden direct bijgewerkt",
    },
  },
  // ── The "Live scores update instantly" row (plan-limits gate-fix point 5, owner 2026-12-11) ─────────────────────────────────────────────
  //
  // One entitlement, two rows: `realtime` decides how instantly the screens update (the row above it) AND how instantly live scores reach the
  // public pages (components/public-site/use-live-competition.ts, match-centre/use-live-fixture.ts: a pushed change where the plan has it, a poll
  // where not). Both rows read the one plan_entitlements cell (lib/pricing-matrix.ts ALSO_SAID_BY, lib/pass-comparison.ts), so they cannot disagree.
  // The note names the PUBLIC PAGES only: a stream's overlay is not decided by `realtime` (its signed key earns realtime on every plan,
  // server/overlay/overlay-access.ts), and a note saying "live scores still update, a little later" would be false of it both ways.
  // NO SECONDS are printed: the poll is 15 s on a match page and the hub's own cadence elsewhere, and a figure would go stale.
  {
    file: "marketing",
    key: "pricing.matrix.realtime.scores",
    why: "Wording owner-approved 2026-12-11 (plan-limits gate-fix point 5, second page: the row and its words). The /pricing row: live scores reach the public pages instantly where the plan has `realtime`. Source of truth: plan_entitlements realtime (false on community, true on the pass and Pro), read through ALSO_SAID_BY in lib/pricing-matrix.ts.",
    text: {
      en: "Live scores update instantly",
      es: "Los marcadores en directo se actualizan al instante",
      fr: "Les scores en direct se mettent à jour instantanément",
      nl: "Live scores worden direct bijgewerkt",
    },
  },
  {
    file: "marketing",
    key: "pricing.matrix.realtime.scores.note",
    why: "Wording owner-approved 2026-12-11 (plan-limits gate-fix point 5, second page). What a plan without `realtime` still gets on the public pages: they poll (components/public-site/use-live-competition.ts: HUB_POLL_MS while anything is live; match-centre/use-live-fixture.ts: POLL_MS), so a dash under the row would otherwise read as \"live scores do not update\". No number of seconds. Names the public pages only: the overlay of a stream is not decided by this row.",
    text: {
      en: "Without it, live scores on the public pages still update, a little later.",
      es: "Sin esto, los marcadores en directo de las páginas públicas se siguen actualizando, un poco más tarde.",
      fr: "Sans cela, les scores en direct des pages publiques se mettent quand même à jour, un peu plus tard.",
      nl: "Zonder dit worden live scores op de openbare pagina’s nog steeds bijgewerkt, iets later.",
    },
  },
  {
    file: "ui",
    key: "upgrade.limit.realtime.scores",
    why: "Wording owner-approved 2026-12-11 (plan-limits gate-fix point 5, second page). The in-app comparison's row: the same sentence as pricing.matrix.realtime.scores (pass-comparison.test.ts holds the pair), read through PASS_COMPARE_ROWS (lib/pass-comparison.ts) from plan_entitlements realtime.",
    text: {
      en: "Live scores update instantly",
      es: "Los marcadores en directo se actualizan al instante",
      fr: "Les scores en direct se mettent à jour instantanément",
      nl: "Live scores worden direct bijgewerkt",
    },
  },
  {
    file: "ui",
    key: "upgrade.limit.realtime.scores.note",
    why: "Wording owner-approved 2026-12-11 (plan-limits gate-fix point 5, second page). The in-app row's note, the same sentence as pricing.matrix.realtime.scores.note.",
    text: {
      en: "Without it, live scores on the public pages still update, a little later.",
      es: "Sin esto, los marcadores en directo de las páginas públicas se siguen actualizando, un poco más tarde.",
      fr: "Sans cela, les scores en direct des pages publiques se mettent quand même à jour, un peu plus tard.",
      nl: "Zonder dit worden live scores op de openbare pagina’s nog steeds bijgewerkt, iets later.",
    },
  },
  // ── The extra-organisation TIP (v17 gap wave 7, task 7, #299) ──────────────
  //
  // A FOURTH surface of the half-rate claim, and the one that showed the axis
  // was still not closed. `pricing.faq.groups.a` and the Pro Plus FAQ answer
  // were corrected earlier in this wave; this key said "half your plan's rate",
  // bare, in all four locales the whole time — the same phrase, the same
  // pattern (`en.halfClaim` spells it out), and again nothing pointed the rule
  // at the key. Third occurrence of that defect in one wave.
  //
  // It is also the key that showed `config/tips.ts` is NOT what renders:
  // `components/ui/tip.tsx` reads msg(`tips.${id}.body`) from these
  // dictionaries, so correcting the TypeScript literal alone would have changed
  // nothing a customer sees. The mirror between the two is asserted in
  // dictionary-copy-truth.test.ts for exactly that reason.
  {
    file: "ui",
    key: "tips.billing.extra-org.body",
    why: "the extra-organisation rate, in the ⓘ tip beside the billing-group controls. 'half your plan's rate' unqualified is false — the seed FLOORS the rider to the charm grid (usd pro monthly 1499 -> 699 = 46.6%), so only 'no more than half' is true in every plan x interval x currency combination. Source of truth: config/stripe-plans.json graduated tiers, via riderClaimShape. The 2%/5% clause is registration.fee_percent in plan_entitlements, re-cut by V398 (community 8 -> 5); pro_plus is gone (V393) and aud is gone (V394), so both are out of the arithmetic above.",
    text: {
      en: "Each organisation after the first costs no more than half the base rate. It also moves to your plan's entry-fee rate instead of the one a free organisation pays; the current rates are on the pricing page.",
      es: "Cada organización después de la primera cuesta no más de la mitad de la tarifa base. También pasa a la comisión de inscripción de tu plan, en lugar de la que paga una organización gratuita; las tarifas vigentes están en la página de precios.",
      fr: "Chaque organisation après la première coûte au plus la moitié du tarif de base. Elle passe aussi à la commission d'inscription de votre formule, au lieu de celle que paie une organisation gratuite ; les tarifs en vigueur figurent sur la page des tarifs.",
      nl: "Elke organisatie na de eerste kost hoogstens de helft van het basistarief. Ze gaat ook over op het inschrijfgeldpercentage van je abonnement in plaats van dat van een gratis organisatie; de actuele tarieven staan op de prijzenpagina.",
    },
  },
  // ── The remaining three half-rate surfaces (v17 gap wave 7, task 7 round 2) ──
  //
  // Round 1 reported these as a follow-up and scoped them out. That was the
  // wrong call and the review ruled them in: leaving the identical falsehood on
  // surfaces ADJACENT to the ones just corrected is how this claim family has
  // survived four rounds. With these three the axis is closed — every key in
  // the repo that states the extra-organisation rate is pinned, which is what
  // makes `HALF_CLAIM_KEYS` a decision instead of a list somebody stopped
  // adding to.
  //
  // Two of the three were invisible to `en.halfClaim` as it stood ("half
  // price", "half the plan rate"), so the vocabulary was widened in the same
  // change. The pin does not depend on that widening — it never did — but the
  // secondary net should not have a hole this claim has already walked through.
  {
    file: "marketing",
    key: "pricing.matrix.orgs.max_owned.note",
    why: "the extra-organisation rate, in the /pricing comparison matrix's own footnote on the orgs.max_owned row. Said 'half your plan's rate' bare. Same arithmetic as pricing.faq.groups.a: the seed rounds the rider DOWN (usd pro 1900 -> 900 = 47.4%) while eur/aud are exact halves, so only 'no more than half' is true in all twenty plan x interval x currency combinations. Source of truth: config/stripe-plans.json graduated tiers, via riderClaimShape. The entry-fee half of the sentence is registration.fee_percent and is unchanged.",
    text: {
      en: "Each extra organisation costs no more than half the base rate, and takes your plan's entry-fee rate",
      es: "Cada organización adicional cuesta no más de la mitad de la tarifa base y adopta la comisión de inscripción de tu plan",
      fr: "Chaque organisation supplémentaire coûte au plus la moitié du tarif de base et adopte le taux de frais d'inscription de votre forfait",
      nl: "Elke extra organisatie kost hoogstens de helft van het basistarief en krijgt het inschrijfkostenpercentage van je abonnement",
    },
  },
  // W3 fix round 2, item 6 (controller extension): the fees row's own
  // footnote, added alongside the new pricing.faq.platformFee entry — the fee
  // pills and this row are where a buyer actually forms the percentage
  // number, so the Stripe-fee disclosure belongs here too, not just three
  // sections down in the FAQ. It first said Stripe's fee sat ON TOP of our
  // cut, written for an on_behalf_of charge that never landed; corrected P2
  // 2026-12-22 to the charge path the code runs (see the entry's why).
  // Deliberately names no Stripe rate — that is Stripe's to change.
  {
    file: "marketing",
    key: "pricing.includedBand.eyebrow",
    why: "the band's eyebrow: what is INCLUDED on every plan, the free one too. Deliberately not 'free': streaming costs a Seazn credit. Source of truth: plan_entitlements holds scoring.device_links (V488), streaming.relay and streaming.overlay as true on every plan row, and Match Day carries no entitlement gate. APPROVED 2026-12-14 by owner (band wording): the band reads \"Included on every plan\", not \"Free on every plan\" - the owner ruled the word free false, since a stream costs a Seazn credit and only an own-channel stream on a live Event Pass is free. Layout A (owner pick 2026-12-14); replaces the grey line pricing.everyPlan (owner ruling 2026-11-16).",
    text: {
      en: "Included on every plan",
      es: "Incluido en todos los planes",
      fr: "Inclus dans chaque offre",
      nl: "Inbegrepen in elk abonnement",
    },
  },
  {
    file: "marketing",
    key: "pricing.includedBand.matchDay",
    why: "the band's first tick: Match Day is included on every plan, the free one too. Source of truth: plan_entitlements holds scoring.device_links (V488), streaming.relay and streaming.overlay as true on every plan row, and Match Day carries no entitlement gate. APPROVED 2026-12-14 by owner (band wording): the band reads \"Included on every plan\", not \"Free on every plan\" - the owner ruled the word free false, since a stream costs a Seazn credit and only an own-channel stream on a live Event Pass is free. Layout A (owner pick 2026-12-14); replaces the grey line pricing.everyPlan (owner ruling 2026-11-16).",
    text: {
      en: "Match Day",
      es: "Match Day",
      fr: "Match Day",
      nl: "Match Day",
    },
  },
  {
    file: "marketing",
    key: "pricing.includedBand.remoteScoring",
    why: "the band's second tick: remote scoring from any phone is included on every plan, the free one too. Source of truth: plan_entitlements holds scoring.device_links (V488), streaming.relay and streaming.overlay as true on every plan row, and Match Day carries no entitlement gate. APPROVED 2026-12-14 by owner (band wording): the band reads \"Included on every plan\", not \"Free on every plan\" - the owner ruled the word free false, since a stream costs a Seazn credit and only an own-channel stream on a live Event Pass is free. Layout A (owner pick 2026-12-14); replaces the grey line pricing.everyPlan (owner ruling 2026-11-16).",
    text: {
      en: "Remote scoring from any phone",
      es: "Puntuación remota desde cualquier teléfono",
      fr: "Score à distance depuis n'importe quel téléphone",
      nl: "Scoren op afstand vanaf elke telefoon",
    },
  },
  {
    file: "marketing",
    key: "pricing.includedBand.liveScores",
    why: "the band's fourth tick, beside remote scoring: live scores on the organiser's public pages are included on every plan, the free one too. APPROVED 2026-12-14 by owner (\"add both\", billing redesign PR 6 Task 12): the line is \"Live scores on your public pages\". Source of truth: the public pages show live scores whatever the plan, and the `realtime` entitlement (false on community, true on the pass and Pro) decides only how soon they arrive: the pages poll without it (components/public-site/use-live-competition.ts: HUB_POLL_MS while anything is live; match-centre/use-live-fixture.ts: POLL_MS), which pricing.matrix.realtime.scores.note says in the table's own row. So the band claims the scores, not the speed, and \"instantly\" stays on the row where the plans differ.",
    text: {
      en: "Live scores on your public pages",
      es: "Marcadores en directo en tus páginas públicas",
      fr: "Scores en direct sur vos pages publiques",
      nl: "Live scores op je openbare pagina\u2019s",
    },
  },
  {
    file: "marketing",
    key: "pricing.includedBand.streaming",
    why: "the band's third tick: live streaming from an Android phone is included on every plan (pl-p1 #25, 2026-12-15: the camera app that streams from a phone is Android-only, so the claim names Android, as the rest of the streaming copy now does), the free one too (the stream itself costs Seazn credits, said in the band's note). Source of truth: plan_entitlements holds scoring.device_links (V488), streaming.relay and streaming.overlay as true on every plan row, and Match Day carries no entitlement gate. APPROVED 2026-12-14 by owner (band wording): the band reads \"Included on every plan\", not \"Free on every plan\" - the owner ruled the word free false, since a stream costs a Seazn credit and only an own-channel stream on a live Event Pass is free. Layout A (owner pick 2026-12-14); replaces the grey line pricing.everyPlan (owner ruling 2026-11-16).",
    text: {
      en: "Live streaming from an Android phone",
      es: "Retransmisión en directo desde un teléfono Android",
      fr: "Diffusion en direct depuis un téléphone Android",
      nl: "Livestreaming vanaf een Android-telefoon",
    },
  },
  {
    file: "marketing",
    key: "pricing.includedBand.note",
    why: "the band's small line: each live stream uses one Seazn credit per match or per court, and every plan comes with Seazn credits. streaming.credits.monthly is a positive grant on every plan the page sells (Community and Pro monthly, the Event Pass once), and streamCost (server/relay/domain/stream-cost.ts) charges 1 credit for a paid stream on every destination in both modes; pricing-included-band-truth.test.ts reads both. APPROVED 2026-12-14 by owner (band wording): the band reads \"Included on every plan\", not \"Free on every plan\" - the owner ruled the word free false, since a stream costs a Seazn credit and only an own-channel stream on a live Event Pass is free. Layout A (owner pick 2026-12-14); replaces the grey line pricing.everyPlan (owner ruling 2026-11-16).",
    text: {
      en: "Each live stream uses one Seazn credit per match or per court, and every plan comes with Seazn credits.",
      es: "Cada retransmisión en directo usa un crédito Seazn por partido o por pista, y todos los planes incluyen créditos Seazn.",
      fr: "Chaque diffusion en direct utilise un crédit Seazn par match ou par terrain, et chaque offre comprend des crédits Seazn.",
      nl: "Elke livestream gebruikt één Seazn-credit per wedstrijd of per baan, en elk abonnement bevat Seazn-credits.",
    },
  },
  {
    file: "marketing",
    key: "pricing.matrix.sponsors.monetize.note",
    why: "the sponsorship fee on the Pricing table (owner, 2026-11-17). Source of truth: SPONSOR_PLATFORM_FEE_PERCENT in lib/sponsor-deal-policy.ts, the constant mintDealCheckout charges — fixed whatever the plan (the row's own ticks say which plans can take sponsorships by card), and not registration.fee_percent.",
    text: {
      en: "We keep a fixed 5% of each sponsorship paid by card. It does not change with your plan and is separate from the entry-fee rate.",
      es: "Nos quedamos con un 5% fijo de cada patrocinio pagado con tarjeta. No cambia con tu plan y es independiente de la comisión de inscripción.",
      fr: "Nous gardons 5 % fixes de chaque parrainage payé par carte. Ce taux ne change pas avec votre formule et est distinct de celui des frais d'inscription.",
      nl: "Wij houden een vaste 5% van elke sponsoring die met kaart wordt betaald. Dat verandert niet met je abonnement en staat los van het tarief op inschrijfgeld.",
    },
  },
  {
    file: "marketing",
    key: "pricing.matrix.fees.note",
    why: "that the club pays Stripe's card processing fee on top of our cut, exactly as Stripe charges it, taken from its payout after each payment. Source of truth: server/usecases/registrations/card-fee.ts (run by the webhook after every paid checkout, billing-events/checkout.ts) reads Stripe's fee off the charge's balance transaction and reverses exactly that off the destination charge's transfer (server/usecases/registrations/checkout.ts: transfer_data.destination + application_fee_amount); owner ruling 2026-12-22 (from P2 until then it said Stripe's fee came out of our cut). Names no specific Stripe rate, which is Stripe's to change.",
    text: {
      en: "Our cut of each entry fee taken by card. You pay Stripe's card fee on top, exactly as Stripe charges it, taken from your payout after each payment",
      es: "Nuestra parte de cada cuota pagada con tarjeta. La comisión de tarjeta de Stripe la pagas tú aparte, exactamente como la cobra Stripe, descontada de tu pago tras cada cobro",
      fr: "Notre part de chaque frais d'inscription payé par carte. Les frais de carte de Stripe sont à votre charge en plus, exactement tels que Stripe les facture, déduits de votre versement après chaque paiement",
      nl: "Ons deel van elk inschrijfgeld dat met kaart wordt betaald. De kaartkosten van Stripe betaal je daarbovenop zelf, precies zoals Stripe ze rekent, ingehouden op je uitbetaling na elke betaling",
    },
  },
  {
    file: "marketing",
    key: "pricing.matrix.formatMax",
    why: "the comparison table's cell for a NULL `entrants.per_division.max` (the pass and Pro since V577): the plan sets no ceiling, so each format's own maximum applies. It is the one place a NULL int cell is not an infinity, and the words are the claim: 'unlimited' here would promise a division the product cannot start. lib/pricing-matrix.ts `entrantsCell` decides when it prints.",
    text: {
      en: "Format maximum",
      es: "Máximo del formato",
      fr: "Maximum du format",
      nl: "Maximum van het format",
    },
  },
  // W3 fix round 2, item 6: the dedicated Platform fee FAQ entry — the FAQ
  // covered these rates today only inside "Can I charge entry fees?", which
  // nobody scans looking for the fee, and no copy on the page said how our cut
  // and Stripe's own processing fee relate. All three rates are interpolated
  // live (see the note on pricing.matrix.fees.note above); the WORDS are the
  // claim being pinned — who bears Stripe's fee, and which plan pays which
  // rate.
  {
    file: "marketing",
    key: "pricing.faq.platformFee.a",
    why: "the platform-fee entry: names the three live rates (registration.fee_bps on community/event_pass/pro, V398: 5/4/2) and states that Stripe's card fee is on top of them, paid by the club exactly as Stripe charges it after each payment, and that we keep only our cut. Source of truth for the second claim: server/usecases/registrations/card-fee.ts (run by the webhook after every paid checkout, billing-events/checkout.ts) reads Stripe's fee off the charge's balance transaction and reverses exactly that off the destination charge's transfer (server/usecases/registrations/checkout.ts: transfer_data.destination + application_fee_amount); owner ruling 2026-12-22 (from P2 until then it said Stripe's fee came out of our cut). Rendered only when all three rates are readable (app/[lang]/(marketing)/pricing/page.tsx's platformFeeReadable) — an unreadable rate suppresses the whole entry rather than printing an unfilled placeholder. Names no specific Stripe rate, which is Stripe's to change.",
    text: {
      en: "It's {communityFee}% on Community, {passFee}% with an Event Pass, {proFee}% on Pro — charged on your paid entry fees. Stripe's own card fee is on top of it: you pay it exactly as Stripe charges it, taken from your payout after each payment, and we keep only our cut. Connect your club's Stripe account and payouts go straight to the club.",
      es: "Es del {communityFee}% en Community, {passFee}% con un Event Pass, {proFee}% en Pro — se cobra sobre tus cuotas de inscripción pagadas. La comisión de tarjeta de Stripe va aparte: la pagas tú, exactamente como la cobra Stripe, descontada de tu pago tras cada cobro, y nosotros solo nos quedamos con nuestra parte. Conecta la cuenta de Stripe de tu club y los pagos van directos al club.",
      fr: "C'est {communityFee} % sur Community, {passFee} % avec un Event Pass, {proFee} % sur Pro — prélevé sur vos frais d'inscription payants. Les frais de carte de Stripe s'y ajoutent : ils sont à votre charge, exactement tels que Stripe les facture, déduits de votre versement après chaque paiement, et nous ne gardons que notre commission. Connectez le compte Stripe de votre club et les paiements vont directement au club.",
      nl: "Dat is {communityFee}% op Community, {passFee}% met een Event Pass, {proFee}% op Pro — geheven op je betaalde inschrijfgelden. De kaartkosten van Stripe komen daarbovenop: die betaal je zelf, precies zoals Stripe ze rekent, ingehouden op je uitbetaling na elke betaling, en wij houden alleen onze vergoeding. Koppel het Stripe-account van je club en uitbetalingen gaan rechtstreeks naar de club.",
    },
  },
  // P2 2026-12-22, flipped by the owner the same day: the same claim everywhere else an organiser reads it — who pays Stripe's card
  // processing fee on an entry paid by card (the club, after each payment). Pinned beside the two pricing entries so a change to the
  // charge path is ONE re-read of the whole family, not a hunt.
  {
    file: "marketing",
    key: "product.registration.ticket.body",
    why: "the Registration product page's fee ticket: free and cash entries cost nothing, the plan sets our fee on card entries, and the club pays Stripe's card fee exactly as Stripe charges it, taken from its payout after each payment. Source of truth: server/usecases/registrations/card-fee.ts (run by the webhook after every paid checkout, billing-events/checkout.ts) reads Stripe's fee off the charge's balance transaction and reverses exactly that off the destination charge's transfer (server/usecases/registrations/checkout.ts: transfer_data.destination + application_fee_amount); owner ruling 2026-12-22.",
    text: {
      en: "Free entries and entries paid in cash cost you nothing. For entries paid by card, your plan sets our fee, and you pay Stripe's card fee exactly as Stripe charges it, taken from your payout after each payment. The money goes straight to your club's Stripe account.",
      es: "Las inscripciones gratuitas o pagadas en efectivo no te cuestan nada. En las pagadas con tarjeta, tu plan fija nuestra comisión, y la comisión de tarjeta de Stripe la pagas tú, exactamente como la cobra Stripe, descontada de tu pago tras cada cobro. El dinero llega directamente a la cuenta de Stripe de tu club.",
      fr: "Les inscriptions gratuites ou payées en espèces ne vous coûtent rien. Pour celles payées par carte, votre offre fixe notre commission, et les frais de carte de Stripe sont à votre charge, exactement tels que Stripe les facture, déduits de votre versement après chaque paiement. L'argent va directement sur le compte Stripe de votre club.",
      nl: "Gratis inschrijvingen en contant betaalde inschrijvingen kosten je niets. Bij betaling met kaart bepaalt je abonnement onze vergoeding, en de kaartkosten van Stripe betaal je zelf, precies zoals Stripe ze rekent, ingehouden op je uitbetaling na elke betaling. Het geld gaat rechtstreeks naar het Stripe-account van je club.",
    },
  },
  {
    file: "ui",
    key: "tips.registration.platform-fee.body",
    why: "the in-app tip on the platform fee: charging entry fees is free on every plan, the plan sets the fee we keep on card payments, and the club pays Stripe's card fee exactly as Stripe charges it, taken from its payout after each payment. Source of truth: server/usecases/registrations/card-fee.ts (run by the webhook after every paid checkout, billing-events/checkout.ts) reads Stripe's fee off the charge's balance transaction and reverses exactly that off the destination charge's transfer (server/usecases/registrations/checkout.ts: transfer_data.destination + application_fee_amount); owner ruling 2026-12-22.",
    text: {
      en: "Charging entry fees is free on every plan, Community included. What your plan sets is the fee we keep on card payments — the current rates are on the pricing page. You pay Stripe's card fee exactly as Stripe charges it, taken from your payout after each payment.",
      es: "Cobrar cuotas de inscripción es gratis en todos los planes, Community incluido. Lo que fija tu plan es la comisión que nos quedamos de los pagos con tarjeta — las tarifas actuales están en la página de precios. La comisión de tarjeta de Stripe la pagas tú, exactamente como la cobra Stripe, descontada de tu pago tras cada cobro.",
      fr: "Facturer des frais d'inscription est gratuit sur toutes les offres, Community comprise. Ce que fixe votre offre, c'est la commission que nous prélevons sur les paiements par carte — les taux actuels figurent sur la page des tarifs. Les frais de carte de Stripe sont à votre charge, exactement tels que Stripe les facture, déduits de votre versement après chaque paiement.",
      nl: "Inschrijfgelden vragen is gratis bij elk abonnement, Community inbegrepen. Wat je abonnement bepaalt, zijn de kosten die wij inhouden op kaartbetalingen — de actuele tarieven staan op de prijzenpagina. De kaartkosten van Stripe betaal je zelf, precies zoals Stripe ze rekent, ingehouden op je uitbetaling na elke betaling.",
    },
  },
  {
    file: "ui",
    key: "pay.stepGoLiveDetail",
    why: "the Connect page's Go live step: what a payout is. It lands on Stripe's schedule minus the plan's platform fee and Stripe's card fee, the latter taken after each payment exactly as Stripe charges it. Source of truth: server/usecases/registrations/card-fee.ts (run by the webhook after every paid checkout, billing-events/checkout.ts) reads Stripe's fee off the charge's balance transaction and reverses exactly that off the destination charge's transfer (server/usecases/registrations/checkout.ts: transfer_data.destination + application_fee_amount); owner ruling 2026-12-22.",
    text: {
      en: "Charges enabled: divisions can take card entry fees, entries confirm on payment, and payouts land in your bank on Stripe's schedule — minus the platform fee for your plan and Stripe's card fee, which is taken from your payout after each payment, exactly as Stripe charges it.",
      es: "Cobros habilitados: las divisiones pueden aceptar cuotas de inscripción con tarjeta, las inscripciones se confirman al pagar y los pagos llegan a tu banco según el calendario de Stripe, menos la comisión de plataforma de tu plan y la comisión de tarjeta de Stripe, que se descuenta de tu pago tras cada cobro, exactamente como la cobra Stripe.",
      fr: "Encaissements activés : les divisions peuvent percevoir les frais d'inscription par carte, les inscriptions sont confirmées au paiement, et les versements arrivent sur votre compte bancaire selon le calendrier de Stripe — déduction faite des frais de plateforme de votre forfait et des frais de carte de Stripe, déduits de votre versement après chaque paiement, exactement tels que Stripe les facture.",
      nl: "Betalingen ingeschakeld: divisies kunnen inschrijfgelden per kaart innen, inschrijvingen worden bevestigd bij betaling, en uitbetalingen komen volgens het schema van Stripe op je bankrekening — minus de platformkosten voor je abonnement en de kaartkosten van Stripe, die na elke betaling op je uitbetaling worden ingehouden, precies zoals Stripe ze rekent.",
    },
  },
  {
    file: "ui",
    key: "reg.hub.config.feeExample",
    why: "the division's card option, worked for the fee the organiser typed (P2 #232/#153): the player pays the entry fee and the organiser receives {net}, the entry less applicationFeeMinor (lib/fee-rate.ts, the checkout's own sum), less Stripe's card fee, which is not known until the payment settles and is taken after each payment exactly as Stripe charges it. Source of truth: server/usecases/registrations/card-fee.ts (run by the webhook after every paid checkout, billing-events/checkout.ts) reads Stripe's fee off the charge's balance transaction and reverses exactly that off the destination charge's transfer (server/usecases/registrations/checkout.ts: transfer_data.destination + application_fee_amount); owner ruling 2026-12-22.",
    text: {
      en: "Example: for a {fee} entry the player pays {fee} and you receive {net}, less Stripe's card fee, which is taken from your payout after each payment, exactly as Stripe charges it.",
      es: "Ejemplo: por una inscripción de {fee}, el jugador paga {fee} y tú recibes {net}, menos la comisión de tarjeta de Stripe, que se descuenta de tu pago tras cada cobro, exactamente como la cobra Stripe.",
      fr: "Exemple : pour une inscription à {fee}, le joueur paie {fee} et vous recevez {net}, moins les frais de carte de Stripe, déduits de votre versement après chaque paiement, exactement tels que Stripe les facture.",
      nl: "Voorbeeld: bij een inschrijving van {fee} betaalt de speler {fee} en ontvang je {net}, minus de kaartkosten van Stripe, die na elke betaling op je uitbetaling worden ingehouden, precies zoals Stripe ze rekent.",
    },
  },
  {
    file: "ui",
    key: "reg.hub.config.feeCut",
    why: "the division's card option, said before any fee is typed: our cut is {pct}% of an entry paid by card (the plan's own rate, registration.fee_bps, locked by the first paid entry), and Stripe's card fee is the organiser's on top of it. It said the organiser keeps the rest of every paid entry, which stopped being true when registrations/card-fee.ts began taking Stripe's fee back after each payment (owner ruling 2026-12-22). Nothing is taken from an entry paid to the organiser directly.",
    text: {
      en: "We keep {pct}% of every entry paid by card, and you also pay Stripe's card fee. Our rate locks in for this competition the moment your first entrant pays.",
      es: "Nos quedamos con el {pct}% de cada inscripción pagada con tarjeta, y tú pagas además la comisión de tarjeta de Stripe. Nuestra tasa se fija para esta competición en cuanto paga tu primer inscrito.",
      fr: "Nous gardons {pct}% de chaque inscription payée par carte, et vous payez aussi les frais de carte de Stripe. Notre taux se fixe pour cette compétition dès que votre premier inscrit paie.",
      nl: "Wij houden {pct}% van elke inschrijving die met kaart wordt betaald, en jij betaalt ook de kaartkosten van Stripe. Ons tarief wordt vastgezet voor deze competitie zodra je eerste deelnemer betaalt.",
    },
  },
  {
    file: "ui",
    key: "reg.hub.config.feeExampleTeam",
    why: "feeExample on a team division, where one fee covers the whole team, so it is the team that pays {fee}, not each player. Same sum and same source of truth as feeExample.",
    text: {
      en: "Example: for a {fee} entry each team pays {fee} and you receive {net}, less Stripe's card fee, which is taken from your payout after each payment, exactly as Stripe charges it.",
      es: "Ejemplo: por una inscripción de {fee}, cada equipo paga {fee} y tú recibes {net}, menos la comisión de tarjeta de Stripe, que se descuenta de tu pago tras cada cobro, exactamente como la cobra Stripe.",
      fr: "Exemple : pour une inscription à {fee}, chaque équipe paie {fee} et vous recevez {net}, moins les frais de carte de Stripe, déduits de votre versement après chaque paiement, exactement tels que Stripe les facture.",
      nl: "Voorbeeld: bij een inschrijving van {fee} betaalt elk team {fee} en ontvang je {net}, minus de kaartkosten van Stripe, die na elke betaling op je uitbetaling worden ingehouden, precies zoals Stripe ze rekent.",
    },
  },
  {
    file: "ui",
    key: "orgNew.bill.addToExistingHint",
    why: "the extra-organisation rate, sitting directly above the create-organisation picker's 'add to an existing bill' control — so it is read as the rate that choice will charge. Said 'half price', which en.halfClaim did not match and nl.halfClaim did not match either ('voor de helft van de prijs' needed the determiner to be optional); both were widened. Source of truth: config/stripe-plans.json graduated tiers, via riderClaimShape. It said 'on the same card and invoice', which stopped being true: a yearly attach is charged at the click on an invoice of its own (raiseParams: always_invoice), so only 'the same card' holds for every cadence.",
    text: {
      en: "Every extra organisation costs no more than half the base rate, billed to the same card.",
      es: "Cada organización adicional cuesta no más de la mitad de la tarifa base, con cargo a la misma tarjeta.",
      fr: "Chaque organisation supplémentaire coûte au plus la moitié du tarif de base, prélevée sur la même carte.",
      nl: "Elke extra organisatie kost hoogstens de helft van het basistarief, afgeschreven van dezelfde kaart.",
    },
  },
  {
    file: "ui",
    key: "billing.group.attach.confirmCharge",
    why: "the extra-organisation rate AND the attach charge's TIMING, in the confirmation dialog — the last sentence a payer reads before agreeing. It is now the FALLBACK body only: billing-group-view.ts attachConfirmBody shows it when the price preview failed and no slot is free, so it states no figure and knows no cadence, and therefore names both timings. RATE: said 'half your plan's rate' bare; source of truth is config/stripe-plans.json's graduated tiers, via riderClaimShape. TIMING: an attach raises the plan item through syncGroupQuantityTx with raiseParams(itemCadence(item)) — `always_invoice` + `error_if_incomplete` on a yearly bill (invoiced and charged to the card at the click; a decline refuses and undoes the attach) and `create_prorations` on a monthly one (booked onto the next invoice). It once said 'added to your next invoice' alone, which was true when every attach used create_prorations and is false for a yearly bill.",
    text: {
      en: "{org} moves onto this plan straight away, and your bill goes up by no more than half the base rate — prorated to the rest of this period, and charged to your card now on a yearly plan or added to your next invoice on a monthly one.",
      es: "{org} pasa a este plan de inmediato y tu factura sube no más de la mitad de la tarifa base, prorrateado al resto de este periodo: se cobra ahora a tu tarjeta en un plan anual o se añade a tu próxima factura en uno mensual.",
      fr: "{org} passe sur cette formule immédiatement, et votre facture augmente d'au plus la moitié du tarif de base — au prorata du reste de la période, prélevé sur votre carte maintenant pour une formule annuelle ou ajouté à votre prochaine facture pour une formule mensuelle.",
      nl: "{org} gaat meteen over op dit abonnement en je factuur stijgt met hoogstens de helft van het basistarief — naar rato van de rest van deze periode, nu van je kaart afgeschreven bij een jaarabonnement of toegevoegd aan je volgende factuur bij een maandabonnement.",
    },
  },
  {
    file: "ui",
    key: "billing.group.attach.confirmChargeAmount",
    why: "the SAME dialog when previewAttachCharge returns a figure on a MONTHLY bill (timing next_invoice) — billing-group-view.ts attachConfirmBody picks it, so it is the sentence most monthly payers see; it carried the identical 'goes up by {amount} now' falsehood once. Timing source of truth: raiseParams('month') = create_prorations (lib/subscription-items.ts), sent by syncGroupQuantityTx and priced the same way by previewAttachCharge, booked onto the next invoice. A YEARLY bill's figure reads confirmChargeAmountNow instead (always_invoice, charged at the click). The AMOUNT itself is Stripe's own proration arithmetic via invoices.createPreview, which is read-only and charges nothing.",
    text: {
      en: "Straight away, and your bill goes up by {amount} — prorated to the rest of this period and added to your next invoice.",
      es: "De inmediato, y tu factura sube {amount}, prorrateado al resto de este periodo y añadido a tu próxima factura.",
      fr: "Immédiatement, et votre facture augmente de {amount} — au prorata du reste de la période et ajouté à votre prochaine facture.",
      nl: "Meteen, en je factuur stijgt met {amount} — naar rato van de rest van deze periode en toegevoegd aan je volgende factuur.",
    },
  },
  // ── The attach dialog's THIRD body, and the bound its second was missing ──
  // (v17 gap wave 7, task 7, round 4)
  {
    file: "ui",
    key: "billing.group.attach.confirmTrial",
    why: "the attach dialog on the TRIAL path, which had no body of its own and therefore read the CHARGED one. `attachConfirmKey` selected on `freeSlots` alone, and `freeSlots = max(0, quantity_paid - onBill)` is 0 during a trial because syncGroupQuantity deliberately freezes quantity_paid while trialing (billing-groups.ts:357-362) — so a trialing payer was told their bill goes up and the amount lands on the next invoice, when `raising` is false (`&& !trialing`, :326), proration_behavior is \"none\", and previewAttachCharge returns null at :129. Nothing is prorated at all. groups.md:43 said the opposite two sections away. Source of truth: billing-groups.ts:129, :326, :357-362.",
    text: {
      en: "{org} moves onto this plan straight away and rides your free trial to the same end date — nothing is charged and nothing is added to a bill now. It is first billed when the trial converts.",
      es: "{org} pasa a este plan de inmediato y se acoge a tu prueba gratuita hasta la misma fecha de finalización: no se cobra nada ni se añade nada a ninguna factura ahora. Se factura por primera vez cuando termine la prueba.",
      fr: "{org} passe sur cette formule immédiatement et suit votre essai gratuit jusqu'à la même date de fin — rien n'est prélevé et rien n'est ajouté à une facture maintenant. La première facturation intervient à la conversion de l'essai.",
      nl: "{org} gaat meteen over op dit abonnement en loopt mee met je gratis proefperiode tot dezelfde einddatum — er wordt nu niets in rekening gebracht en niets aan een factuur toegevoegd. De eerste facturatie volgt wanneer de proefperiode overgaat.",
    },
  },
  {
    file: "ui",
    key: "billing.group.attach.confirmFree",
    why: "the attach dialog when a PAID slot is free. 'there is nothing to pay now' is literally true — no charge, and no proration reaches the next invoice — but it was materially incomplete: syncGroupQuantity still RAISES the Stripe item quantity, so the renewal invoice bills the extra seat at the full rider rate. add-an-organisation.md:35 carries the bound ('From the next renewal it is billed like the others'; split out of groups.md in Task 14b), as does detach.mode.release.body; this dialog was the only one of the four surfaces that omitted it, and once its sibling started naming the next invoice explicitly the pair read as 'charged -> next invoice / free -> nothing, full stop'. Source of truth: billing-groups.ts:327-330 (the quantity write happens on every path) and the quantity_paid bookkeeping at :355-370.",
    text: {
      en: "{org} moves onto this plan straight away. You have a slot you have already paid for, so there is nothing to pay now — and nothing is added to your next invoice. From your next renewal onwards it is billed like any other organisation on the bill.",
      es: "{org} pasa a este plan de inmediato. Tienes una plaza que ya has pagado, así que no hay nada que pagar ahora ni se añade nada a tu próxima factura. A partir de tu próxima renovación se factura como cualquier otra organización de la cuenta.",
      fr: "{org} passe sur cette formule immédiatement. Vous avez une place déjà payée : il n'y a donc rien à payer maintenant, et rien n'est ajouté à votre prochaine facture. À partir de votre prochain renouvellement, elle est facturée comme toute autre organisation de la facture.",
      nl: "{org} gaat meteen over op dit abonnement. Je hebt een plek die je al betaald hebt, dus er is nu niets te betalen en er wordt niets aan je volgende factuur toegevoegd. Vanaf je volgende verlenging wordt ze gefactureerd als elke andere organisatie op de rekening.",
    },
  },
  // ── The END of a pass's life (v17 gap #301) ────────────────────────────────
  // Added by the W8 review round, and the reason is measured, not precautionary:
  // this is now the most on-topic pass-lifecycle copy in the app and it was the
  // only pass copy nothing scanned. A control mutation rewrote
  // `reasonTerminal` wholesale and shipped 208/208 GREEN.
  //
  // It cost a live falsehood to find out. `pass.entry.ended.nextBody` shipped
  // saying "Pro lifts the same limits" — false for an `event_pass_l` holder,
  // and contradicted by the comparison table five rows ABOVE it on the same
  // screen (Event Pass L: unlimited entrants; Pro: 256). That is issue #337,
  // which `pricing.faq.upgraded.a` above already documents and deliberately
  // steers around; the in-app string walked into it because nothing pointed a
  // rule at these keys.
  {
    file: "ui",
    key: "pass.entry.ended",
    why: "the ENDED state's name, on <CompetitionPassEntry>, the /upgrade ticket stub and the dashboard seal. It must not read as deleted or refunded: the pass ROW is untouched and the receipt still lists it (server/usecases/billing-manage.ts getPassPurchases — qualified, because lib/billing-manage.ts also exists). Source of truth: lib/entitlements.ts passLockReason (any non-null reason = ended) and its SQL twin V338's pass arm.",
    text: {
      en: "Event Pass ended",
      es: "Pase de evento finalizado",
      fr: "Event Pass terminé",
      nl: "Event Pass beëindigd",
    },
  },
  {
    file: "ui",
    key: "pass.entry.ended.nextBody",
    why: "what is still true once the pass has ended, on the /upgrade page's Pro panel. MUST NOT claim Pro is a superset of the pass — that is #337: plan_entitlements gives event_pass_l entrants.per_division.max = null (unlimited, V341) against pro's 256 (V270), so 'the same limits' is FALSE for an L holder AND is contradicted by the comparison table on the same screen. The approved wording claims only BREADTH (every competition, not just this one) and CONTINUITY (next season), both of which hold for either rung. Source of truth: V341, V270, and upgrade/page.tsx's own header note.",
    text: {
      en: "The pass and its receipt stay on this competition. Pro raises every competition in {org}, not just this one — and keeps raising them next season.",
      es: "El pase y su recibo se quedan en esta competición. Pro mejora todas las competiciones de {org}, no solo esta, y las sigue mejorando la próxima temporada.",
      fr: "Le pass et son reçu restent attachés à cette compétition. Pro améliore toutes les compétitions de {org}, pas seulement celle-ci, et continue de les améliorer la saison prochaine.",
      nl: "De pass en de bon blijven bij deze competitie. Pro upgradet elke competitie in {org}, niet alleen deze — en blijft dat volgend seizoen doen.",
    },
  },
  {
    file: "ui",
    key: "pass.entry.ended.nextEdition",
    why: "the one thing the product can still say YES to. A pass cannot be re-bought for THIS competition (decision #248 Q4, enforced by api/billing/pass-checkout/route.ts and the competition_passes PK on competition_id), but the next edition is a NEW competition and can hold its own pass — so this link must point at competition creation, never at a re-purchase. CADENCE-NEUTRAL on purpose: it said \"next year's edition\" until a weekly ladder and a monthly league both hit it, and nothing in the product makes a competition annual. \"Edition\" carries the continuity the sentence needs without naming an interval the data does not have.",
    text: {
      en: "Create the next edition",
      es: "Crear la próxima edición",
      fr: "Créer la prochaine édition",
      nl: "Volgende editie aanmaken",
    },
  },
  {
    file: "ui",
    key: "pass.dates.waiting.lead",
    why: "the first sentence of the line on a pass whose 30 days have not started. {window} is the figure from lib/event-pass-window.ts. Owner-approved wording of 2026-12-08 (design A). True because the clock starts at the competition's first match (V582 starts_pass_clock).",
    text: {
      en: "Your {window} start at the first match.",
      es: "Tus {window} empiezan en el primer partido.",
      fr: "Vos {window} commencent au premier match.",
      nl: "Je {window} beginnen bij de eerste wedstrijd.",
    },
  },
  {
    file: "ui",
    key: "pass.dates.waiting.rest",
    why: "the second sentence of the same line. {date} is purchase + PASS_SAFETY_STOP_DAYS, the safety stop (V582 safety_stop_at). It is the LATEST end a not-yet-started pass can have, so the sentence says 'at the latest'.",
    text: {
      en: "The pass ends {date} at the latest.",
      es: "El pase termina el {date} como muy tarde.",
      fr: "Le pass se termine le {date} au plus tard.",
      nl: "De pass loopt uiterlijk af op {date}.",
    },
  },
  {
    file: "ui",
    key: "pass.dates.running",
    why: "the line on a running pass: the end instant, date and time, in the organisation's zone. Source of truth: passEndsAtSql = least(clock + 720 h, stop).",
    text: {
      en: "Ends {date}",
      es: "Termina el {date}",
      fr: "Se termine le {date}",
      nl: "Loopt af op {date}",
    },
  },
  {
    file: "ui",
    key: "pass.dates.runningSoon",
    why: "the same line in the last PASS_ENDING_SOON_DAYS days (the date is drawn amber): adds that nothing is deleted when it ends. True: the pass row and the competition's data are never deleted by the end (only a refund or dispute deletes the row).",
    text: {
      en: "Ends {date}. Nothing is deleted when it ends.",
      es: "Termina el {date}. No se elimina nada cuando termina.",
      fr: "Se termine le {date}. Rien n’est supprimé à la fin.",
      nl: "Loopt af op {date}. Er wordt niets verwijderd als de pass afloopt.",
    },
  },
  {
    file: "ui",
    key: "pass.dates.ended",
    why: "the line on an ended pass: nothing is deleted, the day it ended, and that the plan's limits apply again (the resolver stops honouring the pass: V582 pass_applies).",
    text: {
      en: "Nothing is deleted. The pass ended on {date}, so your plan’s limits apply again.",
      es: "No se elimina nada. El pase terminó el {date}, así que vuelven a aplicarse los límites de tu plan.",
      fr: "Rien n’est supprimé. Le pass s’est terminé le {date} : les limites de votre formule s’appliquent de nouveau.",
      nl: "Er wordt niets verwijderd. De pass is afgelopen op {date}, dus de limieten van je abonnement gelden weer.",
    },
  },
  // ── THE THREE PLAN CARDS' BULLETS (entitlements v18 W2) ────────────────────
  //
  // These 22 keys did not exist until this wave. `/pricing` and the home ticket
  // stubs rendered three hardcoded ENGLISH arrays from lib/pricing-cards.ts, in
  // every locale — a Spanish visitor read a localised crossover sentence, a
  // localised FAQ and a localised comparison matrix, then three cards of
  // English. The arrays now hold dictionary KEYS, and every figure they quote
  // is interpolated from plan_entitlements rather than typed into four locale
  // files (a number written into copy goes stale under the row it describes;
  // written into four locales it goes stale four times and is fixed once).
  //
  // So what is pinned here is the WORDING, in four locales side by side — which
  // rows each bullet claims and how it frames them. The NUMBERS are pinned
  // elsewhere and better: lib/__tests__/pricing-cards.test.ts re-renders every
  // card from the live matrix, and lib/__tests__/pricing-card-i18n.test.ts
  // forbids a digit appearing in any of these values in any locale.
  {
    file: "marketing",
    key: "pricing.community.f1",
    why: "Community's active-competition and division caps, on the public card. BOTH figures are interpolated from plan_entitlements at render time (competitions.max_active and divisions.per_competition.max on plan_key 'community', live 3 and 4) — lib/pricing-cards.ts declares the rows and lib/__tests__/pricing-cards.test.ts re-renders the card from the live matrix and asserts both appear, so the numbers cannot rot. What is pinned here is the SENTENCE: which two allowances it names, and that it names them as caps rather than as a grant. Bullet 1 read '10 active competitions' against a cap V393 re-cut to 3 — the card oversold the free tier threefold.",
    text: {
      en: "{competitions} active competitions, {divisions} divisions",
      es: "{competitions} competiciones activas, {divisions} divisiones",
      fr: "{competitions} compétitions actives, {divisions} divisions",
      nl: "{competitions} actieve competities, {divisions} divisies",
    },
  },
  {
    file: "marketing",
    key: "pricing.community.f2",
    why: "Community's entrant ceiling. entrants.per_division.max on 'community' (live 64), interpolated. The words pinned here scope it PER DIVISION — dropping that qualifier turns a per-division cap into an org-wide one, which is the same class of error the plans article shipped when it gave the pass Community's number.",
    text: {
      en: "{entrants} teams or players per division",
      es: "{entrants} equipos o jugadores por división",
      fr: "{entrants} équipes ou joueurs par division",
      nl: "{entrants} teams of spelers per divisie",
    },
  },
  {
    file: "marketing",
    key: "pricing.community.f3",
    why: "the formats a free organiser can actually run. No number and no matrix row of its own: formats.advanced is what the Event Pass LIFTS, so this bullet names the ones below that line (league, groups, knockout, swiss). Naming an advanced format here would sell what the resolver refuses on Community.",
    text: {
      en: "League, groups + knockout & swiss formats",
      es: "Formatos de liga, grupos + eliminatoria y suizo",
      fr: "Formats championnat, poules + élimination directe et suisse",
      nl: "Competitie-, poule- + knock-out- en Zwitserse formats",
    },
  },
  {
    file: "marketing",
    key: "pricing.community.f4",
    why: "that Community can take online registrations AND card entry fees, at a rate. registration.fee_bps on 'community' is interpolated (live 5); registration.paid and registration.enabled are the boolean rows behind the claim, pinned by CARD_SURFACES in lib/__tests__/pricing-cards.test.ts. V310: charging entry fees is free on every plan and only the platform cut differs, so this must not read as though payment were a paid unlock.",
    text: {
      en: "Online registration & entry fees ({fee}% fee on card payments)",
      es: "Inscripción en línea; comisión de plataforma del {fee}% sobre las cuotas pagadas con tarjeta",
      fr: "Inscription en ligne ; {fee} % de frais de plateforme sur les frais d’inscription payés par carte",
      nl: "Online inschrijving; {fee}% platformkosten op inschrijfgelden die met kaart worden betaald",
    },
  },
  {
    file: "marketing",
    key: "pricing.community.f5",
    why: "live standings and a public dashboard on the free tier. dashboard.public.max >= 1 on 'community' is the row; it is INT-shaped, so 1 -> 0 makes the bullet false with no boolean moving, which is why CARD_SURFACES pins it with an atLeast rather than as a boolean.",
    text: {
      en: "Live standings & public dashboard",
      es: "Clasificación en directo y panel público",
      fr: "Classement en direct et tableau de bord public",
      nl: "Live stand & openbaar dashboard",
    },
  },
  {
    file: "marketing",
    key: "pricing.community.f6",
    why: "that a free competition is listed publicly. discovery.listed on 'community'. Deliberately NOT a share-loop claim: V396 (owner ruling 2026-09-03) made dashboard.player_profiles, embeds.enabled and news.auto paid on Free, so a bullet naming any of those would sell what the resolver now refuses.",
    // `{host}` is the configured origin's host (cardBullets fills it): the printed words are unchanged.
    text: {
      en: "Listed on the {host} showcase",
      es: "Listado en el escaparate de {host}",
      fr: "Référencé sur la vitrine {host}",
      nl: "Vermeld in de {host}-etalage",
    },
  },
  {
    file: "marketing",
    key: "pricing.community.f7",
    why: "Wording owner-approved 2026-12-11 (the ruling behind it is the owner's, 2026-12-08). That the slideshow and the court screens are on EVERY plan, Community included (plan limits C7, owner 2026-12-08: the slideshow was found to run on Community while the pass card and the comparison tied it to a paid plan). No plan_entitlements row backs it: nothing asks hasFeature to open them, so CARD_SURFACES lists it as unclaimed with that reason, and `server/tv/__tests__/screens-every-plan.test.ts` opens both as a Community organisation and scans every door for a gate. Deliberately says nothing about how fast they update: that is `realtime`, claimed on the pass and Pro cards.",
    text: {
      en: "Slideshow & court screens for your TVs",
      es: "Presentación y pantallas de pista para tus teles",
      fr: "Diaporama et écrans de terrain pour vos télés",
      nl: "Diavoorstelling & baanschermen voor je tv's",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.f1",
    why: "the pass's DURATION, on its own card, with the scope word that is load-bearing too: ONE competition, not the organisation. Duration since plan-limits C2 (migration V582, lib/event-pass-window.ts): the pass ends at the earlier of PASS_WINDOW_DAYS from the competition's first match and PASS_SAFETY_STOP_DAYS from the purchase. The figures are slots ({window}, {stop}) filled in the language's own plural from those constants, never typed in the dictionary. Owner-approved sentence of 2026-12-08 (page 2026-12-08_event-pass-dates-options, section 4).",
    text: {
      en: "Upgrades ONE competition for {window} from its first match",
      es: "Mejora UNA competición durante {window} desde su primer partido",
      fr: "Améliore UNE compétition pendant {window} à compter de son premier match",
      nl: "Upgradet ÉÉN competitie gedurende {window} vanaf de eerste wedstrijd",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.span.days.one",
    why: "the singular of a count of days, for the figures the pricing page prints ({window}, {stop}) in the pass copy. The words are the claim's unit; the number is lib/event-pass-window.ts's.",
    text: {
      en: "{count} day",
      es: "{count} día",
      fr: "{count} jour",
      nl: "{count} dag",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.span.days.other",
    why: "the plural of a count of days, same use. English and the three other languages differ in plural category, so each has its own pair.",
    text: {
      en: "{count} days",
      es: "{count} días",
      fr: "{count} jours",
      nl: "{count} dagen",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.f2",
    why: "the size a pass buys. divisions.per_competition.max and entrants.per_division.max on 'event_pass' (25 divisions and a NULL entrants cell since V577; a number prints through this key, NULL through `pricing.pass.f2.formatMax`), both interpolated. It named BOTH rungs' ceilings until the owner took the L rung off sale on 2026-09-05; the second half then advertised 512 entrants with no checkout behind it, so it went. 'the pass bullet names the division cap of every rung on sale, and no other' in lib/__tests__/pricing-cards.test.ts reads SELLABLE_PASS_KEYS and reds if a withdrawn rung's numbers come back.",
    text: {
      en: "{divisions} divisions, {entrants} teams or players each",
      es: "{divisions} divisiones, {entrants} equipos o jugadores cada una",
      fr: "{divisions} divisions, {entrants} équipes ou joueurs chacune",
      nl: "{divisions} divisies, elk {entrants} teams of spelers",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.f2.formatMax",
    why: "the pass bullet 2 when the pass's entrants cell is NULL (V577): the division count is interpolated and the entrants half says 'up to the format's maximum' in words, because a NULL cell is each format's own ceiling and never 'unlimited'. Declared as `ifNull` on the bullet in lib/pricing-cards.ts and enforced by cardBullets, which only rewords a NULL entrants cell.",
    text: {
      en: "{divisions} divisions, entrants up to the format's maximum",
      es: "{divisions} divisiones, participantes hasta el máximo del formato",
      fr: "{divisions} divisions, participants jusqu'au maximum du format",
      nl: "{divisions} divisies, deelnemers tot het maximum van het format",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.f3",
    why: "the formats the pass unlocks over Community. formats.advanced on 'event_pass'. Named as EXAMPLES (americano, ladders) rather than as the complete set, because the row is a single boolean and enumerating it would make the copy owe an update to every format added behind it. W3 fix round 1: the examples were 'double elim, ladders', but formats.double_elim is TRUE on community (V393+ growth cell) — Free already has double elimination, so the bullet sold a buyer their own capability. Swapped the false example for 'americano', which formats.advanced actually gates (design doc 2026-09-02-entitlements-v18-three-tier-design.md §2: americano, ladders, custom brackets, feeds). Guarded by lib/copy-truth.ts's localePaidOverclaimFaults, which reds if this drifts back.",
    text: {
      en: "Advanced formats — americano, ladders",
      es: "Formatos avanzados: americano y escaleras",
      fr: "Formats avancés — americano, échelles",
      nl: "Geavanceerde formats — americano, ladders",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.f4",
    why: "the pass's platform fee, AS A SAVING. Both rates are interpolated — registration.fee_bps on 'event_pass' and on 'community' (live 4 against 5, V398's additive ladder 5/4/2/1). Two rows on purpose: quoting only the pass's own rate would survive Community's moving and stop being a saving at all, and this is the bullet a buyer does the arithmetic with.",
    text: {
      en: "{fee}% platform fee on entry fees taken by card, not {communityFee}%",
      es: "Comisión de plataforma del {fee}% sobre las cuotas de inscripción pagadas con tarjeta, no del {communityFee}%",
      fr: "{fee} % de frais de plateforme sur les frais d’inscription payés par carte, au lieu de {communityFee} %",
      nl: "{fee}% platformkosten op inschrijfgelden die met kaart worden betaald, niet {communityFee}%",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.f5",
    why: "the two boolean grants the pass lifts that a buyer can see on a public page: exports.branded and dashboard.player_profiles. NOT 'custom branding & PDF/XLSX exports' — branding and exports are both true for Community (V310), so that wording sold the pass something it does not add.",
    text: {
      en: "Branded exports & public player cards",
      es: "Exportaciones personalizadas y fichas públicas de jugador",
      fr: "Exports personnalisés et fiches joueurs publiques",
      nl: "Exports met huisstijl & openbare spelerskaarten",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.f6",
    why: "sponsorship. sponsors.tiers and sponsors.monetize on 'event_pass' — the paid half is what makes this a pass claim rather than a Community one, so both halves are load-bearing. RE-WORDED (sponsor deals PR 2, batch J): it said 'paid sponsorship packages', but packages are on EVERY plan now (sponsor deals D17: Community creates and sells them as offline and complimentary deals; server/usecases/sponsors.ts createSponsorPackage calls server/sponsors/deal-gates.ts assertPlacementAllowed, which gates only a tier above partner and a one-competition scope). What `sponsors.monetize` actually lifts is ONLINE INVOICES (deal-gates.ts assertOnlineAllowed, plus a Stripe Connect account), and `sponsors.tiers` is the tiers - so the claim now names those two, one for one.",
    text: {
      en: "Sponsor tiers & online sponsor invoices",
      es: "Niveles de patrocinadores y facturas en línea para patrocinadores",
      fr: "Niveaux de sponsors et factures en ligne pour les sponsors",
      nl: "Sponsorniveaus & online facturen voor sponsors",
    },
  },
  {
    file: "marketing",
    key: "pricing.pass.f7",
    why: "Wording owner-approved 2026-12-11 (plan limits C7). Realtime on the passed competition. The realtime row on 'event_pass' (CARD_SURFACES: \"updated instantly\"). The slideshow and the court screens themselves are on every plan (plan limits C7), so the claim is that the pass makes them update instantly (push instead of a poll); the comparison table's row is 'Screens update instantly', one claim in both places. It used to read 'Realtime scoreboard & slideshow', which tied the slideshow to the pass.",
    text: {
      en: "Slideshow & court screens, updated instantly",
      es: "Presentación y pantallas de pista, actualizadas al instante",
      fr: "Diaporama et écrans de terrain, mis à jour instantanément",
      nl: "Diavoorstelling & baanschermen, direct bijgewerkt",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.f1",
    why: "Pro's competition and division allowances — the bullet that had to SPLIT. competitions.max_active is null on pro (unlimited) while divisions.per_competition.max is 20 since V393, so one bullet covering both rows outlived a change to either and came to promise a cap the resolver enforces at 20. The division figure is interpolated; 'unlimited' is a word about a NULL row, and CARD_SURFACES faults it the moment that row takes a number.",
    text: {
      en: "Unlimited competitions, {divisions} divisions each",
      es: "Competiciones ilimitadas, {divisions} divisiones cada una",
      fr: "Compétitions illimitées, {divisions} divisions chacune",
      nl: "Onbeperkt aantal competities, elk {divisions} divisies",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.f2",
    why: "Pro's entrant ceiling. entrants.per_division.max on 'pro' (NULL since V577, which prints through `pricing.pro.f2.formatMax`; a number prints through this key), interpolated, per division for the same reason Community's is.",
    text: {
      en: "{entrants} teams or players per division",
      es: "{entrants} equipos o jugadores por división",
      fr: "{entrants} équipes ou joueurs par division",
      nl: "{entrants} teams of spelers per divisie",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.f2.formatMax",
    why: "Pro's entrants bullet when its `entrants.per_division.max` cell is NULL (V577): 'up to the format's maximum', in words and per division, because a NULL cell is each format's own ceiling and never 'unlimited'. Declared as `ifNull` on the bullet in lib/pricing-cards.ts and enforced by cardBullets.",
    text: {
      en: "Entrants per division up to the format's maximum",
      es: "Participantes por división hasta el máximo del formato",
      fr: "Participants par division jusqu'au maximum du format",
      nl: "Deelnemers per divisie tot het maximum van het format",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.f3",
    why: "Pro's platform fee. registration.fee_bps on 'pro' (live 2), interpolated. Stated as a rate on entry fees rather than as an unlock — taking entry fees is free on every plan since V310.",
    text: {
      en: "{fee}% platform fee on entry fees taken by card",
      es: "Comisión de plataforma del {fee}% sobre las cuotas de inscripción pagadas con tarjeta",
      fr: "{fee} % de frais de plateforme sur les frais d’inscription payés par carte",
      nl: "{fee}% platformkosten op inschrijfgelden die met kaart worden betaald",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.f4",
    why: "the one scoring row that is still Pro-only. It read 'Ball-by-ball & rally scoring, player stats' until W1 (owner ruling 2026-08-30); V390 deleted scoring.ball_by_ball and scoring.rally_by_rally from plan_entitlements, so two thirds of that sentence pointed at no row AND sold Community something it already has. stats.player was the survivor. W3-A (2026-09-06, V399) split stats.player again: the per-division record it named is free on every plan too now, so this bullet was rewritten a second time to name the capability that is genuinely still Pro-only — the cross-division career rollup, its own new key stats.player.career.",
    text: {
      en: "Career stats across competitions",
      es: "Estadísticas de carrera entre competiciones",
      fr: "Statistiques de carrière entre compétitions",
      nl: "Carrièrestatistieken tussen competities",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.f5",
    why: "three boolean Pro grants in one line: officials rows, exports and api.access. A list rather than three bullets because none of them is the reason anyone buys Pro; each is pinned individually by CARD_SURFACES so the compression cannot hide one going false. It named device links as a fourth until V488 (owner ruling 2026-11-02): remote scoring is free on every plan now, so the Pro card no longer sells it.",
    text: {
      en: "Officials, exports, API keys",
      es: "Árbitros, exportaciones y claves de API",
      fr: "Officiels, exports et clés API",
      nl: "Officials, exports en API-sleutels",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.f6",
    why: "how a Pro org's public pages LOOK. dashboard.theme on 'pro' — the key V397 split out of dashboard.branding. It replaced a badge-removal claim: V396 (owner ruling 2026-09-03) made badge removal enterprise-only, so every self-serve plan carries the badge and that bullet promised a row Pro no longer holds. Replaced rather than dropped, because the card should keep a visual-differentiator claim and this is one the matrix backs.",
    text: {
      en: "Your club colours on public pages & slideshow",
      es: "Los colores de tu club en las páginas públicas y la presentación",
      fr: "Les couleurs de votre club sur les pages publiques et le diaporama",
      nl: "De kleuren van je club op openbare pagina’s & de diavoorstelling",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.f7",
    why: "discipline.enforced on 'pro' (v16 league-ops, V293). Suspensions tracked automatically, which is a claim about enforcement rather than about record-keeping — Community can still write a card into a match.",
    text: {
      en: "Suspensions & discipline tracking",
      es: "Seguimiento de suspensiones y disciplina",
      fr: "Suivi des suspensions et de la discipline",
      nl: "Schorsingen & disciplineregistratie",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.f8",
    why: "two officials rows in one bullet: officials.auto (V393 brought it down to Pro from the deleted tier above it, so the Pro card can make this claim for the first time) and officials.marks (V294). Folded together rather than added as a tenth bullet; both are pinned in CARD_SURFACES.",
    text: {
      en: "Auto officials assignment & ratings",
      es: "Asignación automática de árbitros y valoraciones",
      fr: "Attribution automatique des officiels et notations",
      nl: "Automatische toewijzing van officials & beoordelingen",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.f9",
    why: "news.auto on 'pro' (V295). Drafted, not published — the word matters, because the feature writes a draft for a human to send.",
    text: {
      en: "Auto-drafted result posts",
      es: "Publicaciones de resultados redactadas automáticamente",
      fr: "Articles de résultats rédigés automatiquement",
      nl: "Automatisch opgestelde wedstrijdverslagen",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.f10",
    why: "Wording owner-approved 2026-12-11 (plan limits C7). Realtime on Pro. The realtime row on 'pro' (CARD_SURFACES: \"updated instantly\"), the same sentence as the pass card's last bullet for the same row (plan limits C7). The slideshow and court screens themselves are on every plan; Pro's differ in updating instantly. Sits after the colours-on-the-slideshow bullet (pricing.pro.f6, `dashboard.theme`) so the two slideshow lines read together.",
    text: {
      en: "Slideshow & court screens, updated instantly",
      es: "Presentación y pantallas de pista, actualizadas al instante",
      fr: "Diaporama et écrans de terrain, mis à jour instantanément",
      nl: "Diavoorstelling & baanschermen, direct bijgewerkt",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.per",
    why: "the '/month' suffix beside the Pro card's headline figure, and the word that decides whether the number above it is read as a monthly or a yearly price. Source of truth: config/stripe-plans.json plans[pro].prices.monthly.interval = 'month'; with the annual toggle ON the page divides the ANNUAL amount by twelve (pricing/page.tsx) so the suffix stays true in both toggle states. It was the literal '/month' in every locale until 2026-09-05, on a page whose every other price honours the currency switcher.",
    text: {
      en: "/month",
      es: "/mes",
      fr: "/mois",
      nl: "/maand",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.annualBilled",
    why: "the yearly TOTAL under the per-month figure, shown while the annual toggle is on. {total} is interpolated by pricing/page.tsx from proPrice('annual', currency) — never typed into a locale file, because the seed prices each market independently (usd 12899 / eur 10899 / gbp 8899 / inr 499900) and a figure frozen into copy goes stale four times and is corrected once. The words are the claim that this amount is charged ONCE A YEAR rather than monthly.",
    text: {
      en: "{total} billed yearly",
      es: "{total} facturado al año",
      fr: "{total} facturé à l'année",
      nl: "{total} per jaar gefactureerd",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.annualSaving",
    why: "WHAT PAYING YEARLY IS WORTH, in the emerald badge on the Pro card. It said 'save 30%' — hardcoded English, and false in every market: derived from config/stripe-plans.json the base tier saves 28.29% usd / 30.08% eur / 32.52% gbp / 30.45% inr, and the extra-organisation rider 23.71% / 24.89% / 26.54% / 30.35%. No single percentage can be right, so the claim is a FLOOR read off the ladder — a year costs 8.10 to 9.16 monthly payments at the eight live price points, so 'more than two months free' is true everywhere with room. DELIBERATELY THE SAME WORDING as pricing.faq.annual.a and billing.annualSaves: one fact, one sentence, and dictionary-copy-truth's annual suite judges all three against annualPricePoints() together.",
    text: {
      en: "more than two months free",
      es: "más de dos meses gratis",
      fr: "plus de deux mois offerts",
      nl: "meer dan twee maanden gratis",
    },
  },
  {
    file: "marketing",
    key: "pricing.pro.monthlyNote",
    why: "shown in place of the yearly line when the toggle is OFF, and it makes two claims: that this price is billed monthly, and that the interval can be changed later. Source of truth for the second, RE-CHECKED against the tree rather than assumed: POST /api/billing/interval -> applyIntervalChange in lib/billing-manage.ts swaps the subscription's price with proration, with GET /api/billing/interval/preview quoting the charge first, and components/billing-manage.tsx renders the control (billing.intervalChange.toYearly / .toMonthly). So 'any time' is the product's behaviour, not a marketing flourish.",
    text: {
      en: "Billed monthly · switch to yearly any time",
      es: "Facturación mensual · cambia a anual cuando quieras",
      fr: "Facturation mensuelle · passez à l'annuel à tout moment",
      nl: "Maandelijkse facturering · stap altijd over op jaarlijks",
    },
  },
  {
    file: "marketing",
    key: "pricing.streams.worth",
    why: "what the included Seazn credits are WORTH, in the viewer's currency (owner-approved 2026-12-14, Task 7b). The price is interpolated live by lib/stream-credit-worth.ts: count x the per-credit rate of the best-value pack on sale, at LIST price (never the discounted one), half-up, through formatMinor; with no pack price for the currency the page prints the plain count line and never this one. The pin guards the words: it says the credits are 'worth' that much, not that they cost it, and not that a pack sale lowers it.",
    text: {
      en: "worth {price}",
      es: "con un valor de {price}",
      fr: "d'une valeur de {price}",
      nl: "ter waarde van {price}",
    },
  },
  {
    file: "marketing",
    key: "pricing.streams.perMonthWorth.one",
    why: "what the included Seazn credits are WORTH, in the viewer's currency (owner-approved 2026-12-14, Task 7b). The price is interpolated live by lib/stream-credit-worth.ts: count x the per-credit rate of the best-value pack on sale, at LIST price (never the discounted one), half-up, through formatMinor; with no pack price for the currency the page prints the plain count line and never this one. The pin guards the words: it says the credits are 'worth' that much, not that they cost it, and not that a pack sale lowers it. This line is the Community/Pro monthly chip or the Event Pass ticket: the cadence words (a month, one-time, expires when the pass ends) are the same claims pricing.streams.perMonth/passGrant pin.",
    text: {
      en: "{count} Seazn credit / month, worth {price}",
      es: "{count} crédito Seazn / mes, con un valor de {price}",
      fr: "{count} crédit Seazn / mois, d'une valeur de {price}",
      nl: "{count} Seazn-credit / maand, ter waarde van {price}",
    },
  },
  {
    file: "marketing",
    key: "pricing.streams.perMonthWorth.other",
    why: "what the included Seazn credits are WORTH, in the viewer's currency (owner-approved 2026-12-14, Task 7b). The price is interpolated live by lib/stream-credit-worth.ts: count x the per-credit rate of the best-value pack on sale, at LIST price (never the discounted one), half-up, through formatMinor; with no pack price for the currency the page prints the plain count line and never this one. The pin guards the words: it says the credits are 'worth' that much, not that they cost it, and not that a pack sale lowers it. This line is the Community/Pro monthly chip or the Event Pass ticket: the cadence words (a month, one-time, expires when the pass ends) are the same claims pricing.streams.perMonth/passGrant pin.",
    text: {
      en: "{count} Seazn credits / month, worth {price}",
      es: "{count} créditos Seazn / mes, con un valor de {price}",
      fr: "{count} crédits Seazn / mois, d'une valeur de {price}",
      nl: "{count} Seazn-credits / maand, ter waarde van {price}",
    },
  },
  {
    file: "marketing",
    key: "pricing.streams.passGrantWorth.one",
    why: "what the included Seazn credits are WORTH, in the viewer's currency (owner-approved 2026-12-14, Task 7b). The price is interpolated live by lib/stream-credit-worth.ts: count x the per-credit rate of the best-value pack on sale, at LIST price (never the discounted one), half-up, through formatMinor; with no pack price for the currency the page prints the plain count line and never this one. The pin guards the words: it says the credits are 'worth' that much, not that they cost it, and not that a pack sale lowers it. This line is the Community/Pro monthly chip or the Event Pass ticket: the cadence words (a month, one-time, expires when the pass ends) are the same claims pricing.streams.perMonth/passGrant pin.",
    text: {
      en: "+{count} Seazn credit, worth {price}, one-time. It expires when the pass ends.",
      es: "+{count} crédito Seazn, con un valor de {price}, una sola vez. Caduca cuando termina el pase.",
      fr: "+{count} crédit Seazn, d'une valeur de {price}, une seule fois. Il expire à la fin du pass.",
      nl: "+{count} Seazn-credit, ter waarde van {price}, eenmalig. Hij vervalt als de pass afloopt.",
    },
  },
  {
    file: "marketing",
    key: "pricing.streams.passGrantWorth.other",
    why: "what the included Seazn credits are WORTH, in the viewer's currency (owner-approved 2026-12-14, Task 7b). The price is interpolated live by lib/stream-credit-worth.ts: count x the per-credit rate of the best-value pack on sale, at LIST price (never the discounted one), half-up, through formatMinor; with no pack price for the currency the page prints the plain count line and never this one. The pin guards the words: it says the credits are 'worth' that much, not that they cost it, and not that a pack sale lowers it. This line is the Community/Pro monthly chip or the Event Pass ticket: the cadence words (a month, one-time, expires when the pass ends) are the same claims pricing.streams.perMonth/passGrant pin.",
    text: {
      en: "+{count} Seazn credits, worth {price}, one-time. They expire when the pass ends.",
      es: "+{count} créditos Seazn, con un valor de {price}, una sola vez. Caducan cuando termina el pase.",
      fr: "+{count} crédits Seazn, d'une valeur de {price}, une seule fois. Ils expirent à la fin du pass.",
      nl: "+{count} Seazn-credits, ter waarde van {price}, eenmalig. Ze vervallen als de pass afloopt.",
    },
  },
  {
    file: "marketing",
    key: "pricing.matrix.streaming.own_channel_free.unlimited",
    why: "the Event Pass cell of the comparison's 'Streaming to your own channel' row (owner-approved 2026-12-14, Task 7b: 'Unlimited streams to your own channel (YouTube)'). 'Unlimited' is checked against the engine, not asserted: streamCost('own_channel', {ownChannelFree:true}) is 0 credits and admit() has no count-of-streams ceiling, only courts at once, the phone and recording storage (pricing-matrix-stream-rows.test.ts reads AdmitInput's own declaration for any count of streams, and sweeps free admissions over balances and restarts). It is shown only for a plan whose streaming.own_channel_free cell is true, so a plan that does not hold the flag can never say it.",
    text: {
      en: "Unlimited streams to your own channel (YouTube)",
      es: "Emisiones ilimitadas a tu propio canal (YouTube)",
      fr: "Diffusions illimitées sur votre propre chaîne (YouTube)",
      nl: "Onbeperkte streams naar je eigen kanaal (YouTube)",
    },
  },
  {
    file: "marketing",
    key: "pricing.matrix.streaming.own_channel_free.perMatch.one",
    why: "the Community and Pro cells of the 'Streaming to your own channel' row: the cost of a match on a plan that does not hold streaming.own_channel_free. The count is NOT typed here: it is streamCost('own_channel', {ownChannelFree:false}).credits, the engine's own number (1), and the cell says it only for a plan whose flag is false, so flipping the flag flips the sentence (pricing-matrix-stream-rows.test.ts).",
    text: {
      en: "{count} Seazn credit per match",
      es: "{count} crédito Seazn por partido",
      fr: "{count} crédit Seazn par match",
      nl: "{count} Seazn-credit per wedstrijd",
    },
  },
  {
    file: "marketing",
    key: "pricing.matrix.streaming.own_channel_free.perMatch.other",
    why: "the Community and Pro cells of the 'Streaming to your own channel' row: the cost of a match on a plan that does not hold streaming.own_channel_free. The count is NOT typed here: it is streamCost('own_channel', {ownChannelFree:false}).credits, the engine's own number (1), and the cell says it only for a plan whose flag is false, so flipping the flag flips the sentence (pricing-matrix-stream-rows.test.ts).",
    text: {
      en: "{count} Seazn credits per match",
      es: "{count} créditos Seazn por partido",
      fr: "{count} crédits Seazn par match",
      nl: "{count} Seazn-credits per wedstrijd",
    },
  },
  {
    file: "marketing",
    key: "pricing.matrix.streaming.courts_at_once.upTo.one",
    why: "the line under the Event Pass's 'Unlimited streams' sentence: the courts it can stream at once. The figure is interpolated live from streaming.courts_at_once.max (V577: 8 on the pass); admit() refuses a stream over that ceiling with a limit, which is why 'up to' is the right word.",
    text: {
      en: "up to {count} court at once",
      es: "hasta {count} pista a la vez",
      fr: "jusqu'à {count} terrain en même temps",
      nl: "tot {count} baan tegelijk",
    },
  },
  {
    file: "marketing",
    key: "pricing.matrix.streaming.courts_at_once.upTo.other",
    why: "the line under the Event Pass's 'Unlimited streams' sentence: the courts it can stream at once. The figure is interpolated live from streaming.courts_at_once.max (V577: 8 on the pass); admit() refuses a stream over that ceiling with a limit, which is why 'up to' is the right word.",
    text: {
      en: "up to {count} courts at once",
      es: "hasta {count} pistas a la vez",
      fr: "jusqu'à {count} terrains en même temps",
      nl: "tot {count} banen tegelijk",
    },
  },
];
