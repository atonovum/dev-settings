import { MAX_LINE_BYTES, isPlainObject, localDay } from "./util.mjs";

export const OPENCODE_PARSER_VERSION = 4;
const MAX_TIMESTAMP = 8_640_000_000_000_000;

function bounded(column, alias) {
  return `CASE WHEN typeof(${column}) = 'text' AND octet_length(${column}) <= ${MAX_LINE_BYTES} THEN ${column} END AS ${alias}`;
}

function projection(kind, { id, session, time, data, directory, excluded = "0" }) {
  return [
    `'${kind}' AS kind`,
    bounded(id, "id"),
    bounded(session, "session_id"),
    `CASE WHEN typeof(${time}) = 'integer' AND ${time} BETWEEN 1 AND ${MAX_TIMESTAMP} THEN ${time} END AS time_created`,
    `${excluded} AS excluded`,
    bounded(data, "data"),
    directory ? bounded(directory, "directory") : "NULL AS directory",
  ].join(", ");
}

// Detect the on-disk schema: an upgraded database can retain both layouts.
// OpenCode v2 stores usage on session_message, not on session_part.
export function openCodeQueries(db) {
  const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('message', 'session_message', 'session_v2', 'event')").all().map(({ name }) => name));
  const tableInfo = db.prepare("SELECT name FROM pragma_table_info(?, 'main')");
  const hasColumns = (table, ...required) => {
    if (!tables.has(table)) return false;
    const columns = new Set(tableInfo.all(table).map(({ name }) => name));
    return required.every((name) => columns.has(name));
  };
  const v1 = hasColumns("message", "id", "session_id", "time_created", "data");
  const v2 = hasColumns("session_message", "id", "session_id", "time_created", "type", "data") &&
    hasColumns("session_v2", "id", "time_created", "fork_session_id", "directory");
  const events = v2 && hasColumns("event", "id", "aggregate_id", "created", "type", "data");
  // Never replace a complete previous scan with a partial one if a known
  // layout is present but no longer has the tables or columns it needs.
  if ((tables.has("message") && !v1) ||
      ((tables.has("session_message") || tables.has("session_v2")) && !events)) return [];
  const queries = [];
  const message = { id: "m.id", session: "m.session_id", time: "m.time_created", data: "m.data" };
  if (v2) {
    // Use OpenCode's stats fork cutoff. Retain IDs, but not payloads, for
    // excluded assistant rows so a separate v1 database can't count them.
    const excluded = "CASE WHEN s.fork_session_id IS NOT NULL AND m.time_created < s.time_created THEN 1 ELSE 0 END";
    queries.push(db.prepare(`
      SELECT ${projection("v2", { ...message, directory: "s.directory", excluded, data: `CASE WHEN (${excluded}) = 0 THEN m.data END` })}
      FROM session_message AS m JOIN session_v2 AS s ON s.id = m.session_id
      WHERE m.type = 'assistant'
    `));
    // OpenCode's stats adds compaction events, not title/generate events or
    // compaction message rows. Use the aggregate/type index when available
    // rather than walking the entire event log.
    const indexed = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'event' AND name = 'event_aggregate_type_seq_idx'").get();
    const sessionModel = hasColumns("session_v2", "model") ? bounded("s.model", "session_model") : "NULL AS session_model";
    queries.push(db.prepare(`
      SELECT ${projection("event", { id: "e.id", session: "e.aggregate_id", time: "e.created", data: "e.data", directory: "s.directory" })},
        (SELECT ${bounded("m.data", "model_context")} FROM session_message AS m
          WHERE m.session_id = s.id AND m.time_created <= e.created AND m.type IN ('assistant', 'model-switched')
          ORDER BY m.time_created DESC, m.id DESC LIMIT 1) AS model_context,
        ${sessionModel}
      FROM session_v2 AS s ${indexed ? "CROSS JOIN" : "JOIN"} event AS e ON e.aggregate_id = s.id
      WHERE e.type = 'session.usage.recorded.1'
    `));
  }
  if (v1) {
    queries.push(db.prepare(`
      SELECT ${projection("v1", message)} FROM message AS m
      ${v2 ? "WHERE NOT EXISTS (SELECT 1 FROM session_message AS n WHERE n.id = m.id)" : ""}
    `));
  }
  return queries;
}

function openCodeString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : "unknown";
}

function openCodeInt(value) {
  const number = typeof value === "string" ? Number(value) : value;
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

function readModelContext(json) {
  try {
    return typeof json === "string" ? JSON.parse(json) : undefined;
  } catch {
    return undefined;
  }
}

function compactionModel(record) {
  const prior = readModelContext(record.model_context)?.model;
  return typeof prior?.id === "string" && typeof prior?.providerID === "string"
    ? prior : readModelContext(record.session_model);
}

// null is an intentionally skipped row; false is malformed data worth surfacing.
export function parseOpenCodeUsage(record, harness) {
  if (typeof record.session_id !== "string" || typeof record.id !== "string") return false;
  if (record.excluded) return null;
  let data;
  try {
    data = JSON.parse(record.data);
  } catch {
    return false;
  }
  if (!isPlainObject(data)) return false;
  const legacy = record.kind === "v1";
  const event = record.kind === "event";
  if (legacy && data.role !== "assistant") return null;
  if (event && data.source !== "compaction") return null;
  // In v2, errored or unfinished assistant steps may not report usage at all.
  if (record.kind === "v2" && data.tokens === undefined) return null;
  if (!isPlainObject(data.tokens)) return false;
  const reported = [data.tokens.input, data.tokens.output, data.tokens.reasoning, data.tokens.cache?.read, data.tokens.cache?.write];
  if (reported.some((value) => value !== undefined && (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER))) return false;
  const reasoning = openCodeInt(data.tokens.reasoning);
  // v2 reports visible output separately. Preserve historical v1 accounting.
  const output = openCodeInt(data.tokens.output) + (legacy ? 0 : reasoning);
  if (!Number.isSafeInteger(output)) return false;
  const tokens = {
    input: openCodeInt(data.tokens.input),
    output,
    cacheRead: openCodeInt(data.tokens.cache?.read),
    cacheWrite: openCodeInt(data.tokens.cache?.write),
    reasoning,
  };
  if (tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite <= 0) return null;
  const created = (legacy ? openCodeInt(data.time?.created) : 0) || openCodeInt(record.time_created);
  if (created <= 0 || created > MAX_TIMESTAMP) return false;
  const completed = event ? 0 : openCodeInt(data.time?.completed);
  const project = legacy ? data.path?.cwd : record.directory;
  // The usage event omits the model. Prefer the session's model at the
  // event time over its current model, which could have changed since then.
  const model = event ? compactionModel(record) : data.model;
  return {
    kind: event ? "compaction" : "message",
    v2: record.kind === "v2",
    id: record.id,
    meta: {
      day: localDay(created),
      session: record.session_id,
      harness,
      provider: openCodeString(legacy ? data.providerID : model?.providerID),
      model: openCodeString(legacy ? data.modelID : model?.id),
      project: typeof project === "string" ? project : "",
    },
    tokens,
    durationMs: completed <= MAX_TIMESTAMP ? Math.max(0, completed - created) : 0,
  };
}
