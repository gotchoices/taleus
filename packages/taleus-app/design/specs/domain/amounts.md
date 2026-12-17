# Amounts, and how they are written

Every Taleus app writes amounts the same way. This is not a visual style — it is how a Taleus amount
is *read correctly*, and a target that renders it differently misrepresents the data.

## No decimal point

A Taleus amount is a whole number of a unit's smallest part, plus the unit
([interfaces.md](interfaces.md) § Units). It is written without a decimal point, for two reasons:
`.` and `,` mean opposite things in different locales, so any separator is misread by someone; and a
decimal suggests a quantity that could be divided further and rounded, which a Taleus amount cannot.
MyCHIPs adopted the notation below for the same reasons.

## The notation

An amount is **a whole number and a common fraction**: the fraction stacked beside it, smaller,
numerator over a short drawn bar. **Nothing separates whole from fraction.** The denominator appears
only when it is not a power of ten — where it is, the digit count already states it.

```
         50
  $  180 ──            a hundred eighty dollars and fifty cents

         250
  ⑧  1  ───            one CHIP and two hundred fifty millichips

          07
  DH  6  ──            six hours and seven minutes
          60

  WDG  6               six whole units; this unit has no fraction
```

- **The bar is drawn**, never a text underline.
- **The fraction is always shown** when the unit has one, including zero (`$180` over `00`), so
  columns align and no digits seem dropped. A unit with no fraction gets none.
- **Grouping stays, and stays local**: `1.234.567` in German, `1,234,567` in English — safe because
  no separator appears anywhere else in the figure.
- **The sign sits outside**, before the figure, with any estimate mark: `≈ −$42` over `50`. The sign
  is kept aside, never derived from the quotient, so an amount between −1 and 0 never shows "−0".

## The divisor decides it

A unit declares one **divisor**: how many smallest parts make a whole (100 for dollars, 1000 for
CHIP, 60 for an hour of minutes, 1 for a unit counted whole). The whole part, the fraction's width
and whether the denominator shows all follow from it. A compound subdivision (hours, minutes,
seconds) still renders correctly as one fraction.

- **No floating point.** Quotient and remainder on whole units.
- **No rounding.** A figure that does not fit is a layout problem.
- **No bare number.** Every figure carries its unit.

## Typing an amount

An amount is typed the way it is written: **a whole number and a fraction**, in two fields that sit
as the figure does, the fraction small and stacked over its bar, with its denominator under it when
the divisor is not a power of ten. Neither field takes a separator, so `.` and `,` cannot be misread,
and the amount is `whole × divisor + fraction`: integers only, nothing rounded.

- **The fraction field holds the numerator.** It takes at most the digits of `divisor − 1`, and a
  value of `divisor` or more is refused where it is typed, never carried into the whole.
- **A unit with no fraction** (divisor 1) gets the whole field only.
- **An amount handed from one screen to another** (a balance to pay off, a request to answer) is
  passed as whole units, never as a quotient.

## Writing the unit

Every unit has a **code** (`USD`), always safe to show, and may have a **mark** (`$`). Which one a
reader sees is their display preference (story 42); the default is the mark where one exists.

| Unit | Code and mark come from |
|------|-------------------------|
| a standard currency (`iso4217:*`) | the standard |
| CHIP | the app (the chit mark) |
| anything else | what the parties agreed, on the tally |

- **A code is a display name, never identity.** Identity is the unit's identifier (`iso4217:USD`, or
  the content id of a community unit's definition). A Taleus-wide unit takes an ISO 4217 X-code
  assigned once by Taleus. **Open:** which X-code CHIP takes (`XCH` is Chia's).
- **The unit leads every figure**, before the sign, in every locale and for every kind of unit. A
  party's list mixes dollars, CHIP and somebody's hours, so what a figure counts comes first, in one
  place. A French reader does not get `€` after the number; that is a familiarity cost, accepted.
- **A tally's mark cannot impersonate a standard one.** A recognised unit's code and mark come from
  the standard, never the tally; a tally-supplied mark may not contain a Unicode currency symbol
  (category `Sc`), is a few grapheme clusters at most, and the unit's label is always reachable from
  the amount. A party choosing a mark sees it at the size it will appear.
- **The chit mark** is CHIP's: two lobes crossed by two vertical rules, as MyCHIPs draws it. It is a
  drawn glyph, sized from and coloured like the text beside it. It must not resemble a digit — a
  mark next to a number is read as part of it.

## Spoken and plain forms

- **Spoken:** assistive technology hears the ordinary sentence — "one hundred eighty dollars and
  fifty cents", "two hours seven minutes".
- **Plain:** anything leaving the app (export, clipboard, a file for an accountant) uses the
  machine form — integer units with the unit identifier and scale, or a decimal string in a stated
  format. The display notation is for screens only.

## One implementation per target

Each target has one module that decomposes an amount and one widget that draws it; no screen
composes a figure itself. Sizes and colours come from the target's `global/ui.md`.
