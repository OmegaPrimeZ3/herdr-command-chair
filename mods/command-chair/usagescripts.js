// The programs that read agents' logs. They print numbers, ids and folders, so no
// text of a conversation reaches the mod. Each runs in the C locale: lengths are
// bytes, and a piece may start or end inside a character.

// Reads `max` bytes of whole lines and ends with "N <bytes read up to the last whole line>".
// `skip` drops the first line, for a piece that starts in the middle of one.
const BY_LINE = `
# Fills v with the line's JSON by path, as "message.usage.input_tokens". Split at quotes, what's
# between strings gives the depth. Only split: gsub takes minutes on a long line in macOS's awk.
function escaped(text,   i, n) {
  for (i = length(text); i > 0 && substr(text, i, 1) == "\\\\"; i--) n++
  return n % 2
}
function fields(line, v,   parts, n, i, c, cells, m, gap, rest, path, opened, brackets, j, depth, under, key) {
  split("", v)
  n = split(line, parts, "\\"")
  for (i = 1; i <= n; i++) {
    m = split(parts[i], cells, ",")
    opened = "?."
    if (substr(cells[1], 1, 1) == ":") {
      path = under[depth] key
      rest = substr(cells[1], 2)
      if (rest == "" && m == 1) v[path] = parts[i + 1]
      else if (match(rest, /^[0-9a-z]+/)) v[path] = substr(rest, 1, RLENGTH)
      else opened = path "."
    }
    for (c = 1; c <= m; c++) {
      brackets = cells[c]
      gsub(/[^][{}]/, "", brackets)
      for (j = 1; j <= length(brackets); j++) {
        if (index("{[", substr(brackets, j, 1))) { under[depth + 1] = depth ? opened : ""; depth++; opened = "?." }
        else depth--
      }
    }
    key = parts[++i]
    while (i < n && escaped(parts[i])) i++
  }
}
NR > 1 { if (NR > 2 || !skip) take(held) }
{ held = $0; used += length($0) + 1 }
END {
  if (NR && used <= max) { if (NR > 1 || !skip) take(held) }
  else if (NR) used -= length(held) + 1
  printf "N %.0f\\n", used
}`;

/**
 * "R <hash of the reply's id> <1 if a sub-agent's> <tokens in context> <tokens spent>" for each
 * line of a reply, and "C" where the context was compacted. Only a line's own fields count:
 * a tool's result can hold what looks like a reply.
 */
export const CLAUDE_LINES = `${BY_LINE}
BEGIN { for (i = 32; i < 127; i++) CODE[sprintf("%c", i)] = i }
function hash(text, by, mod,   i, h) {
  for (i = 1; i <= length(text); i++) h = (h * by + CODE[substr(text, i, 1)]) % mod
  return h
}
function take(line,   v, id, context) {
  if (substr(line, 1, 1) != "{" || (!index(line, "\\"type\\":\\"assistant\\"") && !index(line, "\\"compact_boundary\\""))) return
  fields(line, v)
  if (v["type"] == "system" && v["subtype"] == "compact_boundary") { print "C"; return }
  id = v["message.id"]
  if (v["type"] != "assistant" || id == "" || v["message.model"] == "<synthetic>" || !("message.usage.input_tokens" in v)) return
  context = v["message.usage.input_tokens"] + v["message.usage.cache_creation_input_tokens"] + v["message.usage.cache_read_input_tokens"]
  printf "R %.0f-%.0f %d %.0f %.0f\\n", hash(id, 131, 1000000007), hash(id, 137, 998244353), (v["isSidechain"] == "true"), context, context + v["message.usage.output_tokens"]
}`;

/**
 * "T <tokens used in the session> <tokens in context> <context window>" for each count. As for
 * Claude, only a line's own fields count.
 */
export const CODEX_LINES = `${BY_LINE}
function take(line,   v) {
  if (substr(line, 1, 1) != "{" || !index(line, "\\"token_count\\"")) return
  fields(line, v)
  if (v["type"] != "event_msg" || v["payload.type"] != "token_count") return
  if (!("payload.info.total_token_usage.total_tokens" in v) || !("payload.info.last_token_usage.input_tokens" in v)) return
  printf "T %.0f %.0f %.0f\\n", v["payload.info.total_token_usage.total_tokens"], v["payload.info.last_token_usage.input_tokens"], v["payload.info.model_context_window"]
}`;

/** The files among these that aren't a sub-agent's log, by their first line. */
export const CODEX_OWN = `
FNR == 1 {
  if (!index($0, "\\"parent_thread_id\\":\\"")) print FILENAME
  nextfile
}`;

/** `sh` arguments that run one of the programs above on `count` bytes of a file from `from`. */
export const piece = (program, path, from, count, skip) => [
  "-c", 'tail -c +"$2" "$1" | head -c "$3" | LC_ALL=C awk -v max="$3" -v skip="$4" "$5"',
  "sh", path, String(from + 1), String(count), skip ? "1" : "0", program,
];
