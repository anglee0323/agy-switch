//! Token counts already seen, so deleting a conversation does not erase its usage.
//! Holds counts, model names and conversation file names, never conversation text.

use super::GenerationEvent;
use rusqlite::{params, Connection};
use std::collections::HashSet;
use std::path::Path;

pub(super) const FILE_NAME: &str = "token_usage_ledger.db";
/// Longer than any range the app reads, short enough to keep the file small.
const RETENTION_SECONDS: i64 = 90 * 24 * 60 * 60;

pub(super) type GenerationKey = (String, i64);

/// Saves `events` and returns the saved ones since `since_seconds` that no store holds any more.
pub(super) fn sync(
    path: &Path,
    events: &[(GenerationKey, GenerationEvent)],
    since_seconds: i64,
    now_seconds: i64,
) -> rusqlite::Result<Vec<GenerationEvent>> {
    let mut connection = Connection::open(path)?;
    connection.busy_timeout(std::time::Duration::from_secs(2))?;
    connection.execute_batch(
        "CREATE TABLE IF NOT EXISTS generations (
            source_key TEXT NOT NULL,
            generation_idx INTEGER NOT NULL,
            model TEXT NOT NULL,
            input_tokens INTEGER NOT NULL,
            output_tokens INTEGER NOT NULL,
            cached_tokens INTEGER NOT NULL,
            total_tokens INTEGER NOT NULL,
            timestamp_seconds INTEGER NOT NULL,
            PRIMARY KEY (source_key, generation_idx)
         ) WITHOUT ROWID;",
    )?;

    let transaction = connection.transaction()?;
    {
        let mut upsert = transaction.prepare(
            "INSERT INTO generations VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT (source_key, generation_idx) DO UPDATE SET
                model = excluded.model,
                input_tokens = excluded.input_tokens,
                output_tokens = excluded.output_tokens,
                cached_tokens = excluded.cached_tokens,
                total_tokens = excluded.total_tokens,
                timestamp_seconds = excluded.timestamp_seconds
             WHERE model != excluded.model
                OR input_tokens != excluded.input_tokens
                OR output_tokens != excluded.output_tokens
                OR cached_tokens != excluded.cached_tokens
                OR timestamp_seconds != excluded.timestamp_seconds",
        )?;
        for ((source_key, generation_idx), event) in events {
            upsert.execute(params![
                source_key,
                generation_idx,
                event.model,
                stored(event.input_tokens),
                stored(event.output_tokens),
                stored(event.cached_tokens),
                stored(event.total_tokens),
                event.timestamp_seconds,
            ])?;
        }
    }
    transaction.execute(
        "DELETE FROM generations WHERE timestamp_seconds < ?1",
        [now_seconds - RETENTION_SECONDS],
    )?;
    transaction.commit()?;

    let present: HashSet<(&str, i64)> = events
        .iter()
        .map(|((source_key, generation_idx), _)| (source_key.as_str(), *generation_idx))
        .collect();
    let mut statement = connection.prepare(
        "SELECT source_key, generation_idx, model, input_tokens, output_tokens, cached_tokens,
                total_tokens, timestamp_seconds
         FROM generations WHERE timestamp_seconds >= ?1",
    )?;
    let mut rows = statement.query([since_seconds])?;
    let mut missing = Vec::new();
    while let Some(row) = rows.next()? {
        let source_key: String = row.get(0)?;
        if present.contains(&(source_key.as_str(), row.get(1)?)) {
            continue;
        }
        let tokens = |index| row.get::<_, i64>(index).map(|value| value.max(0) as u64);
        missing.push(GenerationEvent {
            model: row.get(2)?,
            input_tokens: tokens(3)?,
            output_tokens: tokens(4)?,
            cached_tokens: tokens(5)?,
            total_tokens: tokens(6)?,
            timestamp_seconds: row.get(7)?,
        });
    }
    Ok(missing)
}

fn stored(tokens: u64) -> i64 {
    i64::try_from(tokens).unwrap_or(i64::MAX)
}
