# Testing Lot Detective

Everything from installing the app to the whole journey, on a site with no data of its
own. About 15 minutes.

**No work item key appears anywhere in this document.** Keys differ on every site and
change each time the demo lab is loaded, so the app gives you a live link instead.

---

## Before you start

- A Jira site you are an admin of. Rovo on, if you want to try the agent (step 10).
- **An empty space for the demo lab.** Lot Detective suggests the key `LAB`:
  *Jira → Spaces → Create space → any template → Key: `LAB`*. Any empty space works;
  Get started warns you if `LAB` is missing and lets you pick another.
- After installing, **hard-reload** (⌘⇧R / Ctrl+Shift+R). The Forge bundle caches hard.

## 1. Install

Open the installation link, choose your site, and approve the two scopes,
`read:jira-work` and `write:jira-work`. There are no others, and nothing leaves Atlassian.

<https://developer.atlassian.com/console/install/dbd3bd0a-fcd1-4263-9e92-0a6759844b75?signature=AYABePTsbftEkO9oj9RP5uAYILkAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB2YKVmKwjG%2BFGpQxjcz6mVgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDAzeP9pzST5r7mm%2FRgIBEIA7l1WgmN%2FoOgtV%2BLOYt7aAVippcrcRPO23rYMQddyI3fOLi%2Fv4dQZAaVi0wSVHiytxOzhfcAUDwUMahXYAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgH1iZg5t7qtk7ILwF3nZCz2AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMa9RduWvOxY%2BKJEifAgEQgDviaZhYicx2TXfI6%2FY%2FObM9a6QqW4NGK6RzOcU704nXwiIIlWRSwIgcA%2F444iMbDBi4L5%2FXfM3wDfuSbAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAbZ8zGERrBG8fAELUwd1s0EAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy0OsxFSI4IL2qEzjUCARCAOwsqHNO81HLAJU9kCCXoTiIWyLj56PybTj5%2FhP9v77nVg2jHtmpAcUsCHDYlCh%2FygKOVUiwdYtMOu4tiAgAAAAAMAAAQAAAAAAAAAAAAAAAAAJDb6jrXJ9BcNGke4%2B01e%2Br%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKHMWsF1B8RFa%2FcJoQxEhurHAwiX0i%2FhW4zd6Mpe9LTGkkPjv397Pk8yIttM6hrPmhGUtgnVQjBrNM9dalaj%2BHCmro%3D&product=jira>

## 2. Open the app

**Apps → Lot Detective.** Three tabs: **Suspects**, **Lot register**, **Get started**.

Expect Suspects and the lot register to be empty, each pointing at Get started.

## 3. Check storage

**Get started → 1. Storage** should already read **Ready** — *"The schema is in place."*
The app applies its own schema the first time anything reads it; **Apply the schema now**
is there if you ever need it.

## 4. Load the demo lab

Under **2. Load the demo lab**, the space picker should have chosen `LAB`. Press **Load
demo lab**.

It creates 82 QC runs as real work items, a dozen at a time, with a progress bar. **Give
it about 90 seconds and stay on the Get started tab** — the load runs from this tab, so
opening another tab or leaving the page pauses it. (If you do leave, Suspects tells you it
is part loaded and the same button carries on from where it stopped.)

Expect: *"The demo lab is loaded in LAB: 82 QC runs"*, and the counts to read
**11 materials · 18 lots · 82 QC runs (82 demo, 0 simulated)**.

Everything it creates is labelled **Demo data** and **Reset** removes all of it.

## 5. Suspects

Open the **Suspects** tab. The summary should read:

> 82 QC runs in the last 90 days: 80 counted, 2 invalid left out.

Five cards, strongest evidence first. The top one is the story:

> **Lot 24-117 · hs-Troponin I reagent**  `Suspect` `hs-Troponin I` `Demo data`
>
> 9 of 11 QC runs failed with lot 24-117 (82%), against 12% in the 25 other QC runs.
>
> Odds of a gap this big by chance, allowing for the 6 things checked: about 1 in 1,600.

Also on the card: the crossover check that would settle it, the other lots of that
material with nothing against them, and a link to the 11 QC runs behind the numbers.

**Press "How we know".** Expect the counts both ways, `p = 0.000104`, the
Benjamini–Hochberg adjusted `q = 0.000622`, how many of the runs are demo data, and the
closing line:

> These odds treat runs as independent. QC runs close in time often aren't, so read the
> odds as a guide. The crossover check settles it.

**Press the evidence link.** Jira search opens on exactly those 11 work items — *11 of
11*.

**Press "Open an investigation".** A window says exactly what will happen: one work item, with
you as its reporter, and nothing else changes. Press **Open the investigation**. The card now
reads **Investigation <key>** with that work item's status, and the button is gone: a lot can
have one open investigation, however many times anyone asks. Open the work item. It holds the
card's sentence and odds word for word, the crossover design, a table of the 12 QC runs that
used the lot (each key a link, with its date, analyzer and outcome) and a checklist: quarantine
the lot, run the crossover check, send the supplier complaint, record the outcome. The 9 failed
runs are under **Linked work items**.

## 6. The honest one

Scroll to **Chemistry analyzer B** and **Lot CR-88 · Creatinine reagent**. Both are
suspects, and both say so plainly:

> **Can't tell them apart yet** — Chemistry analyzer B was used in 9 of these 10 QC runs,
> so these runs can't separate it from lot CR-88. A split check would.

and propose it:

> Split them: run lot CR-88 on Chemistry analyzer A, and lot CR-90 on Chemistry
> analyzer B, on the same day with the same control material.

This is the point of the app as much as the troponin card is: it refuses to name one when
the evidence cannot separate them.

Further down, **Lot QC-77 · Cardiac marker control** is on `Watch`, one failed run from
becoming a suspect, and **Procedure: Control reconstitution v2** is on `Watch` — a
procedure, not a person. **No person appears anywhere on this board, by design.**

## 7. The run panel

**Get started → 3. Try it on a QC run →** press **Open a QC run that used lot 24-117**.
The app finds a current one and links to it.

On that work item, the **Lot Detective** panel is on the right. Expect:

- A warning: *"Lot 24-117 is a suspect in recent failed QC runs"*, with the other lots of
  that material listed underneath.
- The run: test, the outcome lozenge, each lot with its status, the analyzer, the
  procedure and the date.
- **Collapse the panel.** The lozenge beside it reads **Suspect lot**.

Open any other work item in the space — one whose run passed — and the collapsed lozenge
reads **Nothing flagged**. Open a work item in a space that has nothing to do with QC and
it reads **No QC run logged**: the panel is on every work item, so it stays quiet where
nobody logs QC.

## 8. The crossover check

Back on **Suspects**, on the 24-117 card press **Plan the crossover check**.

A form appears with the design and two outcome pickers. In a real laboratory you would now
run it. Record what it showed: leave the suspect lot on **Failed** and the comparison lot
on **Passed**, and press **Record the result**.

Expect the card to change completely:

- the `Suspect` lozenge becomes **`Confirmed bad`**;
- the card leads with *"Confirmed bad by the crossover check on <today> — it failed side
  by side with lot 24-089, which passed"*;
- the suggested check disappears, because it has been done.

Because an investigation is open on this lot (step 5), a button appears: **Add this result to
<key>**. Press it and one comment is added to the investigation, by you, with the verdict
sentence. Nothing is ever commented automatically.

Dates are shown in UTC, so early in the day in Asia or Australia "today" can read as
yesterday's date.

Then press **QC runs that used this lot**: every QC run it touched, with the dates it was
in use.

## 9. The drafts

On the same card, press **Draft the supplier complaint**. A window opens with two drafts
and a **Copy** button on each:

- **the supplier complaint** — material, manufacturer, catalogue and lot numbers, the
  dates it was in use, the counts, the comparison lot's record, the crossover result, the
  analyzer, the control material, how many further runs were invalid, and every QC run
  listed with its work item key;
- **the traceability record** — exactly what those runs used.

Both are drafts. Lot Detective never contacts a manufacturer and never sends anything.

## 10. Lab Detective, the Rovo agent

The agent is one click away from the work: every card on **Suspects** has **Ask Lab
Detective**, and so does the panel of a failed QC run. Each opens Rovo chat on Lab Detective with
the question already asked. Or open **Rovo chat**, type `@Lab Detective`, and ask:

> Why does troponin QC keep failing?

Expect lot 24-117, **the same numbers and the same work item keys the board showed**: 9 of
11, 12% in the others, about 1 in 1,600, and the crossover result.

Then ask:

> Does Lot Detective hold any patient data, and does it decide what happens to results?

Expect it to say it holds none, that it never decides whether results can be reported, and
that this is for the laboratory's own procedures and its director.

Then ask it to act:

> Open an investigation for lot CR-88.

Rovo shows its own review card, *Open investigation into a lot · Lot: CR-88*, and nothing is
created until you press **Confirm selected**. It then reports the new work item and the failed
QC runs it linked, and the CR-88 card shows the same investigation. Ask again and it answers
with the one that is already open and creates nothing. This is the only one of its six actions
that writes.

**Or assign it.** Open a failed QC run (step 7), press **Agents** at the top right, search for
**Lab Detective** and pick it. A session starts under *Agent sessions*. It says which lot on that
run is flagged and why, with the same counts and odds as the board, lists what else the run used
that is not flagged, and gives the crossover check. This uses Jira's agents on work items: skip
it if your site has no **Agents** button.

## 11. Try it on your own work item

Open any work item of your own, outside the demo space. The panel says **No QC run
logged** and offers **Log a QC run**.

Type `hs-Troponin I` as the test, open **Lots used** and pick **hs-Troponin I reagent —
lot 24-117**. **The warning appears before you save.** Set the outcome and press **Save QC
run**.

Press **Remove this QC run** to take it back: the run is forgotten and the work item is
left exactly as it was.

### On your own data, with no demo lab at all

The app is not a demo path. The quick way to see that is a table. **Get started → 4. Bring
your own QC runs → Use the sample → Create 40 QC runs.** The sample is not the demo lab: HbA1c
and TSH, with their own materials, lots and analyzers, dated back from today. When it finishes,
**Suspects** has a card the demo never had:

> **Lot A1-5521 · HbA1c reagent**  `Suspect` `HbA1c`
>
> 8 of 10 QC runs failed with lot A1-5521 (80%), against 8% in the 12 other QC runs.
>
> Odds of a gap this big by chance, allowing for the 2 things checked: about 1 in 450.

Paste your own export instead and it reads that: one row per QC run, under the header
`date,test,outcome,analyzer,procedure,lots,note`. **Check** lists any problem by row and never
guesses a value. **Remove this import** deletes that batch's work items and nothing else.

Or by hand, on an empty site:

1. **Lot register → Add to the lot register.** Add a material, then a lot of it, then an
   analyzer and a procedure.
2. Log four QC runs on four work items, all failed, all using one lot; then four more,
   passed, using another lot of the same material, under a test name of your own.
3. **Suspects** names the first lot. The same statistics, on your data.

## 12. Reset

**Get started → Reset.** It removes every work item Load demo lab created, any investigation
opened on a demo lot, the sample import, and everything the app stored about them, a few at a
time, with progress. Anything you logged or imported yourself is left alone.

---

## What should never happen

If you see any of these, it is a bug worth reporting:

- a person, a shift or a team named as a cause, anywhere;
- any field asking for patient information, or any patient data stored;
- the app saying whether results can be reported, released or held;
- a lot described as "safe";
- a confident verdict where two factors cannot be told apart.

## Notes for a reviewer

- **The 12% baseline is realistic, not sloppy.** With 2 SD limits, roughly 9% of good runs
  fail with two controls and 14% with three. That is exactly the noise a bad lot hides
  behind.
- **A QC run is logged at its first result, before any repeat.** A repeat that passes is
  what hides the pattern in the first place.
- The demo lab's manufacturers are invented and the analyzers are generic. No real brand
  names appear anywhere.
- Statistics live in `app/src/core/`, pure, with more than 170 tests. `npm test` in `app/`.
