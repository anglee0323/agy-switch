# Overview page

The Overview page scans local token records every minute while visible and immediately
when returning to the window. Its status distinguishes the scan time from the
latest usage-record time. Refreshing rereads Antigravity's local conversation
stores; it does not create new usage or fetch a server-side billing feed. The
latest record can remain unchanged even after a successful scan.
A background command can continue after a model response finishes without
producing further Antigravity token records.

Each scan also saves the token counts it found to `token_usage_ledger.db` in the
data directory, so deleting a conversation no longer removes its usage from the
page. The file holds counts, model names, times and conversation file names for
90 days, never conversation text. Conversations deleted before the first scan
cannot be recovered.

Some usage cannot be counted, and the page says how much when it happens:

- Conversations that Antigravity saved only as encrypted `.pb` files. Some `agy`
  versions use this format.
- Conversation databases that could not be read.
- Records that are too large, or that have no time anywhere in their conversation.

Usage is listed under the model name that Antigravity wrote in the record. This
can differ from the names used for quotas. Usage from another computer or from
the web is not in the local records, so quota can fall without a matching entry.

The page shows the same facts to everyone and has nothing to arrange:

1. **Quota.** One meter per window with the average remaining quota, then the
   current account and the account counts.
2. **Usage on this computer.** Nine figures for the chosen date range, one bar per
   hour (today, yesterday) or per day, and a table of every model with its tokens,
   requests, estimated cost and share of the cost. Point at a bar, or use the left
   and right arrow keys, to read its values.

Hovering a figure explains how it is calculated. Card selections saved by earlier
versions are no longer used and disappear from the configuration at the next save.

The quota section reads the credential-free `get_account_dashboard_snapshot`
and saved reserve policy on opening, every 60 seconds, on relevant account events
and when Refresh is selected. It never refreshes remote quotas, authenticates,
switches accounts or inspects the running client's credentials. The local clock
updates every 15 seconds to reevaluate freshness. The date range does not change
these observations.

**Account status** counts every indexed account. Available requires fresh,
unambiguous observations for both 5-hour and weekly windows of all families in
the menu's quota scope, with every value above the reserve threshold. Accounts
with any known window at or below reserve are low; disabled, restricted or
validation-blocked accounts are unavailable. Missing, unreadable, stale,
protected or incomplete observations, including a summary that omits a selected
family, remain unknown unless an explicit restriction or a known low window
already classifies the account. These are quota readiness counts, not live
login verification.

**Average remaining quota** reuses the menu's projection, selected family scope,
visibility preference, freshness interval and equal-weight account/family mean,
so both places show the same number and the same colors. Missing or stale
observations are excluded, while known zero quota is included. The tooltip gives
the family scope and how many accounts have a valid value. The percentages never
add up account allowances or estimate token capacity. Weekly refers to the
server-reported reset window, not a calendar-week token total. Argon and Carbon
get their own meter when an account reports them. No eligible observations
produce `—` and no meter, rather than a zero value. The time beside the label is
the earliest reset among the counted accounts.

**Average input per request** divides pooled input and cached input tokens by request
count in the selected usage date range, including system prompts and all models.
It rounds to the nearest token and includes cache because those tokens still form
part of request input. It does not average per-model averages. No requests or
invalid totals produce `—`; a valid zero-token request produces zero. This is an
average request size, not an individual context length, model context limit or
proof of the cause of response latency. It uses the existing local usage scan and
does not require an account snapshot or a new benchmark request.

**Estimated API cost** uses matched public Google API rates for Gemini and Claude.
Rates are parsed once per day from Google's Gemini pricing page and Anthropic's
Claude pricing page. A page that cannot be parsed is reported as a warning and the
built-in rate table is used, so a silent parser break cannot pass as fresh official
pricing; the affected models are never guessed.
Gemini reasoning labels such as `Gemini 3.8 Flash (High)`, Gemini 4 Carbon/Hydrogen/Neon
effort tiers such as `gemini-4-carbon-high`, `gemini-4-hydrogen-xhigh` and
`Gemini 4 Neon (XHigh)`, and
internal experiment names such as `gemini-3.8-flash-exp-b` estimate the same
version's basic model rate.
The rule recognizes new experiment labels without a model-version allow-list.
Exact catalog rates take priority, followed by the basic model rate or a single
unambiguous preview rate. Flash Lite and media variants remain separate; missing
versions or ambiguous prices stay unpriced. See [Google's thinking guide](https://ai.google.dev/gemini-api/docs/thinking)
for thinking levels and output-token accounting.
Claude thinking and effort names match the same model version's rates, including
`claude-opus-4-6-thinking` → `Claude Opus 4.6` and `claude-opus-5-5-high` →
`Claude Opus 5.5`; other variants stay separate.
The tooltip gives the price source and what the estimate covers. Models without a
price are counted beside the total and marked Unpriced in the table; they are
excluded, never treated as free. A bar's cost uses the average rate of the whole
date range, because the scan does not split hours by model. These API-equivalent amounts are not subscription charges.

Verification uses synthetic accounts and mocked desktop IPC only:

```sh
node scripts/test-dashboard-overview.mjs
node scripts/test-menubar-overview.mjs
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib config::tests
npx playwright test tests/ui/dashboard-overview.spec.ts tests/ui/dashboard-cost.spec.ts
```
