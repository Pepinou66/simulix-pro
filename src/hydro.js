'use strict';
/* =====================================================================
   Calculs hydrauliques : fonctions pures, sans affichage.
   Chaque fonction rend { errs: [...] } si une saisie est impossible,
   sinon { r: {...} } avec uniquement des nombres finis.
   ===================================================================== */
const Hydro = {
  // champ vide ou texte : NaN (et non 0, qui donnerait un résultat faux sans prévenir)
  num(v) { return v == null || String(v).trim() === '' ? NaN : Number(v); },
  check(rules) { return rules.filter(([ok]) => !ok).map(([, m]) => m); },
  done(r) { return Object.values(r).every(Number.isFinite) ? { r } : { errs: ['Valeurs hors limites : résultat impossible à calculer'] }; },
  // D, d : mm ; p : bar ; q : L/min → surfaces cm², efforts daN, vitesses mm/s
  cyl(D, d, p, q) {
    const errs = this.check([[D > 0, 'Ø piston : saisir une valeur supérieure à 0'], [d > 0, 'Ø tige : saisir une valeur supérieure à 0'], [!(D > 0 && d > 0) || d < D, 'Ø tige : doit être plus petit que le Ø piston'], [p >= 0, 'Pression : saisir une valeur positive ou nulle'], [q >= 0, 'Débit : saisir une valeur positive ou nulle']]);
    if (errs.length) return { errs };
    const Ab = Math.PI * D * D / 400, Ar = Math.PI * d * d / 400, Aa = Math.PI * (D - d) * (D + d) / 400, v = S => q * 1000 / 60 / S * 10;
    return this.done({ Ab, Aa, k: Ab / Aa, Fs: p * Ab, Fr: p * Aa, vs: v(Ab), vr: v(Aa), vd: v(Ar), Fd: p * Ar, qr: q * Ab / Aa });
  },
  // cyl : cm³/tr ; n : tr/min ; eta : % ; p : bar → L/min, kW, N·m
  pump(cyl, n, eta, p) {
    const errs = this.check([[cyl > 0, 'Cylindrée : saisir une valeur supérieure à 0'], [n > 0, 'Vitesse : saisir une valeur supérieure à 0'], [eta > 0 && eta <= 100, 'Rendement global : saisir une valeur entre 0 et 100 % (0 exclu)'], [p >= 0, 'Pression : saisir une valeur positive ou nulle']]);
    if (errs.length) return { errs };
    const Q = cyl * n / 1000, P = Q * p / 600, Pm = P / (eta / 100);
    return this.done({ Q, P, Pm, C: Pm * 1000 / (n * 2 * Math.PI / 60) });
  },
  // q : L/min ; d : mm ; L : m ; nu : cSt → m/s, bar (masse volumique 870 kg/m³)
  pipe(q, d, L, nu) {
    const errs = this.check([[q > 0, 'Débit : saisir une valeur supérieure à 0'], [d > 0, 'Ø intérieur : saisir une valeur supérieure à 0'], [L >= 0, 'Longueur : saisir une valeur positive ou nulle'], [nu > 0, 'Viscosité : saisir une valeur supérieure à 0']]);
    if (errs.length) return { errs };
    const D = d / 1000, v = q / 60000 / (Math.PI * D * D / 4), Re = v * D / (nu * 1e-6), lam = Re <= 2300 ? 64 / Re : 0.316 / Math.pow(Re, 0.25);
    return this.done({ v, Re, lam, dp: lam * L / D * 870 * v * v / 2 / 1e5 });
  },
  // V : L ; dp : bar ; dT : °C (négatif = refroidissement) ; h : m
  oil(V, dp, dT, h) {
    const errs = this.check([[V >= 0, 'Volume : saisir une valeur positive ou nulle'], [dp >= 0, 'Δ pression : saisir une valeur positive ou nulle'], [Number.isFinite(dT), 'Δ température : saisir un nombre'], [h >= 0, 'Hauteur d\'huile : saisir une valeur positive ou nulle']]);
    if (errs.length) return { errs };
    return this.done({ dVp: dp * V / 10000, dVt: dT * V * 0.00075, ph: h * 0.9 * 9.81 * 1000 / 1e5 });
  }
};
