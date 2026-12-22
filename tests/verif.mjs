// Tests des calculs hydrauliques et du vérificateur de GRAFCET : node tests/verif.mjs
import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert/strict';
const rd = f => fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const ctx = vm.createContext({ console });
const { PLC, Hydro, GrafCheck } = vm.runInContext(['util.js', 'hydro.js', 'grafcheck.js', 'plc.js'].map(rd).join('\n').replaceAll("'use strict';", '') + ';const st=c=>c.state;const dV=()=>null;({PLC,Hydro,GrafCheck})', ctx);
let seed = 12345; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
const near = (a, b) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), a + ' ≠ ' + b);

/* ---- calculs ---- */
{
  const { r } = Hydro.cyl(63, 36, 100, 20);
  assert.equal(r.Ab.toFixed(2), '31.17'); assert.equal(r.Aa.toFixed(2), '20.99'); assert.equal(r.Fs.toFixed(0), '3117'); assert.equal(r.vr.toFixed(0), '159');
  for (const a of [[63, 63, 100, 20], [63, 80, 100, 20], [0, 0, 1, 1], [NaN, 36, 1, 1], [63, 36, -1, 1], [63, 36, 1, NaN], [63, 0, 1, 1]]) assert.ok(Hydro.cyl(...a).errs.length, a.join());
  for (const a of [[16, 0, 85, 1], [16, 1450, 0, 1], [16, 1450, 101, 1], [-1, 1450, 85, 1]]) assert.ok(Hydro.pump(...a).errs.length);
  for (const a of [[0, 12, 5, 46], [40, 0, 5, 46], [40, 12, -1, 46], [40, 12, 5, 0]]) assert.ok(Hydro.pipe(...a).errs.length);
  assert.ok(Hydro.oil(-1, 1, 1, 1).errs.length); assert.ok(Hydro.oil(200, 300, -10, 1).r.dVt < 0);
  assert.ok(Number.isNaN(Hydro.num(''))); assert.equal(Hydro.num('0'), 0); assert.ok(Hydro.cyl(1e200, 1, 1e200, 1).errs);
  const V = [NaN, Infinity, -5, 0, 1e-9, 0.5, 1, 12, 36, 63, 63.0000001, 100, 1e6, 1e160, 1e308];
  for (let i = 0; i < 100000; i++) {
    const a = [0, 0, 0, 0].map(() => rnd(2) ? V[rnd(V.length)] : rnd(5000) / 10);
    for (const f of ['cyl', 'pump', 'pipe', 'oil']) { const x = Hydro[f](...a); if (x.errs) { assert.ok(x.errs.length); continue; } assert.ok(Object.values(x.r).every(Number.isFinite), f + a); if (f !== 'oil') assert.ok(Object.values(x.r).every(v => v >= 0), f + a); if (f === 'cyl') { assert.ok(x.r.Aa > 0 && x.r.Aa <= x.r.Ab * (1 + 1e-12)); near((x.r.Fs - x.r.Fd) / (x.r.Fs || 1), x.r.Fr / (x.r.Fs || 1)); } }
  }
}

/* ---- GRAFCET : cas connus ---- */
const P = (steps, trans, cells = {}) => ({ rows: 4, cells, vl: {}, graf: { steps: steps.map(([n, act = '', init]) => ({ n, act, init: !!init })), trans: trans.map(([from, to, cond]) => ({ from: String(from), to: String(to), cond })) } });
const J = x => JSON.parse(JSON.stringify(x));
{
  const ok = P([[0, '', 1], [1, 'Q0'], [2, 'Q1']], [[0, 1, 'I0'], [1, 2, 'I2'], [2, 0, 'I1']]);
  let r = GrafCheck.run(ok, { excl: 'X1, X2 ; Q0, Q1' });
  assert.ok(r.complete); assert.deepEqual(J([r.errs, r.conflicts, r.both, r.blocked, r.unreachable, r.never]), [[], [], [], [], [], []]); assert.equal(r.situations, 3);
  // convoyeur livré en exemple : 1→2 (I3) et 1→0 (/I1) franchissables ensemble
  const cv = P([[0, '', 1], [1, 'Q0'], [2, 'Q1']], [[0, 1, 'I0 . I1 . I2'], [1, 2, 'I3'], [1, 0, '/I1'], [2, 0, '/I3']]);
  r = GrafCheck.run(cv, { excl: 'Q0,Q1' }); assert.equal(r.both.length, 1); assert.equal(r.conflicts[0].pair, 'Q0 + Q1'); assert.ok(r.conflicts[0].sure);
  const cv2 = J(cv); cv2.graf.trans[1].cond = 'I3 . I1'; r = GrafCheck.run(cv2, { excl: 'Q0,Q1' }); assert.equal(r.conflicts.length + r.both.length, 0);
  // capteurs déclarés incompatibles
  const dv = P([[0, '', 1], [1], [2]], [[0, 1, 'I0'], [0, 2, 'I1'], [1, 0, 'I2'], [2, 0, 'I2']]);
  assert.equal(GrafCheck.run(dv, { excl: 'X1,X2' }).conflicts.length, 1); assert.equal(GrafCheck.run(dv, { excl: 'X1,X2', inexcl: 'I0,I1' }).conflicts.length, 0);
  // parallélisme, blocage, étape jamais atteinte, réceptivité toujours fausse
  r = GrafCheck.run(P([[0, '', 1], [1], [2], [3]], [[0, '1,2', 'I0'], ['1,2', 0, 'I1'], [1, 3, '0']]), { excl: '1' }); assert.ok(r.errs.length);
  r = GrafCheck.run(P([[0, '', 1], [1], [2], [3]], [[0, '1,2', 'I0'], ['1,2', 0, 'I1'], [1, 3, '0']]), { excl: 'X1,X2' });
  assert.equal(r.conflicts.length, 1); assert.deepEqual(J(r.unreachable), [3]); assert.deepEqual(J(r.never), ['1 → 3']);
  r = GrafCheck.run(P([[0, '', 1], [1]], [[0, 1, 'I0']])); assert.equal(r.blocked.length, 1);
  // sortie mémorisée S / R, durée, front
  r = GrafCheck.run(P([[0, 'R Q0', 1], [1, 'S Q0'], [2, 'Q1']], [[0, 1, 'I0'], [1, 2, '3s/X1'], [2, 0, '↑I1']]), { excl: 'Q0,Q1' }); assert.equal(r.conflicts.length, 1); assert.equal(r.conflicts[0].sure, false);
  // erreurs signalées
  for (const p of [P([[0]], []), P([[0, '', 1]], [[0, 9, 'I0']]), P([[0, '', 1]], [[0, 0, 'I0 I1']]), P([[0, '', 1], [0]], []), P([[0, '', 1]], [['', 0, 'I0']])]) assert.ok(GrafCheck.run(p).errs.length);
  assert.ok(GrafCheck.run(P([[0, 'Q0', 1]], [], { '0,7': { t: 'C', a: 'Q0' } }), { excl: 'Q0,Q1' }).errs.length);
  // trop grand : jamais annoncé complet
  const big = P([[0, '', 1]], [...Array(24)].map((_, i) => [0, 0, 'M' + i])); assert.equal(GrafCheck.run(big).complete, false);
}

/* ---- comparaison avec le moteur de simulation (PLC.scan) sur des GRAFCET tirés au hasard ---- */
{
  const atom = n => ['I0', 'I1', 'I2', '/I0', '/I1', '↑I0', '↓I1', '↑X' + rnd(n), 'X' + rnd(n), '/X' + rnd(n), '0,3s/X' + rnd(n), 'M0', '=1'][rnd(13)];
  const act = () => ['', 'Q0', 'Q1', 'S Q0', 'R Q0', 'S Q1', 'R Q1', 'S M0', 'R M0', 'Q0, S Q1'][rnd(10)];
  let conf = 0, clean = 0, scans = 0, exact = 0; const t0 = Date.now(), N = 1500;
  for (let g = 0; g < N; g++) {
    const n = 2 + rnd(4), ls = () => rnd(5) ? String(rnd(n)) : rnd(n) + ',' + rnd(n);
    const prog = P([...Array(n)].map((_, i) => [i, act(), i === 0 || !rnd(8)]), [...Array(1 + rnd(6))].map(() => [ls(), ls(), rnd(2) ? atom(n) : atom(n) + (rnd(2) ? ' . ' : ' + ') + atom(n)]));
    const r = GrafCheck.run(prog, { excl: [...Array(n)].map((_, i) => 'X' + i).join(',') + ' ; Q0,Q1', inexcl: 'I0,I2' }); assert.deepEqual(J(r.errs), []); assert.ok(r.complete);
    const pairs = new Set(r.conflicts.map(c => c.pair)), unr = new Set(r.unreachable); r.conflicts.length ? conf++ : clean++;
    for (let e = 0; e < 6; e++) {
      const c = { props: { prog }, state: {} }; PLC.init(c); const seq = 40;
      for (let k = 0; k < seq; k++) {
        const v = [rnd(2), rnd(2), rnd(2)]; if (v[0] && v[2]) v[2] = 0; for (let i = 0; i < 3; i++) c.state.force['I' + i] = !!v[i];
        PLC.scan(c, { Vd: () => null }, 0.1); scans++; const im = c.state.img, X = [...im.X].sort((a, b) => a - b);
        X.forEach(x => assert.ok(!unr.has(x), 'étape dite inaccessible mais atteinte : ' + JSON.stringify(prog.graf)));
        for (let i = 0; i < X.length; i++) for (let j = i + 1; j < X.length; j++) assert.ok(pairs.has('X' + X[i] + ' + X' + X[j]), 'X' + X[i] + '+X' + X[j] + ' manqué : ' + JSON.stringify(prog.graf));
        if (im.Q[0] && im.Q[1]) assert.ok(pairs.has('Q0 + Q1'), 'Q0+Q1 manqué : ' + JSON.stringify(prog.graf));
      }
    }
    // chemin annoncé « sûr » : rejoué dans le vrai moteur
    for (const cf of r.conflicts.filter(c => c.sure)) {
      const c = { props: { prog }, state: {} }; PLC.init(c);
      for (const p of cf.path.slice(1)) { for (let i = 0; i < 8; i++) c.state.force['I' + i] = false; for (const a of (p.why || '').split(', ').filter(Boolean)) { const [k, v] = a.split('='); c.state.force[k] = v === '1'; } PLC.scan(c, { Vd: () => null }, 0.1); assert.deepEqual([...c.state.img.X].sort((a, b) => a - b), J(p.X), JSON.stringify([prog.graf, cf])); }
      const [a, b] = cf.pair.split(' + '); assert.ok(PLC.get(c.state.img, a) && PLC.get(c.state.img, b)); exact++;
    }
  }
  console.log(`${N} GRAFCET au hasard (${conf} avec conflit, ${clean} sans), ${scans} cycles simulés, ${exact} chemins rejoués, ${Date.now() - t0} ms`);
}
console.log('Tous les tests passent.');
