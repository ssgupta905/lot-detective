# Privacy and data handling

**Lot Detective holds no patient data.**

Every run it knows about is a quality-control run on control material. No field asks for
patient information, the note field says so, and nothing in the demo data or the tests
contains any.

## What it stores, and where

Everything stays on Atlassian infrastructure. The app makes no outbound network calls:
there is no `external.fetch` permission in its manifest, and `forge eligibility` reports
the deployed production version as eligible for Runs on Atlassian.

| What | Where | Why |
|---|---|---|
| A QC run's test, date, lots, analyzer, procedure, outcome and note | A `labrun` entity property on that work item, in your Jira site | So the run travels with the work item and no custom field has to be created |
| The same run, mirrored | Forge SQL, provisioned per installation | So the statistics can compare every run at once |
| The lot register: materials, lots, analyzers, procedures | Forge SQL | The register the analysis names its suspects from |
| Crossover checks a person recorded | Forge SQL | The evidence behind a confirmed or cleared lot |
| Which work items Load demo lab created | Forge SQL | So Reset removes exactly those and nothing else |
| Investigations a person opened: the lot, and the key of the work item | Forge SQL | So a lot has one open investigation, and Reset can remove those opened on demo lots |
| Imports: which work items each pasted table created | Forge SQL | So Remove this import deletes exactly those and nothing else |

Forge SQL gives each installation its own database. No data is shared between sites.

## What it never stores

- Patient identifiers, patient results, specimen or accession numbers.
- Who performed a QC run. **People are not a factor in the analysis**, do not appear on
  the suspect board, and are never named as a cause. The app records no operator field of
  its own; Jira's own reporter and assignee are untouched and unread.

## Permissions

Two, and no others:

- `read:jira-work` — read work items, their `labrun` properties, and the list of spaces.
- `write:jira-work` — save a QC run's property; create and delete the demo work items when
  a person presses Load demo lab or Reset; create the QC runs of a table a person imports,
  and delete them when that person removes the import; and create an investigation work
  item, its links and the one comment a person asks for.

Most calls are made **as the person using the app**, so Jira's own permissions decide what
they can see and change. The exceptions are deliberate and narrow: the demo seeder creates
and deletes its own work items as the app, and the collapsed panel's lozenge is rendered
as the app because Jira draws it without a user request behind it.

## Artificial intelligence

The Rovo agent, Lab Detective, is given the results of the app's own deterministic
statistics and asked to explain them. It is instructed never to calculate a number itself
and never to state one no action returned. Five of its six actions only read. The sixth
opens an investigation work item, and Rovo shows the person a review card to confirm before
it runs. It has no action that comments, sends or contacts anyone.

Conversations with it are handled by Atlassian Rovo under Atlassian's own terms. Lot
Detective passes it QC data only.

The five read actions are also declared as MCP tools. They are off by default. If a site
admin turns them on in Atlassian Administration, an MCP client that admin connects can read
the same QC results. Nothing is written through them.

## Removing your data

- **Reset**, on Get started, deletes every work item the demo lab created, any
  investigation opened on a demo lot, the sample import, and everything stored about them.
- **Remove this import**, on Get started, deletes the work items one pasted table created
  and nothing else.
- **Remove this QC run**, on the run panel, forgets one run and leaves the work item
  itself untouched.
- Uninstalling the app removes its Forge SQL database. The `labrun` properties written to
  your work items are part of those work items; delete them with the work item, or use
  Remove this QC run first.

## Support

Questions and bug reports: https://github.com/ssgupta905/lot-detective/issues

---

Lot Detective is a quality-investigation aid. It holds no patient data, is not a medical
device, and doesn't replace a laboratory's QC procedures or professional judgement.
