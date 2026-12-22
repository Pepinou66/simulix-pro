'use strict';
/* =====================================================================
   Vérificateur de GRAFCET : parcourt toutes les situations accessibles.
   Même règle de franchissement que PLC.scan (toutes les transitions
   franchissables le sont en même temps). Entrées, mémentos, sorties lues,
   temporisations, compteurs et fronts sont supposés quelconques : on
   regarde donc au moins tout ce qui peut arriver.
     - « jamais » trouvé sur un parcours complet : sûr pour ce modèle ;
     - chemin trouvé avec fronts, durées, M/Q/T/C : à confirmer (sure=false).
   ===================================================================== */
const GrafCheck = {
  MAX_SIT: 5000, MAX_EVAL: 2e6,
  RANGE: { I: 8, Q: 8, M: 64, T: 16, C: 16 },
  addr(a) { const p = PLC.parse(a); return p ? p[0] + p[1] : null; },
  // « X1, X2 ; Q0, Q1 » → groupes dont deux éléments ne doivent jamais être vrais ensemble
  groups(txt, kinds) {
    const out = [], bad = [];
    for (const part of String(txt ?? '').split(/[;\n]+/)) {
      const items = part.split(/[,\s]+/).filter(Boolean); if (!items.length) continue;
      const g = [];
      for (const it of items) { const a = this.addr(it); if (!a || !kinds.includes(a[0]) || (this.RANGE[a[0]] && +a.slice(1) >= this.RANGE[a[0]])) bad.push(it); else if (!g.includes(a)) g.push(a); }
      if (g.length > 1) out.push(g); else if (g.length === items.length) bad.push(part.trim());
    }
    return { groups: out, bad };
  },
  pairs(g, isOn) { const on = g.filter(isOn), r = []; for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) r.push([on[i], on[j]]); return r; },
  // variables lues par une réceptivité
  atoms(cond) {
    const r = { v: new Set(), edge: new Set(), time: [] };
    String(cond).replace(/(\d+(?:[.,]\d+)?)\s*s\s*\/\s*X(\d+)|([↑^↓])?\s*([IQMTCX]\d+)/gi, (m, k, x, ed, a) => {
      if (k != null) r.time.push([+x, +k.replace(',', '.')]); else { const n = this.addr(a); if (n[0] !== 'X') r.v.add(n); if (ed) r.edge.add(n); }
      return m;
    });
    return r;
  },
  run(prog, opt = {}) {
    const G = prog.graf, res = { errs: [], conflicts: [], unreachable: [], never: [], blocked: [], both: [], situations: 0, complete: true };
    const ex = this.groups(opt.excl, 'XQM'), inx = this.groups(opt.inexcl, 'I');
    [...ex.bad, ...inx.bad].forEach(b => res.errs.push(['Repère incompris', b]));
    const nums = G.steps.map(s => +s.n), steps = new Set(nums), stepOk = s => /^\s*\d+\s*$/.test(String(s.n));
    G.steps.forEach((s, i) => { if (!stepOk(s)) res.errs.push(['Numéro d\'étape invalide', String(s.n)]); else if (nums.indexOf(+s.n) !== i) res.errs.push(['Étape en double', 'X' + s.n]); });
    if (!G.steps.some(s => s.init)) res.errs.push(['Aucune étape initiale', '']);
    const T = [];
    G.trans.forEach((t, i) => {
      const from = [...new Set(PLC.list(t.from))], to = [...new Set(PLC.list(t.to))], c = PLC.cond(t.cond), name = (t.from || '?') + ' → ' + (t.to || '?');
      if (!from.length || !to.length) res.errs.push(['Transition sans étape de départ ou d\'arrivée', name]);
      [...from, ...to].filter(n => !steps.has(n)).forEach(n => res.errs.push(['Étape inexistante dans une transition', name + ' (X' + n + ')']));
      if (c.err) res.errs.push(['Réceptivité invalide', name + ' : ' + c.err]);
      else T.push({ i, from, to, fn: c.fn, at: this.atoms(t.cond), name, cond: String(t.cond) });
    });
    ex.groups.flat().filter(a => a[0] === 'X' && !steps.has(+a.slice(1))).forEach(a => res.errs.push(['Étape inexistante', a]));
    // sorties et mémentos surveillés : l'état mémorisé (S / R) fait partie de la situation
    const watch = [...new Set(ex.groups.flat().filter(a => a[0] !== 'X'))];
    Object.values(prog.cells || {}).forEach(c => { if (['C', 'CN', 'S', 'R'].includes(c.t)) { const a = this.addr(c.a); if (watch.includes(a) && !res.errs.some(e => e[1] === a)) res.errs.push(['Aussi commandé par le Ladder, donc non vérifiable ici', a]); } });
    if (res.errs.length) { res.complete = false; return res; }

    const acts = G.steps.map(s => [+s.n, String(s.act || '').split(/[,;]+/).map(x => /^\s*(S|R)?\s*([QM]\d+)\s*$/i.exec(x)).filter(Boolean).map(m => [(m[1] || '').toUpperCase(), this.addr(m[2])]).filter(([, a]) => watch.includes(a))]);
    const cont = new Set(acts.flatMap(([, l]) => l.filter(([k]) => !k).map(([, a]) => a)));
    const outputs = (X, mem) => {
      const m = new Set(mem), on = new Set();
      for (const [n, l] of acts) if (X.has(n)) for (const [k, a] of l) { if (!k) on.add(a); else if (k === 'S') m.add(a); else m.delete(a); }
      cont.forEach(a => { if (on.has(a)) m.add(a); else m.delete(a); });
      return m;
    };
    const key = (X, m) => [...X].sort((a, b) => a - b).join(',') + '|' + [...m].sort().join(',');
    const seen = new Map(), queue = [], conf = new Map(), both = new Map(), reach = new Set(), fired = new Set(), stuck = new Set();
    const path = nd => { const p = []; let sure = true; for (let n = nd; n; n = n.up) { if (!n.sure) sure = false; if (n.via) p.unshift({ via: n.via, X: [...n.X].sort((a, b) => a - b), why: n.why }); else p.unshift({ X: [...n.X].sort((a, b) => a - b) }); } return { path: p, sure }; };
    const visit = (nd, outOk) => {
      nd.X.forEach(n => reach.add(n));
      for (const g of ex.groups) for (const [a, b] of this.pairs(g, a => a[0] === 'X' ? nd.X.has(+a.slice(1)) : outOk && nd.m.has(a))) { const k = a + ' + ' + b; if (!conf.has(k)) conf.set(k, nd); }
    };
    // situation de départ : les actions ne sont calculées qu'après le premier cycle
    const start = { X: new Set(G.steps.filter(s => s.init).map(s => +s.n)), m: new Set(), up: null, sure: true };
    visit(start, false); queue.push(start); let evals = 0;
    for (let qi = 0; qi < queue.length && res.complete; qi++) {
      const nd = queue[qi], en = T.filter(t => t.from.every(n => nd.X.has(n)));
      const E = this.assignments(en, nd.X, inx.groups);
      if (evals + E.count > this.MAX_EVAL) { res.complete = false; break; }
      evals += E.count; const outs = new Map();
      E.each((get, edge, fall, time, why) => {
        const f = en.filter(t => t.fn(get, edge, fall, time)), k = f.map(t => t.i).join(',');
        if (!outs.has(k)) outs.set(k, { f, why: why(f) });
      });
      let canMove = false;
      for (const { f, why } of outs.values()) {
        const X = new Set(nd.X), de = new Set(), ac = new Set();
        f.forEach(t => { fired.add(t.i); t.from.forEach(n => de.add(n)); t.to.forEach(n => ac.add(n)); });
        de.forEach(n => { if (!ac.has(n)) X.delete(n); }); ac.forEach(n => X.add(n));
        if (f.length) canMove = true;
        const sure = f.every(t => !t.at.edge.size && !t.at.time.length && [...t.at.v].every(a => a[0] === 'I'));
        for (let i = 0; i < f.length; i++) for (let j = i + 1; j < f.length; j++) if (f[i].from.some(n => f[j].from.includes(n))) { const k = f[i].i + ',' + f[j].i; if (!both.has(k)) both.set(k, { a: f[i].name, b: f[j].name, why }); }
        const m = outputs(X, nd.m), kk = key(X, m); if (seen.has(kk)) continue;
        const nn = { X, m, up: nd, via: f.map(t => t.name).join(' & '), why, sure }; if (!f.length) nn.via = '';
        seen.set(kk, nn); visit(nn, true); queue.push(nn);
        if (queue.length > this.MAX_SIT) { res.complete = false; break; }
      }
      if (!canMove && res.blocked.length < 5 && !stuck.has(key(nd.X, new Set()))) { stuck.add(key(nd.X, new Set())); res.blocked.push(path(nd)); }
    }
    // une situation notée deux fois (avant / après le premier cycle) ne compte qu'une fois
    res.situations = new Set(queue.map(n => key(n.X, new Set()))).size;
    res.conflicts = [...conf].map(([pair, nd]) => ({ pair, ...path(nd) }));
    res.both = [...both.values()];
    if (res.complete) { res.unreachable = nums.filter(n => !reach.has(n)); res.never = T.filter(t => !fired.has(t.i)).map(t => t.name); }
    return res;
  },
  // toutes les valeurs possibles des variables lues par les transitions validées
  assignments(en, X, inGroups) {
    const vars = [...new Set(en.flatMap(t => [...t.at.v]))].filter(a => +a.slice(1) < this.RANGE[a[0]]), edges = new Set(en.flatMap(t => [...t.at.edge]));
    const times = new Map(); en.forEach(t => t.at.time.forEach(([x, k]) => { if (X.has(x)) times.set(x, [...new Set([...(times.get(x) || []), k])].sort((a, b) => a - b)); }));
    // une variable à front a 4 états (0, 1, front descendant, front montant), une étape à front 2, une durée : aucun seuil passé, puis chaque seuil
    const dims = vars.map(a => ({ a, n: edges.has(a) ? 4 : 2 }));
    edges.forEach(a => { if (a[0] === 'X') dims.push({ a, n: 2, x: true }); });
    times.forEach((ks, x) => dims.push({ t: x, n: ks.length + 1, ks }));
    const count = dims.reduce((p, d) => p * d.n, 1);
    const each = cb => {
      const val = dims.map(() => 0), pos = new Map(dims.map((d, i) => [d.t != null ? 't' + d.t : d.a, i]));
      const on = a => { a = this.addr(a); if (a[0] === 'X') return X.has(+a.slice(1)); const i = pos.get(a); return i != null && !!(val[i] & 1); };
      const chg = a => { a = this.addr(a); const i = pos.get(a); return i != null && (dims[i].x ? val[i] === 1 : val[i] >= 2); };
      const time = n => { if (!X.has(n)) return -1; const i = pos.get('t' + n); if (i == null) return 0; return val[i] ? dims[i].ks[val[i] - 1] : (dims[i].ks[0] > 0 ? 0 : -1); };
      const why = f => {
        const used = new Set(f.flatMap(t => [...t.at.v])); return vars.filter(a => used.has(a)).map(a => a + '=' + (on(a) ? 1 : 0)).join(', ');
      };
      for (let c = 0; c < count; c++) {
        if (!inGroups.some(g => g.filter(on).length > 1)) cb(on, a => on(a) && chg(a), a => !on(a) && chg(a), time, why);
        for (let i = 0; i < val.length; i++) { if (++val[i] < dims[i].n) break; val[i] = 0; }
      }
    };
    return { count, each };
  }
};
