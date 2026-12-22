# Lot Detective

**Your QC didn't fail. The lot did.**

When a quality-control run fails in a hospital laboratory, the usual response is to repeat the control. When the repeat passes, the run is signed out. Lot Detective looks at what the failed runs had in common: one lot of reagent, calibrator or control material, one analyzer, or one procedure version.

It is a Forge app for Jira. It joins the QC log to a lot register, names the lot the failures share, says how sure it is, warns the next person about to use that lot, and drafts the evidence for the manufacturer.

- **Try it:** [TESTING.md](TESTING.md) has the installation link and a 15-minute walkthrough on a site with no data of its own.
- **Privacy:** [PRIVACY.md](PRIVACY.md). No patient data, no outbound calls, Atlassian-hosted storage.
- **Status:** built for Codegeist 2026. It has not yet been used in a working laboratory.

## The problem

- In Westgard QC's 2025 global survey, a third of laboratories reported an out-of-control internal quality control (IQC) event at least daily (45% in the US), and 88.8% of US laboratories said they respond by repeating the control. [1]
- Lot-to-lot variation is well documented, and routine checks miss some of it. At two US academic laboratories, lot checks passed every new IGF-1 reagent lot for nearly five years while the averages of 105,668 patient results moved from lot to lot. [2] [3]
- Accreditation already requires the records. ISO 15189:2022 clause 6.6 covers acceptance testing of new lots, reporting adverse incidents to the manufacturer, and reagent records. [5]

A laboratory keeps every QC result and every lot it puts into use, in two separate lists. Nobody can ask what the failures have in common until the lists are joined.

## What it does

**Finds what the failures share.** For each test, every lot, analyzer and procedure version is compared with the runs that didn't use it: a one-sided Fisher's exact test, with a Benjamini–Hochberg correction across everything checked for that test. People are never a factor.

**Says how sure it is, in a sentence.** From the demo laboratory:

> 9 of 11 QC runs failed with lot 24-117 (82%), against 12% in the 25 other QC runs. Odds of a gap this big by chance, allowing for the 6 things checked: about 1 in 1,600.

The p-value, the adjusted q-value and the counts sit behind a **How we know** toggle. It ends by saying that the odds assume independent runs, and QC runs close in time often aren't. Every number links to the work items behind it.

**Says when it can't tell.** When a lot and an analyzer were almost always used together, the card reads "Can't tell them apart yet" and proposes the split check that would separate them.

**Keeps a suspect apart from a verdict.** A statistical pattern makes a lot a suspect. Only a **crossover check** confirms or clears it: the suspect lot and a comparison lot, side by side, on the same analyzer, on the same day. A person runs it and records the result. Laboratories also call this parallel testing or a lot-to-lot comparison. QC material doesn't always behave like patient samples across a lot change [4], which is one reason a pattern alone isn't enough. CLSI EP26 describes how a full lot verification with patient samples is designed. [5]

**Warns before the next run.** Picking a flagged lot in the run panel shows a warning before anything is saved, and lists the other lots of that material with nothing against them.

**Turns a finding into tracked work.** **Open an investigation** on a suspect lot creates one Jira work item: the evidence as the card states it, a table of the QC runs that used the lot, the crossover check and a checklist, linked to the failed runs. A person presses the button, or confirms it when the agent asks. A lot can have one open investigation.

**Takes a table.** Paste a QC export, one row per QC run, and the app checks it row by row, creates the runs as work items and analyses them like any others. A built-in sample that is not the demo laboratory shows it on data the engine has not seen.

**Drafts, and never sends.** The supplier complaint and the traceability record are plain text with a Copy button. A person decides what to do with them.

## What it is not

- **Not a QC rule engine.** It has no Westgard rules and no Levey–Jennings charts. The analyzer, middleware or QC software decides pass or fail. Lot Detective takes that outcome as its input.
- **No patient data.** Every run is a QC run on control material. No field asks for patient information.
- **Not a medical device.** It never says whether patient results can be reported, never calls a lot "safe", and never blocks a work item.

## How a QC run is recorded

A QC run is logged at its **first** result, before any repeat. That is the result the analysis needs, because a repeat that passes hides the pattern. The note records what was done about it, which is also what an auditor reviewing a nonconformance will ask.

Each run is stored as a `labrun` entity property on its work item, so nothing has to be created on your site: no custom field and no screen change. The lot register lives in the app's own Forge SQL storage.

## Where it appears

| Surface | What it is for |
|---|---|
| **Run panel** on any work item | Log a QC run: test, analyzer, lots from the register, procedure, outcome. Warns about the lots chosen. Collapsed, it shows a lozenge. |
| **Suspects** | Ranked by evidence. Each card has its working ("How we know"), the work items behind every number, and the actions: ask the agent, plan the crossover check, record it, open an investigation, quarantine, draft the complaint. |
| **Lot register** | Materials and lots with status, dates and run counts. Add your own. |
| **Get started** | Storage check, Load demo lab, Simulate runs, Reset, and Bring your own QC runs (paste a table). |
| **Lab Detective** (Rovo agent) | Explains a suspect, plans the check, drafts the documents and, when asked and confirmed, opens an investigation, from the same numbers the board shows. It is one click from every card and every failed run, and it can be picked from the **Agents** button on a work item. |

## How it is built

- **Modules:** `jira:issueContext` (with `dynamicProperties`), `jira:globalPage`, `jira:entityProperty`, `sql`, `scheduledTrigger`, and a `rovo:agent` with six actions.
- **Scopes:** `read:jira-work` and `write:jira-work`. Nothing else.
- **Statistics in code.** Everything in `app/src/core/` is plain TypeScript with no Forge imports, covered by more than 170 Jest tests. Fisher's exact test is checked against published values, and one test asserts every number in the demo laboratory.
- **The LLM layer is a Rovo agent.** Five of its six actions return the engine's results and write nothing. It is told never to calculate a number or to state one that no action returned. The sixth opens an investigation, and Rovo shows the person a review card to confirm before it runs.
- **Designed for Runs on Atlassian:** no egress, Atlassian-hosted storage. `forge eligibility` reports the production version as eligible.

```
app/src/core/      the engine: statistics, lifecycle, warnings, explanations, drafts
app/src/db/        Forge SQL schema, and every read and write
app/src/jira/      every call to Jira
app/src/service/   loading state, presenting it, seeding, and the actions people take
app/src/resolvers/ the run panel and the global page
app/src/frontend/  two UI Kit surfaces
app/src/rovo/      the agent's six actions
```

To run the tests: `cd app && npm install && npm test`.

## Sources

1. Sten Westgard, "Quality Control in Crisis: Why the Rise in Out-of-Control Events Warrants Systemic Action", *Clinical Lab Products*, 11 Sep 2026, reporting Westgard QC's 2025 global QC survey.
2. Algeciras-Schimnich et al., "Failure of current laboratory protocols to detect lot-to-lot reagent differences", *Clinical Chemistry* 2013;59(8):1187–94.
3. Thompson and Chesher, "Lot-to-Lot Variation", *The Clinical Biochemist Reviews* 2018;39(2):51–60.
4. Miller et al., "Commutability limitations influence quality control results with different reagent lots", *Clinical Chemistry* 2011;57(1):76–83.
5. ISO 15189:2022, clause 6.6. CLSI EP26, 2nd edition (2022).

---

Lot Detective is a quality-investigation aid. It holds no patient data, is not a medical device, and doesn't replace a laboratory's QC procedures or professional judgement.

© 2026 Siddhartha Sengupta. All rights reserved.
