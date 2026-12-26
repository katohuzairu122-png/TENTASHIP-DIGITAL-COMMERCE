// Strict, side-effect-free parser for Wrangler output. Reads a FILE (never a pipe), so a failed upstream command can never feed it silently.
//   node d1json.mjs <file> rows|field <name>|column <name>|liveversion|bookmark
//   node d1json.mjs mergecounts <expected-names-file> <chunk-rows-file>
// Prints the parsed value on stdout; on any problem prints ONE actionable line to stderr and exits 3. Never prints row data in an error.
import {readFileSync} from 'node:fs';
const die = m => { console.error('D1 RESPONSE ERROR: ' + m); process.exit(3); };
const clip = s => String(s).replace(/\s+/g, ' ').slice(0, 160);
export function parseJson(text) {
  const t = String(text).replace(/^\uFEFF/, '').trim();
  if (!t) return {error: 'Wrangler produced no output on stdout (exit status was 0 but there is no result to read)'};
  try { return {value: JSON.parse(t)}; } catch {}
  const lines = t.split('\n');                                   // tolerate banner/notice lines before the JSON, compact or multi-line
  for (let i = 0; i < lines.length; i++) if (/^\s*[\[{]/.test(lines[i])) { try { return {value: JSON.parse(lines.slice(i).join('\n'))}; } catch {} }
  return {error: 'Wrangler output is not valid JSON (' + t.length + ' bytes; starts: "' + clip(t.slice(0, 80)) + '")'};
}
const errText = v => { const e = v && (v.error || (Array.isArray(v.errors) && v.errors[0])); if (!e) return null;
  return clip(typeof e === 'string' ? e : [e.text, e.message, e.code && 'code ' + e.code, Array.isArray(e.notes) && e.notes.map(n => n.text).join('; ')].filter(Boolean).join(' | ') || JSON.stringify(e)); };
export function d1Results(text) {
  const p = parseJson(text); if (p.error) throw Error(p.error);
  const v = p.value, e = errText(v); if (e && !Array.isArray(v)) throw Error('Wrangler reported an error: ' + e);
  const arr = Array.isArray(v) ? v : [v];
  if (!arr.length) throw Error('D1 returned an empty result list');
  arr.forEach((r, i) => {
    if (!r || typeof r !== 'object') throw Error('D1 result ' + (i + 1) + ' is not an object');
    const re = errText(r); if (re) throw Error('D1 result ' + (i + 1) + ' failed: ' + re);
    if (r.success === false) throw Error('D1 result ' + (i + 1) + ' was unsuccessful (success=false)');
    if (!Array.isArray(r.results)) throw Error('D1 result ' + (i + 1) + ' has no results array');
  });
  return arr;
}
export function rowsOf(text) { const a = d1Results(text); if (a.length !== 1) throw Error('expected one statement result, got ' + a.length); return a[0].results; }
export function fieldOf(text, name) { const r = rowsOf(text); if (r.length !== 1) throw Error('expected exactly one row, got ' + r.length);
  if (!Object.prototype.hasOwnProperty.call(r[0], name)) throw Error('result has no column "' + name + '"'); const v = r[0][name];
  if (v === null || v === undefined || typeof v === 'object') throw Error('column "' + name + '" is not a plain value'); return v; }
export function liveVersion(text) {
  const p = parseJson(text); if (p.error) throw Error(p.error); const d = p.value;
  const l = Array.isArray(d) ? d : (d && d.deployments) || []; if (!l.length) throw Error('Wrangler lists no deployments for the Worker');
  // Wrangler lists oldest first. When every entry carries a timestamp the newest is chosen by time, never by position alone.
  const ts = x => Date.parse(x && x.created_on);
  const x = l.every(e => Number.isFinite(ts(e))) ? [...l].sort((a, b) => ts(a) - ts(b))[l.length - 1] : l[l.length - 1];
  const vs = (x && x.versions) || []; if (!vs.length) throw Error('the latest deployment has no versions');
  // Fail closed: a split or gradual rollout has no single authoritative baseline, so none is guessed.
  if (vs.length !== 1 || Number(vs[0].percentage) !== 100) throw Error('the live deployment does not send all traffic to one version; refusing to infer a baseline');
  const v = vs[0].version_id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(v))) throw Error('the live version id is not a UUID'); return v; }
export function bookmark(text) {
  const p = parseJson(text); if (p.error) throw Error(p.error); const b = p.value && p.value.bookmark;
  if (typeof b !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{8}){2}-[0-9a-f]{16,64}$/.test(b)) throw Error('no valid Time Travel bookmark in the response'); return b; }
function parseRows(line) { let v; try { v = JSON.parse(line); } catch { throw Error('a count chunk is not valid JSON'); } if (!Array.isArray(v)) throw Error('a count chunk is not a row list'); return v; }
export function secretNames(text) {
  const p = parseJson(text); if (p.error) throw Error(p.error); const v = p.value;
  if (!Array.isArray(v)) throw Error('the secret list is not a list');
  const n = v.map(x => { if (!x || typeof x.name !== 'string' || !/^[A-Za-z0-9_]{1,128}$/.test(x.name)) throw Error('a secret entry has no usable name'); return x.name; });
  if (new Set(n).size !== n.length) throw Error('duplicate secret names'); return n.sort(); }
export function mergeCounts(expected, chunkLines) {
  const out = {}; for (const line of chunkLines) for (const r of parseRows(line)) {
    if (typeof r.t !== 'string' || !Number.isSafeInteger(r.c) || r.c < 0) throw Error('a count row is malformed');
    if (Object.prototype.hasOwnProperty.call(out, r.t)) throw Error('table counted twice: ' + r.t); out[r.t] = r.c; }
  const miss = expected.filter(n => !(n in out)), extra = Object.keys(out).filter(n => !expected.includes(n));
  if (miss.length || extra.length) throw Error('counts do not cover exactly the listed tables (missing ' + miss.length + ', unexpected ' + extra.length + ')');
  return out; }
if (process.argv[1] && process.argv[1].endsWith('d1json.mjs')) {
  const [a, b, c] = process.argv.slice(2);
  try {
    if (a === 'mergecounts') { const names = readFileSync(b, 'utf8').split(/\s+/).filter(Boolean); const lines = readFileSync(c, 'utf8').split('\n').filter(l => l.trim()); console.log(JSON.stringify(mergeCounts(names, lines))); }
    else { const text = readFileSync(a, 'utf8');
      if (b === 'rows') console.log(JSON.stringify(rowsOf(text)));
      else if (b === 'field') console.log(String(fieldOf(text, c)));
      else if (b === 'column') console.log(rowsOf(text).map(r => { if (typeof r[c] !== 'string') throw Error('column "' + c + '" missing'); return r[c]; }).join(' '));
      else if (b === 'liveversion') console.log(liveVersion(text));
      else if (b === 'bookmark') console.log(bookmark(text));
      else if (b === 'secretnames') console.log(secretNames(text).join(' '));
      else die('unknown mode'); }
  } catch (e) { die(String(e.message)); }
}
