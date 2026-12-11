// Saved-search filters in the two formats: the website's (filter values keyed by position, as
// src/sources/runner.ts makes them: f<position> and f<position>.<child>) and the Android app's (TachiyomiSY's
// FilterSerializer JSON: one object per filter, in the source's order). Both are read against the source's
// filter list from the extension runner, so a saved search made on one side works on the other.
//
// toSy(list, values) -> the app's JSON string, or null
// fromSy(list, json)  -> the website's values, or null
// (null: the list isn't known, or doesn't match the saved search, e.g. after an extension update)

const STRING = 'java.lang.String';
const INT = 'java.lang.Integer';
const BOOL = 'java.lang.Boolean';

/** A group the website shows as one check/tristate filter (only checkboxes and tristates in it). */
const simpleGroup = (f) => (f.filters ?? []).length > 0 && f.filters.every((k) => k.type === 'checkbox' || k.type === 'tristate');

/** One filter's state from the website's value for it (undefined: the default). */
function leafState(f, v) {
  if (v === undefined) return f.state;
  switch (f.type) {
    case 'select':
      return Number(v) || 0;
    case 'text':
      return String(v ?? '');
    case 'checkbox':
      return Array.isArray(v) ? v.includes('0') : !!v;
    case 'tristate':
      return Number(v?.['0'] ?? 0);
    case 'sort':
      return v ? { index: Number(v.value) || 0, ascending: !v.desc } : null;
    default:
      return f.state;
  }
}

/** The website's value for one filter's state (undefined: nothing to keep). */
function leafValue(f, state) {
  switch (f.type) {
    case 'select':
      return String(Number(state) || 0);
    case 'text':
      return String(state ?? '');
    case 'checkbox':
      return state === true || state === 'true' ? ['0'] : [];
    case 'tristate': {
      const n = Number(state) || 0;
      return n ? { '0': n } : {};
    }
    case 'sort':
      return state && typeof state === 'object' ? { value: String(state.index ?? 0), desc: !state.ascending } : undefined;
    default:
      return undefined;
  }
}

/** One filter as SY's FilterSerializer writes it. */
function syLeaf(f, state) {
  switch (f.type) {
    case 'header':
      return { _type: 'HEADER', name: f.name ?? '', _cmaps: { name: STRING } };
    case 'separator':
      return { _type: 'SEPARATOR', name: f.name ?? '', _cmaps: { name: STRING } };
    case 'select':
      return { _type: 'SELECT', values: (f.values ?? []).map(String), name: f.name ?? '', state: String(Number(state) || 0), _cmaps: { name: STRING, state: INT } };
    case 'text':
      return { _type: 'TEXT', name: f.name ?? '', state: String(state ?? ''), _cmaps: { name: STRING, state: STRING } };
    case 'checkbox':
      return { _type: 'CHECKBOX', name: f.name ?? '', state: String(!!state), _cmaps: { name: STRING, state: BOOL } };
    case 'tristate':
      return { _type: 'TRISTATE', name: f.name ?? '', state: String(Number(state) || 0), _cmaps: { name: STRING, state: INT } };
    case 'sort':
      return {
        _type: 'SORT',
        values: (f.values ?? []).map(String),
        state: state ? { index: Number(state.index) || 0, ascending: !!state.ascending } : null,
        name: f.name ?? '',
        _cmaps: { name: STRING },
      };
    default:
      return null; // a kind the app's serializer wouldn't read back
  }
}

/** The website's values -> the app's filter JSON (a string), or null. */
export function toSy(list, values) {
  if (!Array.isArray(list) || !list.length) return null;
  values = values && typeof values === 'object' ? values : {};
  const out = [];
  for (const [position, f] of list.entries()) {
    const key = `f${position}`;
    if (f.type !== 'group') {
      const o = syLeaf(f, leafState(f, values[key]));
      if (!o) return null;
      out.push(o);
      continue;
    }
    const kids = f.filters ?? [];
    const v = values[key];
    const state = [];
    for (const [i, k] of kids.entries()) {
      let s;
      if (simpleGroup(f) && v !== undefined) {
        if (Array.isArray(v)) s = k.type === 'checkbox' ? v.includes(String(i)) : v.includes(String(i)) ? 1 : 0;
        else {
          const t = Number(v?.[String(i)] ?? 0);
          s = k.type === 'checkbox' ? t === 1 : t;
        }
      } else s = leafState(k, values[`${key}.${i}`]);
      const o = syLeaf(k, s);
      if (!o) return null;
      state.push(o);
    }
    out.push({ _type: 'GROUP', state, name: f.name ?? '', _cmaps: { name: STRING } });
  }
  return JSON.stringify(out);
}

const SY_TYPE = { header: 'HEADER', separator: 'SEPARATOR', select: 'SELECT', text: 'TEXT', checkbox: 'CHECKBOX', tristate: 'TRISTATE', sort: 'SORT', group: 'GROUP' };

/** The app's filter JSON -> the website's values, or null. */
export function fromSy(list, json) {
  if (!Array.isArray(list) || !list.length) return null;
  let sy;
  try {
    sy = JSON.parse(json);
  } catch {
    return null;
  }
  // the saved search must be for this filter list: same length and kinds in the same places
  const matches = (f, o) => o && typeof o === 'object' && SY_TYPE[f.type] === o._type;
  if (!Array.isArray(sy) || sy.length !== list.length || !list.every((f, i) => matches(f, sy[i]))) return null;
  const values = {};
  for (const [position, f] of list.entries()) {
    const o = sy[position];
    const key = `f${position}`;
    if (f.type !== 'group') {
      const v = leafValue(f, o.state);
      if (v !== undefined) values[key] = v;
      continue;
    }
    const kids = f.filters ?? [];
    if (!Array.isArray(o.state) || o.state.length !== kids.length || !kids.every((k, i) => o.state[i] === null || matches(k, o.state[i]))) return null;
    if (simpleGroup(f)) {
      if (kids.every((k) => k.type === 'checkbox')) values[key] = kids.flatMap((k, i) => (o.state[i]?.state === 'true' ? [String(i)] : []));
      else {
        const t = {};
        kids.forEach((k, i) => {
          const s = o.state[i]?.state;
          const n = k.type === 'checkbox' ? (s === 'true' ? 1 : 0) : Number(s) || 0;
          if (n) t[String(i)] = n;
        });
        values[key] = t;
      }
    } else {
      kids.forEach((k, i) => {
        const v = o.state[i] ? leafValue(k, o.state[i].state) : undefined;
        if (v !== undefined) values[`${key}.${i}`] = v;
      });
    }
  }
  return values;
}
