description: Work out how someone gets back into their account after losing every phone and tablet they own — including keeping a spare means of authority in a safe or a bank rather than on a device.
files: packages/taleus-app/design/stories/mobile/12-keys-and-backup.md, packages/taleus-app/design/stories/mobile/13-my-devices.md, packages/taleus-app/design/stories/mobile/50-recover-after-losing-a-device.md, docs/architecture.md
difficulty: hard
----
## Why this ticket exists

Taleus assumes a party is a set of devices that act together, and that losing one is survivable
because another remains. The design has one honest gap: a party who loses **every** device has, at
present, only one route back — a counterparty vouching for them. That route works, but it is a
social act rather than a technical one, it depends on the counterparty's willingness and judgment,
and the architecture already notes it can be abused by a malicious counterparty.

There is an obvious missing option: something the party keeps **off their devices entirely** — in a
safe, a deposit box, a sealed envelope — that can bring a new device back into service without
asking anybody. Sereus is expected to grow this capability; we would like our app design to be
compatible with that direction rather than to invent a parallel scheme.

The app-side stories that depend on this (`12-keys-and-backup`, and the still-unwritten
`13-my-devices` and `50-recover-after-losing-a-device`) were written against assumptions about how a
cadre behaves. Those assumptions need checking against what `@serfab/cadre-core` and the cadre host
actually do and plan to do.

## Outcomes we're after

- A party can put something away, once, that lets them re-establish themselves later from nothing
  but that item and a new device.
- Using it needs no counterparty and no other device — that is the entire point of holding it.
- Holding it is not itself dangerous: a person who keeps it in a drawer rather than a safe should
  understand what they have exposed.
- The party's identity survives the process. Recovering is not the same as becoming a new person, so
  history, tallies, and counterparty relationships stay intact.
- A party can find out what protections they currently have, in terms of what each protects against.
- Whatever emerges stays consistent with Sereus's own direction — this should not become a Taleus
  fork of cadre key management.

## Work this ticket covers

- **Check the stories against reality.** Read `12-keys-and-backup` (and the device/recovery stubs)
  against what cadre-core and cadre-host actually support today and intend to support. Note where
  the stories assume something that does not exist, and say whether the story or the assumption
  should move.
- **Establish what an off-device spare authority is** in this system, and what it can do: add a
  device, replace a lost set, something narrower.
- **Coordinate with the Sereus maintainer** on where this belongs. If the capability is platform-level,
  the output of this ticket may be a request upstream rather than code here.

## Open questions

- Whether this is one item or several, and whether losing it is itself a compromise that needs
  responding to.
- How it relates to the counterparty-attested route that already exists — alternative, complement,
  or fallback of last resort.
- What a person is actually told to do with it, given most people have no safe and will photograph it.
- Whether an always-on node in the party's own cadre changes the picture, since such a party always
  has a second device by construction.

## Not in scope

The app screens themselves — `feat-device-and-recovery-surface` covers presenting devices and
recovery to a person. This ticket is about what there is to present.

## Merged from `feat-total-loss-recovery`

## Why this ticket exists

A party who loses every device — and who kept nothing off-device — can no longer act on any of their
tallies. What their counterparties owe them still exists; their ability to do anything about it does
not.

The schema already carries a route back: `PartyKeyAdoption`, where a counterparty attests a fresh key
for the recovering party, keeping the party's identity and history intact. The architecture is candid
that this is the one path introducing a key into a party's authorized set *without* an existing key
of that party, and that a malicious counterparty can therefore re-key its counterpart unilaterally.

The concern that prompted this ticket is narrower and sharper: **if the app ever displays an incoming
"authorize this person" request, that prompt is itself the attack.** An official-looking in-app
message asking a user to re-admit someone is a far easier thing to forge, socially, than a phone call
from a stranger — and the user has been trained by the app to trust what the app shows them. The app
stories therefore now keep total-loss recovery entirely out of band: the recovering party phones or
visits their counterparty, who satisfies themselves however they like, and no request of any kind
arrives in anyone's app.

That leaves a design question worth answering deliberately rather than by default.

## The question

When a surviving counterparty has satisfied themselves that this really is the person they have been
trading with, what should they be able to do?

- **Settle and start fresh.** They settle what is between them and open a new tally with the
  recovering party's new identity. Always available, needs no new mechanism, and is what the app
  stories currently assume. The cost is that the relationship's history does not carry across, and
  every counterparty must be visited separately.
- **Admit a new identity to the existing tally.** The relationship, its history, and its terms
  survive. This is what `PartyKeyAdoption` was designed for. The cost is that a mechanism exists for
  substituting who a party *is* on an existing tally — and whatever the app does to initiate it is a
  target.

These are not mutually exclusive: the first could be the ordinary route with the second reserved for
relationships where the history genuinely matters.

## Outcomes we're after

- A party who has lost everything has a path back to trading with each of their counterparties.
- No path back can be initiated by a message the recovering party's side controls — the surviving
  counterparty acts on their own judgment, from their own side.
- Nothing the app shows can be mistaken for the system vouching for someone's identity.
- A counterparty who declines to help is not penalized, and their decision does not affect the
  recovering party's other tallies.
- Whatever the value a counterparty owes, losing devices does not forfeit it.

## Work this ticket covers

- A security analysis of the adoption path as it exists: who can initiate it, what a malicious
  counterparty can do with it, what a compromised device can do with it, and what the recovering
  party can prove at each step.
- A recommendation on the question above, including whether adoption should remain in the schema at
  all if the app is never to expose it.
- If adoption stays: how a counterparty initiates it *from their own side* after out-of-band
  verification, such that nothing arriving over the network can trigger or resemble it.
- Whatever is decided, state it in `docs/architecture.md` — the recovery section currently describes
  the ceremony without saying how a person is meant to reach it.

## Open questions

- Whether "settle and start fresh" is genuinely always possible — a tally with an unsettled balance
  and a party who cannot sign may not be closable by the surviving side alone. Check this against
  `CloseState` and the close path before assuming the conservative route works.
- Whether the recovering party's identity *should* be preserved across total loss, or whether a new
  identity is the more honest model for a party who can no longer prove continuity.
- What an always-on node in the party's own cadre changes, since such a party is far less likely to
  reach total loss at all.
