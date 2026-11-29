# Stories Status

Tracks how far each story has come. The set itself, its grouping, and where it came from live in
[index.md](index.md).

States: **stub** (topic only) → **drafted** (written, not yet human-reviewed) → **reviewed**
(human has read and accepted it) → **revised** (changed after review).

## Ready for review

Contract handling (Stroc documents, 2026-10-11), revised after the first read to judge agreements
by who publishes them rather than by reading them:

- **08 Publishers I trust** — new, drafted: the trusted publishers (sereus.org built in), trusting on
  accepting, recommendations shown as information, a claim that does not hold, look-alikes, a
  publisher withdrawing or replacing an agreement, removing a publisher, offline.
- **01** step 1: the private note says who the invitation is meant for. Step 6: the agreements
  offered are trusted publishers'. Path E 6.4: the agreement travels
  with the tally. Path F: an agreement brought in by its code — use it alone, or trust its publisher.
- **02** step 4: the publisher shown, trusted or not. Path E: an agreement that cannot be read in
  full cannot be accepted. Path F: a publisher Sam does not know.
- **07** step 5: the contract read from the tally itself, with its publisher and whether it is
  trusted and still recommended.

## Reviewed

Group 1 — tally negotiation, one continuous thread (Jan and Sam, carried over from
[theory.md](theory.md)). Read in order; 01→02→03→04 is one arc.

| # | Story | State |
|---|-------|-------|
| 01 | [Invite a partner](01-invite-a-partner.md) | revised — trusted publishers' agreements; importing one (pending review) |
| 02 | [Respond to an invitation](02-respond-to-an-invitation.md) | revised — unreadable agreement; unknown publisher (pending review) |
| 03 | [Negotiate terms](03-negotiate-terms.md) | reviewed |
| 04 | [First look at an open tally](04-first-look-at-an-open-tally.md) | reviewed |
| 05 | [Close a tally](05-close-a-tally.md) | reviewed |
| 06 | [Find a tally](06-find-a-tally.md) | reviewed |
| 07 | [Review the agreement](07-review-the-agreement.md) | revised — contract read from the tally (pending review) |
| 08 | [Publishers I trust](08-publishers-i-trust.md) | drafted (pending review) |
| 10 | [First run](10-first-run.md) | reviewed |
| 11 | [My profile and what I disclose](11-my-profile-and-disclosure.md) | revised — dropped withdrawal path; corrections now authorized |
| 12 | [Keys and backup](12-keys-and-backup.md) | revised — owner key, export, recovery key named; pending review |
| 13 | [My devices](13-my-devices.md) | revised — cadrons, on cadre-client; pending review |
| 15 | [What reaches my partner](15-what-reaches-my-partner.md) | new — every act's delivery, generic; rules in specs/domain/rules.md § Delivery |
| 50 | [Recover after losing a device](50-recover-after-losing-a-device.md) | revised — remove, recovery key; pending review |
| 20 | [Pay a partner](20-pay-a-partner.md) | revised — over-limit pledges warn, not block; path D: an unsent entry waits on the giver's phone (→ 15), the receiver trusts their own side |
| 21 | [Ask to be paid](21-ask-to-be-paid.md) | revised — direct requests stay in-band; newcomer gets a tally |
| 22 | [Respond to a request](22-respond-to-a-request.md) | reviewed |
| 23 | [What needs my attention](23-what-needs-my-attention.md) | reviewed |
| 24 | [Tally history](24-tally-history.md) | revised — running balance separated from net worth; delivery marks (→ 15); path F: dated ahead |
| 30 | [Pay someone I'm not connected to](30-pay-through-the-network.md) | revised — no directory; suggested partners; vendor-funded route |
| 31 | [Trading settings](31-trading-variables.md) | revised — cross-unit movement needs a rate first |
| 40 | [My position](40-my-position.md) | reviewed |
| 41 | [My exchange rates](41-my-exchange-rates.md) | revised — Goldback example, indexed rates, arbitrage risk |
| 42 | [Settings](42-settings.md) | revised — explanations setting; portfolio note; pending review |
| 14 | [My cadre](14-my-cadre.md) | revised — terms named; node claimed by code; pending review |
| 43 | [Notifications](43-notifications.md) | revised — trimmed to what Sereus can do; pending review |
| 51 | [Staying reachable](51-change-my-address.md) | reviewed |

Groups 1-2 (01-07) cover the tally lifecycle end to end; group 3 (10-13, 50) covers identity;
group 4 (20-22) covers value moving between two parties.

Open points carried by reviewed stories, each tracked as a ticket:
- A counterparty who is permanently gone — covered in story 05 path F; whether the platform lets a
  party write to such a tally at all is open (`feat-engine-tally-api`).
- ~~Whether a declined invitation is visible to the inviter~~ — **resolved**: offers can be refused
  outright and the refusal reaches the offerer (story 02). See `tmp/nate-feedback.md`.
- ~~Whether over-limit pledges warn rather than block~~ — **resolved**: they warn; no pledge is
  refused for its amount; closing gates only lifts, and a closed tally accepts nothing
  (docs/architecture.md § Ledger Operation, § Tally close).
- ~~Whether a party can record while the counterparty is unreachable~~ — **resolved**: yes; the act
  is saved on the party's device and delivered later (Sereus offline mode; stories 15, 20 path D).

## Not yet written

| # | Story | State |
|---|-------|-------|
| 25 | [My records in my books](25-my-records-in-my-books.md) | stub |

## Suggested order after group 4b
- **Group 7 — the tail**: 43 (notifications), 51 (change my address), 25 (books). 51 may not survive
  contact with Taleus at all — see its stub.
