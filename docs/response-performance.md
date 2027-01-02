# Recent response performance

**Recent first-text delay** and **Recent output speed** on the Overview page summarize
existing local Antigravity records. They never send benchmark prompts, refresh
credentials, switch accounts or contact an inference endpoint. They update with
the existing usage scan (on opening, every 60 seconds, and manual refresh).

Both use the median of up to 10 eligible text generations from the last
seven days across all models and local desktop / CLI stores. Each eligible
generation contributes equally, so five Gemini and five Claude responses produce
one ten-response summary. Both use the same samples. The tooltip gives the sample, model and source counts.
This is a summary of recent user experience, not a comparison of individual
model speeds. They are independent of the
usage date-range selector. One available sample can be shown; no eligible samples
produce an unknown value (`—`), never a zero-speed claim.

The other figures are described in [the Overview page](dashboard-overview.md).

Native `ChatModelMetadata` supplies `time_to_first_token` (field 11),
`streaming_duration` (12), and usage `response_output_tokens` (10).
`thinking_output_tokens` (9) is excluded from body speed. The estimate is response
tokens divided by streaming duration; it is a chunk-boundary average, not exact
per-token timing. Latency runs from the model request to first response text; it
does not include application startup or screen rendering, and is not the total
duration of a conversation or agent task.

Eligibility requires a completed type-15 step with a text planner response,
`STOP_PATTERN`, no tool calls, valid positive protobuf durations, at least 100
response tokens and at least one second of streaming. This avoids misleading
speeds from buffered tool calls and very short replies. Unknown schemas, canceled
or partial steps, missing timestamps, future records and records older than seven
days are excluded. Step payload reads are capped at 1 MiB; generation metadata
retains the existing 64 MiB limit. Text is checked locally, never returned in the
usage IPC or logged. Archived token totals without timing cannot supply these
values; timing can still be read from matching live rows without double-counting
their archived token usage.

Verification uses synthetic SQLite fixtures for parsing, exclusions, median / age
selection, mixed model / source coverage and archive deduplication, plus mocked
dashboard UI checks for both locales, unknown data and unclipped descriptions in
narrower windows:

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib native_token_stats::
npm run build
npx playwright test tests/ui/dashboard-performance.spec.ts tests/ui/dashboard-cost.spec.ts
```
