// Validates the two live configuration values BEFORE anything remote can change. Prints only lengths and character CLASSES, never a value.
//   TCDC_NAMESPACE=... TCDC_ACCESS_AUD=... node check_inputs.mjs        exit 0 = both usable, 2 = at least one unusable (one line per problem)
// Leading/trailing whitespace (a copy-and-paste artefact in a saved secret) is reported as a NOTE and ignored; the value must then match the strict format
// that gen_config.mjs also enforces. Internal whitespace, quotes, wrong length or wrong alphabet are refused.
const trim = s => String(s ?? '').replace(/^\s+|\s+$/g, '');
const classes = s => { const f = []; if (/\s/.test(s)) f.push('whitespace inside'); if (/["'`]/.test(s)) f.push('quote characters'); if (/[A-F]/.test(s)) f.push('uppercase letters'); if (/-/.test(s)) f.push('hyphens'); if (/[^A-Za-z0-9._-]/.test(s.replace(/\s/g, ''))) f.push('other disallowed symbols'); return f.length ? f.join(', ') : 'none'; };
export function check(env) {
  const out = [], rules = [
    ['TCDC_NAMESPACE', /^[a-f0-9]{32}$/, 'exactly 32 lowercase hexadecimal characters (0-9, a-f)'],
    ...(env.CHECK_PUBLIC === '1' ? [] : [['TCDC_ACCESS_AUD', /^[A-Za-z0-9._-]{16,128}$/, '16 to 128 characters from A-Z a-z 0-9 . _ -']])];
  for (const [name, re, want] of rules) {
    const raw = String(env[name] ?? ''), v = trim(raw);
    if (!raw) { out.push({name, ok: false, line: `${name}: MISSING (not set or empty)`}); continue; }
    const note = raw !== v ? ` [NOTE: ${raw.length - v.length} leading/trailing whitespace character(s) ignored; fix the saved secret]` : '';
    if (re.test(v)) out.push({name, ok: true, line: `${name}: ok (${v.length} characters)${note}`});
    else out.push({name, ok: false, line: `${name}: INVALID, expected ${want}; found ${v.length} character(s); problem classes: ${classes(v)}${note}`});
  }
  return out;
}
if (process.argv[1] && process.argv[1].endsWith('check_inputs.mjs')) {
  const r = check(process.env); for (const x of r) console.log(x.line);
  if (r.some(x => !x.ok)) { console.error('STOP: a required configuration value is unusable (values are never printed). Update the Environment secret named above, then start a new run.'); process.exit(2); }
}
