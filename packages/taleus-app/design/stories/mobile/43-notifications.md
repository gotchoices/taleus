# User Story: Notifications

## Story Overview

I want to hear about the things that actually need me, without the app treating every event as
urgent, announcing my finances to a room, or promising alerts it cannot deliver.

Context: Sam carries one phone and no always-on node. Jan has a busy shop, forty tallies, and a
node that runs around the clock.

## Roles

Any party. What the app tells them about is only ever things that need *them*
([23](23-what-needs-my-attention.md)).

## What Sereus can do

A phone the system has put to sleep has no network connection. The only thing that can reach it is
Apple's or Google's push service, and Sereus does not yet offer that to apps like this one — its
push wake needs the app's own push credentials on an always-on node. So the app cannot learn, while
asleep, that something has arrived. What it can do is remind the party to look, tell them about
what it learns while it is running, and keep the list of what needs them
([23](23-what-needs-my-attention.md)) correct on every cadron. When Sereus can wake a phone, notices
follow the Sereus way, and this story grows with it.

## Sequence

1. In the notification settings, Sam finds **remind me to check in**, at an interval he picks. It
   is off until he turns it on.
2. He is told what it is before he turns it on: a reminder, not an alert. It does not know whether
   anything has arrived. Turning it on asks the phone for permission to show notifications — then,
   not at first run.
3. He leaves the app. If he has not been back by the end of the interval, one reminder appears. It
   does not claim anything is waiting.
4. He taps it. The app opens, catches up, and lands him on what needs him. If nothing does, it says
   so.
5. While the app is running — open, or still working briefly after he leaves — and it learns of
   something that needs him, such as Mara requesting $95, it can tell him so in one notice. Opening
   the notice lands on the request itself.
6. Jan answers an offer on his tablet. In the app, on any cadron of his, that item stops asking. A
   notice his phone already showed may linger, as any phone's notices do; opening it says the
   matter is settled.

### Alternative Path A: what is happening on its own
1.1. Value moves through Sam's tallies under trading settings he signed ([31](31-trading-variables.md)).
1.2. He is not notified. He already authorized it, and there is nothing for him to do. It is there
     if he looks. → [24](24-tally-history.md)

### Alternative Path B: on a lock screen, in company
1.1. Sam's phone lights up on a table between other people.
1.2. What shows is enough to know something wants him, without amounts, partner names, or balances.

### Alternative Path C: the app is not allowed to notify
1.1. Sam declines notification permission, or turns it off later.
1.2. Nothing breaks, and he is not asked again unprompted. He is told once what it costs: things
     wait for him to look.
1.3. Anything that was waiting is still waiting when he opens the app.

### Alternative Path D: he wants more than a reminder
1.1. Sam asks why the app cannot simply tell him when something arrives.
1.2. He is told the truth: a sleeping phone can only be woken through Apple's or Google's push
     service, which Sereus does not yet offer the app. A node of his that stays on keeps his tallies
     working while the phone sleeps ([14](14-my-cadre.md)), but it does not wake the phone either.

### Alternative Path E: stale by the time he looks
1.1. A request expires before Sam gets to it.
1.2. Opening the notice tells him what happened rather than showing him something to act on that no
     longer exists.

## Acceptance Criteria

- [ ] A check-in reminder is offered, off by default, at an interval the party chooses
- [ ] The reminder is described as not knowing whether anything has arrived, and never claims it has
- [ ] Permission is asked when a notification option is turned on, never at first run
- [ ] At most one reminder waits at a time; opening the app clears it
- [ ] While running, the app gives one notice for something that needs the party, and opening it
      lands on the thing itself
- [ ] Dealing with something on one cadron settles it in the app on every cadron
- [ ] A notice about something no longer actionable explains itself instead of leading nowhere
- [ ] Automated settling never produces a notification
- [ ] Notices reveal nothing financial on a lock screen
- [ ] Declining notifications breaks nothing, and the cost is stated once
- [ ] The app never promises an alert for something that arrives while the phone sleeps

## Variants
- happy: a reminder tapped, landing on a request that needs the party
- empty: a reminder tapped, nothing needs the party
- error: notifications refused; a notice that has gone stale

## Open

Sereus's push wake (`sereus/docs/strands/hibernation.md` § Push wake) and its push network design
(`sereus/docs/design/push-network.md`, not built) decide what this story can become. Chat's story
43 (*Reminded to check in*) takes the same position.
