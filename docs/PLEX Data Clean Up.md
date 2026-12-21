# PLEX Data Clean Up

Component `rh-plex` v1.0.0 and page `PLEX Data Clean Up.html` (source: `plex_cleanup.html`).

## What it does
1. You drop the `WorkQueueExport_*.csv` (or paste the cells from Excel) into the page.
2. It cleans the export and writes one row per claim in the **A&ALogProd column order (68 columns)**, applying the `PL_` rules that Tableau used to apply.
3. Optionally you paste the **prior active claim IDs** (claims currently IN the log) and the **supervisor closure list**. Claims that were active before but are missing from the new export are listed for review; each needs a supervisor status: Closed, Continued at Auth, Deferred or Returned.
4. **Copy for Excel** puts the table on the clipboard as tab-separated text (paste at the first cell of the staging table). **Download CSV / JSON** are also available. Nothing is sent anywhere and nothing is stored.

## Cleaning steps (always applied)
Trim and collapse whitespace; strip Excel's keep-as-text wrapper `="317"`; drop blank rows, the header-less trailing column and the `* 0 work items were removed due to policies` footer (a non-zero count raises a warning); match headers ignoring case and spacing; type numbers and dates (dates written `YYYY-MM-DD`); drop rows with no numeric Claim ID; keep the **last** of duplicate Claim IDs; rename `Veteran Name` to `VeteranName`; drop the 22 export columns that are not in the log; neutralise text cells that start with `=`, `+`, `-` or `@` (prefixed with `'`) so Excel cannot run them as formulas.

## Rules
| Column | Rule |
|---|---|
| PL_Backlog | (as-of date - Date of Claim) >= 125 days. As-of date = the export's own date, inferred as the most common (Date of Claim + Days Pending); can be overridden. |
| PL_BWN | EP Code = 335 OR Special Issues contains "Blue Water Navy" (case-insensitive). |
| PL_ALS | Special Issues or Veteran Flash contains "Amyotrophic". |
| PL_Homeless | Veteran Flash contains "Homeless" after removing the phrase "Formerly Homeless". A claim with both a "Formerly Homeless" and a separate "Homeless" flash counts as homeless. |
| PL_AttyFeeAuth | Awaiting Authorization AND an attorney-fee phrase in Special Issues or Veteran Flash AND EP not 110 or 010. Default phrases: `Attorney Fee Eligible`, `Private Attorney - Fees Payable` (editable). |
| PL_SelfAuth | New claims only: Self Auth Eligible Yes -> true; No or blank -> false. |
| PL_CurrentState / PL_Throughput | New claims only: Awaiting Award -> Award / pendingAward; Awaiting Authorization -> PromAwaitAuth / pendingAuthorization. |
| PL_Excluded / PL_ExcludedReason / PL_InOrOut | From the exclusion list (Claim ID, reason): true / reason / OUT. Otherwise false / blank / IN. |
| Days Pending Meas | as-of date - Date of Claim. |
| PL_Sensitive, PL_ReworkIndicated, PL_ReworkCount, PL_AssignmentStatus, PL_ReadyToAssign, PL_CurrentStatusTime, Month Day Year of PL_Date_Default | New claims only: 0, N, 0, pending, Y/N from Ready to Assign, run timestamp, run date. |
| PL-Date, PL-Date (copy) | Run date and time as `MM/DD/YYYY HHMM`. |
| PL_GAPAssigned, PL_AuthAssigned, PL_ReworkReason, PL_GAPerOfRecord, PL_AUTHOfRecord, PL_GappedByTeam, PL_AuthByTeam, PL_Extra1-3, PL_KeywordPriority, LeaseExpiresAt, LastActivityAt, PreviousAssignee, ReleaseReason, WarnedAt | Always blank; written by the flow. |

## Column ownership (what the flow may overwrite)
The page cannot know whether a claim is new, so the flow decides. `Download > Flow notes (JSON)` lists the columns in four groups:
- `refreshOnUpdate` (source + derived): safe to overwrite on every run.
- `insertOnly` (seed): use only when adding a new claim. After insert the flow / employees own these (state machine, self-reported self-auth, sensitive 0 -> 6 -> 7, rework count).
- `inputListOnly`: apply `PL_Excluded`, `PL_ExcludedReason`, `PL_InOrOut` on update only when `PL_Excluded` is true.
- `flowOwned`: never touched by this page.

Caveat: `PL_AttyFeeAuth` uses the state the page seeds (from Lifecycle Phase). If the flow has already advanced `PL_CurrentState`, recompute it in the flow from the stored state.

## Suggested Power Automate shape (design only, not built or tested here)
1. Paste the copied rows into an Excel Online table (for example `PLEX_Staging`) in a workbook the flow can read. Clear it before each paste.
2. Trigger (manual or scheduled) -> List rows present in a table (staging).
3. Apply to each row -> List rows (log table) filtered on Claim ID.
   - Found: Update a row with the `refreshOnUpdate` columns only (plus the `inputListOnly` rule).
   - Not found: Add a row with every column.
4. After the loop: read the log's IN claims and compare with the staging Claim IDs. The page's Reconciliation panel does the same comparison for the supervisors; the flow can write the final PL_InOrOut/PL_CurrentState for claims confirmed Closed, Continued at Auth, Deferred or Returned.

## Reconciliation
`prior active = still in queue + confirmed (Closed, Continued at Auth, Deferred, Returned) + needing review`. The page shows "Reconciled" only when nothing needs review and no claim marked Closed is still in the export. Supervisors can pick a status per missing claim in the page, or you paste a list (`Claim ID`, `Status`, `Note`). Status spellings such as `closed`, `CAA`, `continued at authorization`, `returned` are accepted; anything else is reported, never guessed.

## Assumptions to confirm
1. `PL_ReadyToAssign` is seeded from the export's Ready to Assign (Y/N), and `PL_AssignmentStatus` carries the pending -> reserved -> assigned state. Your description of the three-step state matched `PL_AssignmentStatus` in the log.
2. `PL-Date` is the extract date/time of the run.
3. `PL_CurrentState` for a new claim comes from Lifecycle Phase (the old log also held Closed, AwardReturn, AuthConcur, ... values; those are flow-owned).
4. Y/N is the default flag style because the log holds Y/N text; a TRUE/FALSE switch is in Options.
5. `Terminal Digit` is stored as a number (as in the log), so `05` becomes `5`.
6. The old Tableau log disagrees with the stated rules on some historic rows (Blue Water Navy 20 of 390, homeless 11 of 390). The page follows the stated rules.

## Limits
Whole export in memory. Measured on a Node 22 test machine: 20,000 rows parse and clean in about 0.8 s; 100,000 rows take about 9 s and 1 GB of memory (a browser tab may refuse). Real exports are a few hundred rows. `.xlsx` files are not read; copy the cells instead.

## Test checklist
- [ ] Chrome and Edge: open `PLEX Data Clean Up.html` by double-click (file://); drop the real CSV; counts match the chips in the notes below.
- [ ] Paste from Excel (select all cells including the header, copy, paste in box 1): same result as the CSV.
- [ ] Copy for Excel, paste into Excel Online: 68 columns, IDs and dates are not turned into text or scientific notation; a cell that began with `=` shows as text.
- [ ] Large file: paste or drop a 20,000-row export; the page stays responsive.
- [ ] Round trip: the output is the log shape, not the export shape, so it is not fed back into the page. Check instead that Download JSON and the rows pasted into Excel agree (same row count, same Claim IDs, same flags).
- [ ] Offline: disconnect from the network, reload the page, run the same data. Developer tools Network tab shows no requests.
- [ ] Reconciliation: paste prior IDs, closure list and an exclusion; pick a status for an open claim; the banner turns green only when everything is resolved.

## Check it yourself in Excel
Put the export in a sheet (Claim ID in A, DOC in B, EP in C, Special Issues in D, Flash in E) and `asof` in a cell:
- Backlog: `=IF(asof-B2>=125,"Y","N")`
- BWN: `=IF(OR(C2=335,ISNUMBER(SEARCH("Blue Water Navy",D2))),"Y","N")`
- ALS: `=IF(ISNUMBER(SEARCH("Amyotrophic",D2&" "&E2)),"Y","N")`
- Homeless: `=IF(ISNUMBER(SEARCH("homeless",SUBSTITUTE(LOWER(E2),"formerly homeless",""))),"Y","N")` (spacing inside the phrase must match exactly; the page also tolerates extra spaces)
- Count each with `=COUNTIF(range,"Y")` and compare to the chips.
