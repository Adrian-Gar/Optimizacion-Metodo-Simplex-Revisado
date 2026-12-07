"use strict";
/* Interfaz del Método Simplex Revisado.
   Todos los cálculos los hace el servidor en Python (fracciones exactas);
   aquí solo se captura el modelo y se dibujan los resultados. */

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const rango = (n) => [...Array(n).keys()];
const MAX_N = 15, MAX_M = 15;

const estado = {
  modelo: null,     // lo que se está editando
  datos: null,      // respuesta del servidor
  formato: "frac",
  paso: { primal: 0, dual: 0 },
  vistaIter: "primal",
  tab: "iter",
  timer: null,
};

// ════════════════════════════════════════════════════════════════
//  Utilidades
// ════════════════════════════════════════════════════════════════
function el(tag, attrs, ...hijos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const h of hijos.flat(Infinity)) {
    if (h == null || h === false) continue;
    e.append(h instanceof Node ? h : String(h));
  }
  return e;
}
const SVGNS = "http://www.w3.org/2000/svg";
function sv(tag, attrs, texto) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) e.setAttribute(k, v);
  if (texto != null) e.textContent = texto;
  return e;
}

function aNum(s) {
  s = String(s);
  if (s.includes("/")) { const [a, b] = s.split("/"); return Number(a) / Number(b); }
  return Number(s);
}
function fmt(s) {
  if (s == null) return "—";
  s = String(s);
  if (estado.formato === "frac") return s;
  const v = aNum(s);
  if (!isFinite(v)) return s;
  let t = v.toFixed(4);
  if (t.includes(".")) t = t.replace(/0+$/, "").replace(/\.$/, "");
  return t === "-0" ? "0" : t;
}
const fmtTexto = (t) => (estado.formato === "frac" ? t : t.replace(/-?\d+\/\d+/g, (m) => fmt(m)));
const esCero = (s) => aNum(s) === 0;
const SIMB = { "<=": "≤", ">=": "≥", "=": "=" };
const TIPO_TXT = { ">=0": "≥ 0", "<=0": "≤ 0", libre: "libre" };

// "a" o "a/b"; a y b pueden ser enteros, decimales o con exponente (igual que num() en Python)
const RE_NUM = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d{1,2})?(\/[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d{1,2})?)?$/;
function numValido(s) {
  s = String(s).trim();
  if (s === "") return true;
  if (s.length > 25 || !RE_NUM.test(s)) return false;
  if (s.includes("/") && Number(s.split("/")[1]) === 0) return false;
  return true;
}
const RE_NOMBRE = /^[A-Za-zÁÉÍÓÚáéíóúÑñ_][A-Za-z0-9ÁÉÍÓÚáéíóúÑñ_]{0,11}$/;

// Expresión algebraica: 3x1 - (1/2)x2 + x3
function expresion(coefs, nombres) {
  const partes = [];
  coefs.forEach((a, j) => {
    if (aNum(a) === 0) return;
    const neg = String(a).trim().startsWith("-");
    const mag = neg ? String(a).trim().slice(1) : String(a).trim().replace(/^\+/, "");
    let m = fmt(mag);
    const term = aNum(mag) === 1 ? nombres[j] : (m.includes("/") ? `(${m})` : m) + nombres[j];
    partes.push([neg, term]);
  });
  if (!partes.length) return "0";
  return partes.map(([neg, t], k) => (k === 0 ? (neg ? "-" : "") + t : (neg ? " - " : " + ") + t)).join("");
}

function textoModelo(mod, nombreObj) {
  const lineas = [];
  lineas.push(`${mod.tipo === "max" ? "Max" : "Min"} ${nombreObj} = ${expresion(mod.c, mod.nombres)}`);
  lineas.push("s.a.");
  mod.A.forEach((f, i) => lineas.push(`  R${i + 1}:  ${expresion(f, mod.nombres)} ${SIMB[mod.signos[i]]} ${fmt(mod.b[i])}`));
  const g = { ">=0": [], "<=0": [], libre: [] };
  mod.tipos_var.forEach((t, j) => g[t].push(mod.nombres[j]));
  const p = [];
  if (g[">=0"].length) p.push(g[">=0"].join(", ") + " ≥ 0");
  if (g["<=0"].length) p.push(g["<=0"].join(", ") + " ≤ 0");
  if (g.libre.length) p.push(g.libre.join(", ") + " libre");
  lineas.push("  " + p.join(";  "));
  return lineas.join("\n");
}

// ════════════════════════════════════════════════════════════════
//  Editor del modelo
// ════════════════════════════════════════════════════════════════
function modeloVacio(n = 2, m = 3) {
  return {
    tipo: "max", n, m,
    nombres: rango(n).map((j) => "x" + (j + 1)),
    c: Array(n).fill(""), A: rango(m).map(() => Array(n).fill("")),
    signos: Array(m).fill("<="), b: Array(m).fill(""), tipos: Array(n).fill(">=0"),
  };
}

function redimensionar(n, m) {
  const M = estado.modelo;
  n = Math.max(1, Math.min(MAX_N, n));
  m = Math.max(1, Math.min(MAX_M, m));
  const usados = new Set(M.nombres.slice(0, n));
  while (M.nombres.length < n) {
    let k = M.nombres.length + 1;
    while (usados.has("x" + k)) k++;
    M.nombres.push("x" + k); usados.add("x" + k);
  }
  M.nombres.length = n;
  const ajustar = (arr, len, val) => { while (arr.length < len) arr.push(val); arr.length = len; };
  ajustar(M.c, n, ""); ajustar(M.tipos, n, ">=0");
  ajustar(M.A, m, null);
  M.A = M.A.map((f) => { f = f ? [...f] : []; ajustar(f, n, ""); return f; });
  ajustar(M.signos, m, "<="); ajustar(M.b, m, "");
  M.n = n; M.m = m;
  pintarEditor();
}

function inputNum(valor, setter, etiqueta) {
  const i = el("input", { type: "text", inputmode: "decimal", placeholder: "0", value: valor, "aria-label": etiqueta, autocomplete: "off" });
  if (!numValido(valor)) i.classList.add("mal");
  i.addEventListener("input", () => {
    setter(i.value);
    i.classList.toggle("mal", !numValido(i.value));
    cambioModelo();
  });
  return i;
}

function selector(opciones, valor, setter, etiqueta) {
  const s = el("select", { "aria-label": etiqueta }, opciones.map(([txt, v]) => el("option", { value: v }, txt)));
  s.value = valor;
  s.addEventListener("change", () => { setter(s.value); cambioModelo(); });
  return s;
}

function pintarEditor() {
  const M = estado.modelo;
  $("#cnt-n").textContent = M.n;
  $("#cnt-m").textContent = M.m;
  $$("#tipo button").forEach((b) => b.classList.toggle("activo", b.dataset.v === M.tipo));

  const t = $("#grid");
  t.replaceChildren();
  // encabezado: nombres de las variables (editables)
  t.append(el("tr", {},
    el("th", {}, ""),
    M.nombres.map((nm, j) => {
      const i = el("input", { type: "text", value: nm, class: "nombre", "aria-label": `Nombre de la variable ${j + 1}`, maxlength: 12 });
      if (!RE_NOMBRE.test(nm)) i.classList.add("mal");
      i.addEventListener("input", () => { M.nombres[j] = i.value.trim(); i.classList.toggle("mal", !RE_NOMBRE.test(M.nombres[j])); cambioModelo(); });
      return el("th", {}, i);
    }),
    el("th", {}, ""), el("th", {}, "Lado der."), el("th", {}, "")));
  // función objetivo
  t.append(el("tr", { class: "fila-z" },
    el("th", { class: "etq" }, (M.tipo === "max" ? "Max" : "Min") + " Z ="),
    M.c.map((v, j) => el("td", {}, inputNum(v, (x) => (M.c[j] = x), `Coeficiente de ${M.nombres[j]} en Z`))),
    el("td"), el("td"), el("td")));
  // restricciones
  M.A.forEach((fila, i) => {
    t.append(el("tr", {},
      el("th", { class: "etq" }, `R${i + 1}`),
      fila.map((v, j) => el("td", {}, inputNum(v, (x) => (M.A[i][j] = x), `R${i + 1}, coeficiente de ${M.nombres[j]}`))),
      el("td", {}, selector([["≤", "<="], ["≥", ">="], ["=", "="]], M.signos[i], (x) => (M.signos[i] = x), `Signo de R${i + 1}`)),
      el("td", {}, inputNum(M.b[i], (x) => (M.b[i] = x), `Lado derecho de R${i + 1}`)),
      el("td", {}, M.m > 1 ? el("button", {
        class: "borrar-fila", title: `Eliminar R${i + 1}`,
        onclick: () => { M.A.splice(i, 1); M.signos.splice(i, 1); M.b.splice(i, 1); M.m--; pintarEditor(); cambioModelo(); },
      }, "×") : "")));
  });
  // signo de las variables
  t.append(el("tr", { class: "fila-signo" },
    el("th", { class: "etq" }, "Signo"),
    M.tipos.map((tp, j) => el("td", {}, selector([["≥ 0", ">=0"], ["≤ 0", "<=0"], ["libre", "libre"]], tp, (x) => (M.tipos[j] = x), `Signo de ${M.nombres[j]}`))),
    el("td"), el("td"), el("td")));
  pintarPreview();
}

function modeloParaEnviar() {
  const M = estado.modelo;
  const v = (s) => (String(s).trim() === "" ? "0" : String(s).trim());
  return {
    tipo: M.tipo, c: M.c.map(v), A: M.A.map((f) => f.map(v)), signos: [...M.signos], b: M.b.map(v),
    tipos_var: [...M.tipos], nombres: M.nombres.map((s) => s.trim()),
  };
}

function pintarPreview() {
  const M = estado.modelo;
  const p = $("#preview");
  const malos = M.c.some((x) => !numValido(x)) || M.A.flat().some((x) => !numValido(x)) || M.b.some((x) => !numValido(x));
  if (malos) {
    p.replaceChildren(el("span", { class: "malo" }, "Hay celdas con valores no válidos (marcadas en rojo)."));
    return;
  }
  const mod = modeloParaEnviar();
  p.textContent = textoModelo({ ...mod }, "Z");
}

function validarCliente() {
  const M = estado.modelo;
  for (let j = 0; j < M.n; j++) {
    if (!RE_NOMBRE.test(M.nombres[j])) return `El nombre de la variable ${j + 1} ("${M.nombres[j]}") no es válido: usa letras y números, empezando con letra.`;
    if (/^[seaSEA]\d+$/.test(M.nombres[j])) return `El nombre "${M.nombres[j]}" está reservado (s = holgura, e = exceso, a = artificial).`;
  }
  if (new Set(M.nombres).size !== M.n) return "Hay nombres de variables repetidos.";
  if (M.c.some((x) => !numValido(x))) return "La función objetivo tiene valores no válidos.";
  for (let i = 0; i < M.m; i++) {
    if (M.A[i].some((x) => !numValido(x)) || !numValido(M.b[i])) return `La restricción R${i + 1} tiene valores no válidos.`;
  }
  return null;
}

function cambioModelo() {
  pintarPreview();
  try { localStorage.setItem("simplex-modelo", JSON.stringify(estado.modelo)); } catch (_) { /* sin almacenamiento */ }
  if (estado.datos) $("#aviso-sucio").hidden = false;
}

function cargarModeloServidor(m) {
  estado.modelo = {
    tipo: m.tipo, n: m.n, m: m.m, nombres: [...m.nombres], c: [...m.c],
    A: m.A.map((f) => [...f]), signos: [...m.signos], b: [...m.b], tipos: [...m.tipos_var],
  };
  pintarEditor();
  cambioModelo();
}

function mostrarError(msg) {
  const e = $("#error");
  e.textContent = "⚠ " + msg;
  e.hidden = false;
  e.scrollIntoView({ block: "center", behavior: "smooth" });
}
const ocultarError = () => ($("#error").hidden = true);

async function post(url, cuerpo) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
  return r.json();
}

async function resolver(modo) {
  const err = validarCliente();
  if (err) return mostrarError(err);
  ocultarError();
  const botones = [$("#btn-pasos"), $("#btn-directo")];
  botones.forEach((b) => (b.disabled = true));
  try {
    const d = await post("/api/resolver", { modelo: modeloParaEnviar() });
    if (!d.ok) return mostrarError(d.error);
    estado.datos = d;
    estado.paso = { primal: modo === "pasos" ? 0 : d.iter.length - 1, dual: 0 };
    estado.vistaIter = "primal";
    pararReproduccion();
    $("#resultados").hidden = false;
    $("#aviso-sucio").hidden = true;
    pintarResultados();
    abrirTab(modo === "pasos" ? "iter" : "resultado");
    $("#resultados").scrollIntoView({ behavior: "smooth" });
  } catch (e) {
    mostrarError("No se pudo conectar con el servidor. Revisa que siga abierta la terminal con «python app.py».");
  } finally {
    botones.forEach((b) => (b.disabled = false));
  }
}

// ════════════════════════════════════════════════════════════════
//  Componentes visuales
// ════════════════════════════════════════════════════════════════
function matriz(M, op = {}) {
  const { cols, filas, claseCol, filaMarcada, colMarcada, colRoja, pivote } = op;
  if (!M.length || !M[0].length) return el("span", { class: "nota" }, "(vacía)");
  const k = M[0].length;
  const textos = M.map((f) => f.map(fmt));
  const w = Math.max(3, ...textos.flat().map((s) => s.length), ...(cols || []).map((s) => s.length)) + 2;
  const plantilla = `grid-template-columns: repeat(${k}, ${w}ch)`;
  const der = el("div", {});
  if (cols) {
    der.append(el("div", { class: "mat-cab", style: plantilla },
      cols.map((c, j) => el("span", { class: (claseCol ? claseCol[j] : "") + (j === colMarcada ? " col-marcada" : "") + (j === colRoja ? " cab-roja" : "") }, c))));
  }
  const cuerpo = el("div", { class: "mat-cuerpo", style: plantilla });
  textos.forEach((f, i) => f.forEach((s, j) => {
    let cl = "";
    if (i === filaMarcada) cl += " fila-marcada";
    if (j === colMarcada) cl += " col-marcada";
    if (j === colRoja) cl += " fila-marcada";
    if (pivote && pivote[0] === i && pivote[1] === j) cl += " pivote";
    cuerpo.append(el("span", { class: cl.trim() }, s));
  }));
  der.append(cuerpo);
  const raiz = el("div", { class: "mat" });
  if (filas) raiz.append(el("div", { class: "mat-etq" }, filas.map((r) => el("span", {}, r))));
  raiz.append(der);
  return raiz;
}
const vector = (v, etiquetas, op = {}) => matriz([v], { cols: etiquetas, ...op });

function caja(span, titulo, formula, ...contenido) {
  return el("div", { class: `caja ${span}` },
    el("h3", {}, el("span", {}, titulo), formula ? el("span", { class: "formula" }, formula) : null),
    contenido);
}

// ════════════════════════════════════════════════════════════════
//  Gráfica (modelos de 2 variables)
// ════════════════════════════════════════════════════════════════
const COLORES = ["#2563eb", "#9333ea", "#db2777", "#ca8a04", "#0891b2", "#4d7c0f", "#c2410c", "#475569"];

function recortar(poli, h) {
  const out = [];
  const val = (p) => h.a[0] * p[0] + h.a[1] * p[1] - h.b;
  const tol = 1e-9 * (1 + Math.abs(h.b));
  for (let i = 0; i < poli.length; i++) {
    const P = poli[i], Q = poli[(i + 1) % poli.length];
    const vp = val(P), vq = val(Q), inP = vp <= tol, inQ = vq <= tol;
    if (inP) out.push(P);
    if (inP !== inQ) { const t = vp / (vp - vq); out.push([P[0] + t * (Q[0] - P[0]), P[1] + t * (Q[1] - P[1])]); }
  }
  return out;
}

function marcas(a, b, n = 6) {
  const paso0 = (b - a) / n;
  if (!(paso0 > 0) || !isFinite(paso0)) return [];
  const p = Math.pow(10, Math.floor(Math.log10(paso0)));
  const k = [1, 2, 5, 10].find((f) => f * p >= paso0) * p;
  const r = [];
  for (let v = Math.ceil(a / k) * k; v <= b + 1e-9 && r.length < 40; v += k) r.push(+v.toFixed(10));
  return r;
}

function grafica(mod, lista, actual) {
  const A = mod.A.map((f) => f.map(aNum)), b = mod.b.map(aNum), c = mod.c.map(aNum);
  const hp = [];
  mod.signos.forEach((s, i) => {
    if (s !== ">=") hp.push({ a: A[i], b: b[i] });
    if (s !== "<=") hp.push({ a: [-A[i][0], -A[i][1]], b: -b[i] });
  });
  mod.tipos_var.forEach((t, j) => {
    const e = [0, 0];
    if (t === ">=0") { e[j] = -1; hp.push({ a: e, b: 0 }); }
    if (t === "<=0") { e[j] = 1; hp.push({ a: e, b: 0 }); }
  });
  const factible = (p) => hp.every((h) => h.a[0] * p[0] + h.a[1] * p[1] <= h.b + 1e-7 * (1 + Math.abs(h.b)));
  const pts = [[0, 0]];
  for (let i = 0; i < hp.length; i++) for (let j = i + 1; j < hp.length; j++) {
    const [a, b1] = [hp[i].a, hp[i].b], [cc, b2] = [hp[j].a, hp[j].b];
    const det = a[0] * cc[1] - a[1] * cc[0];
    if (Math.abs(det) < 1e-12) continue;
    const p = [(b1 * cc[1] - a[1] * b2) / det, (a[0] * b2 - b1 * cc[0]) / det];
    if (factible(p)) pts.push(p);
  }
  const pasos = lista.slice(0, actual + 1).map((r) => ({ p: r.x.map(aNum), fase: r.fase, it: r.it }));
  pasos.forEach((s) => pts.push(s.p));
  const finitos = pts.filter((p) => isFinite(p[0]) && isFinite(p[1]));
  let xs = finitos.map((p) => p[0]), ys = finitos.map((p) => p[1]);
  let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const span = Math.max(x1 - x0, y1 - y0, 1);
  const pad = span * 0.22;
  x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
  if (mod.tipos_var[0] === ">=0") x0 = Math.max(x0, -span * 0.07);
  if (mod.tipos_var[1] === ">=0") y0 = Math.max(y0, -span * 0.07);
  if (mod.tipos_var[0] === "<=0") x1 = Math.min(x1, span * 0.07);
  if (mod.tipos_var[1] === "<=0") y1 = Math.min(y1, span * 0.07);

  const W = 560, H = 430, m = { l: 46, r: 18, t: 14, b: 38 };
  const sx = (x) => m.l + ((x - x0) / (x1 - x0)) * (W - m.l - m.r);
  const sy = (y) => H - m.b - ((y - y0) / (y1 - y0)) * (H - m.t - m.b);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Gráfica de la región factible" });
  const idClip = "clip" + Math.random().toString(36).slice(2);
  const defs = sv("defs");
  const cp = sv("clipPath", { id: idClip });
  cp.append(sv("rect", { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b }));
  defs.append(cp);
  const flecha = sv("marker", { id: idClip + "f", viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" });
  flecha.append(sv("path", { d: "M0,0 L10,5 L0,10 z", fill: "#0f766e" }));
  defs.append(flecha);
  const flecha1 = sv("marker", { id: idClip + "g", viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" });
  flecha1.append(sv("path", { d: "M0,0 L10,5 L0,10 z", fill: "#ea580c" }));
  defs.append(flecha1);
  svg.append(defs);

  // rejilla y ejes
  const g = sv("g", { "clip-path": `url(#${idClip})` });
  marcas(x0, x1).forEach((v) => {
    svg.append(sv("line", { x1: sx(v), x2: sx(v), y1: m.t, y2: H - m.b, stroke: "#eef0f4" }));
    svg.append(sv("text", { x: sx(v), y: H - m.b + 16, "text-anchor": "middle", "font-size": 11, fill: "#5b6478" }, +v.toPrecision(6)));
  });
  marcas(y0, y1).forEach((v) => {
    svg.append(sv("line", { x1: m.l, x2: W - m.r, y1: sy(v), y2: sy(v), stroke: "#eef0f4" }));
    svg.append(sv("text", { x: m.l - 6, y: sy(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#5b6478" }, +v.toPrecision(6)));
  });
  if (x0 <= 0 && x1 >= 0) g.append(sv("line", { x1: sx(0), x2: sx(0), y1: m.t, y2: H - m.b, stroke: "#182033", "stroke-width": 1.3 }));
  if (y0 <= 0 && y1 >= 0) g.append(sv("line", { x1: m.l, x2: W - m.r, y1: sy(0), y2: sy(0), stroke: "#182033", "stroke-width": 1.3 }));
  svg.append(sv("text", { x: W - m.r, y: H - 6, "text-anchor": "end", "font-size": 13, "font-weight": 700, fill: "#182033" }, mod.nombres[0]));
  svg.append(sv("text", { x: 6, y: m.t + 10, "font-size": 13, "font-weight": 700, fill: "#182033" }, mod.nombres[1]));

  // región factible
  let poli = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  hp.forEach((h) => { if (poli.length) poli = recortar(poli, h); });
  const hayRegion = poli.length >= 2;
  if (hayRegion) {
    // área en píxeles: si es casi 0, la región es un segmento o un punto (restricciones =)
    let area = 0;
    const px = poli.map((p) => [sx(p[0]), sy(p[1])]);
    for (let i = 0; i < px.length; i++) { const [a1, b1] = px[i], [a2, b2] = px[(i + 1) % px.length]; area += a1 * b2 - a2 * b1; }
    const delgada = Math.abs(area) / 2 < 30;
    g.append(sv("polygon", {
      points: px.map((p) => p.join(",")).join(" "),
      fill: "rgba(20,184,166,.18)", stroke: delgada ? "rgba(20,184,166,.75)" : "rgba(15,118,110,.55)",
      "stroke-width": delgada ? 9 : 2, "stroke-linejoin": "round", "stroke-linecap": "round",
    }));
  }

  // rectas de las restricciones
  A.forEach((a, i) => {
    if (Math.abs(a[0]) < 1e-15 && Math.abs(a[1]) < 1e-15) return;
    const col = COLORES[i % COLORES.length];
    let P, Q;
    if (Math.abs(a[1]) > Math.abs(a[0])) {
      const X0 = x0 - (x1 - x0), X1 = x1 + (x1 - x0);
      P = [X0, (b[i] - a[0] * X0) / a[1]]; Q = [X1, (b[i] - a[0] * X1) / a[1]];
    } else {
      const Y0 = y0 - (y1 - y0), Y1 = y1 + (y1 - y0);
      P = [(b[i] - a[1] * Y0) / a[0], Y0]; Q = [(b[i] - a[1] * Y1) / a[0], Y1];
    }
    g.append(sv("line", {
      x1: sx(P[0]), y1: sy(P[1]), x2: sx(Q[0]), y2: sy(Q[1]), stroke: col, "stroke-width": 1.8
    }));
    // etiqueta en un punto visible de la recta
    const dentro = [];
    for (let t = 0; t <= 1.0001; t += 0.01) {
      const x = P[0] + t * (Q[0] - P[0]), y = P[1] + t * (Q[1] - P[1]);
      if (x > x0 + (x1 - x0) * 0.04 && x < x1 - (x1 - x0) * 0.08 && y > y0 + (y1 - y0) * 0.06 && y < y1 - (y1 - y0) * 0.04) dentro.push([x, y]);
    }
    if (dentro.length) {
      const q = dentro[Math.floor(dentro.length * (0.12 + 0.1 * (i % 4)))] || dentro[0];
      g.append(sv("text", { x: sx(q[0]) + 5, y: sy(q[1]) - 5, "font-size": 12, "font-weight": 700, fill: col }, `R${i + 1}`));
    }
  });

  // recta de la función objetivo que pasa por el punto actual
  const cur = pasos[pasos.length - 1];
  if (cur && (Math.abs(c[0]) > 1e-15 || Math.abs(c[1]) > 1e-15)) {
    const zc = c[0] * cur.p[0] + c[1] * cur.p[1];
    let P, Q;
    if (Math.abs(c[1]) > Math.abs(c[0])) {
      const X0 = x0 - (x1 - x0), X1 = x1 + (x1 - x0);
      P = [X0, (zc - c[0] * X0) / c[1]]; Q = [X1, (zc - c[0] * X1) / c[1]];
    } else {
      const Y0 = y0 - (y1 - y0), Y1 = y1 + (y1 - y0);
      P = [(zc - c[1] * Y0) / c[0], Y0]; Q = [(zc - c[1] * Y1) / c[0], Y1];
    }
    g.append(sv("line", { x1: sx(P[0]), y1: sy(P[1]), x2: sx(Q[0]), y2: sy(Q[1]), stroke: "#f59e0b", "stroke-width": 2, "stroke-dasharray": "7 5" }));
  }

  // camino del simplex
  for (let k = 1; k < pasos.length; k++) {
    const A1 = pasos[k - 1].p, B1 = pasos[k].p;
    if (Math.hypot(A1[0] - B1[0], A1[1] - B1[1]) < 1e-12) continue;
    const f1 = pasos[k].fase === "FASE 1";
    g.append(sv("line", {
      x1: sx(A1[0]), y1: sy(A1[1]), x2: sx(B1[0]), y2: sy(B1[1]),
      stroke: f1 ? "#ea580c" : "#0f766e", "stroke-width": 3, "marker-end": `url(#${idClip}${f1 ? "g" : "f"})`,
      "stroke-dasharray": f1 ? "6 4" : null,
    }));
  }
  pasos.forEach((s, k) => {
    const ultimo = k === pasos.length - 1;
    const col = s.fase === "FASE 1" ? "#ea580c" : "#0f766e";
    if (ultimo) g.append(sv("circle", { cx: sx(s.p[0]), cy: sy(s.p[1]), r: 9, fill: col, class: "punto-pulso" }));
    const pt = sv("circle", { cx: sx(s.p[0]), cy: sy(s.p[1]), r: ultimo ? 7 : 4.5, fill: ultimo ? col : "#fff", stroke: col, "stroke-width": 2.5 });
    pt.append(sv("title", {}, `${s.fase === "FASE 1" ? "Fase 1" : "Fase 2"}, iteración ${s.it}: (${s.p.map((v) => +v.toFixed(4)).join(", ")})`));
    g.append(pt);
  });
  svg.append(g);
  svg.append(sv("rect", { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: "none", stroke: "#dfe3eb" }));
  if (!hayRegion) svg.append(sv("text", { x: W / 2, y: m.t + 24, "text-anchor": "middle", "font-size": 14, fill: "#dc2626", "font-weight": 700 }, "La región factible está vacía"));

  const ley = el("div", { class: "leyenda" },
    el("span", {}, el("i", { style: "background:rgba(20,184,166,.35)" }), "Región factible"),
    el("span", {}, el("i", { style: "background:#0f766e" }), "Camino del simplex (fase 2)"),
    lista.some((r) => r.fase === "FASE 1") ? el("span", {}, el("i", { style: "background:#ea580c" }), "Fase 1") : null,
    el("span", {}, el("i", { style: "background:#f59e0b" }), "Recta de Z por el punto actual"));
  const p = cur ? cur.p : null;
  return el("div", { class: "grafica" }, svg, ley,
    p ? el("div", { class: "nota" }, `Punto actual: (${mod.nombres[0]}, ${mod.nombres[1]}) = (${fmt(lista[actual].x[0])}, ${fmt(lista[actual].x[1])})`) : null);
}

// ════════════════════════════════════════════════════════════════
//  Pestañas de resultados
// ════════════════════════════════════════════════════════════════
function abrirTab(t) {
  estado.tab = t;
  $$("#tabs button").forEach((b) => b.classList.toggle("activo", b.dataset.tab === t));
  $$(".panel").forEach((p) => p.classList.toggle("activo", p.id === "panel-" + t));
  if (t !== "iter") pararReproduccion();
}

function pintarResultados() {
  const d = estado.datos;
  if (!d) return;
  $("#panel-estandar").replaceChildren(panelEstandar(d.primal, d.fe, "Z"));
  pintarIteraciones();
  $("#panel-resultado").replaceChildren(panelResultado(d.res, d.primal, d.iter, "Z", "PRIMAL"));
  $("#panel-dual").replaceChildren(panelDual(d));
  $("#panel-holguras").replaceChildren(panelHolguras(d));
  $("#panel-interp").replaceChildren(panelInterpretacion(d));
}

// ── ① Forma estándar ──
function panelEstandar(mod, fe, nombreObj) {
  const claseCol = fe.clase.map((c) => "cl-" + c);
  const idx = fe.clase.map((c, j) => j).filter((j) => fe.clase[j] !== "artificial");
  const obj = expresion(idx.map((j) => fe.c[j]), idx.map((j) => fe.nombres[j]));
  const reglas = [
    "Restricción ≤ : se suma una variable de holgura s ≥ 0",
    "Restricción ≥ : se resta una variable de exceso e ≥ 0 y se suma una artificial a ≥ 0",
    "Restricción = : se suma una variable artificial a ≥ 0",
  ];
  return el("div", { class: "rejilla" },
    caja("c5", "Modelo original", null, el("div", { class: "modelo-texto" }, textoModelo(mod, nombreObj))),
    caja("c7", "Transformaciones", null,
      el("ul", { class: "lista-avisos" },
        fe.min_a_max ? el("li", {}, `Min ${nombreObj} se convierte en Max ${nombreObj}' = −${nombreObj} (el algoritmo siempre maximiza).`) : null,
        fe.notas.map((n) => el("li", {}, n)),
        reglas.map((r) => el("li", {}, r))),
      fe.clase.includes("artificial")
        ? el("div", { class: "alerta info" }, "Hay variables artificiales → primero se ejecuta la FASE 1 (minimizar la suma de artificiales) para encontrar una solución factible.")
        : el("div", { class: "alerta ok" }, "No hay artificiales: la base inicial son las holguras y se empieza directo en la FASE 2.")),
    caja("c12", "Forma estándar", null,
      el("div", { class: "modelo-texto" }, `Max ${nombreObj}${fe.min_a_max ? "'" : ""} = ${obj}`),
      el("div", { style: "margin-top:12px" }, el("b", {}, "A · x = b"), "   (cada columna es una variable)"),
      el("div", { style: "display:flex; gap:28px; flex-wrap:wrap; align-items:flex-end; margin-top:6px" },
        matriz(fe.A, { cols: fe.nombres, filas: fe.A.map((_, i) => "R" + (i + 1)), claseCol }),
        el("div", {}, el("div", { class: "nota" }, "b"), matriz(fe.b.map((v) => [v])))),
      el("div", { class: "leyenda-cols" },
        el("span", { class: "cl-dec" }, "■ decisión"), el("span", { class: "cl-holgura" }, "■ holgura (s)"),
        el("span", { class: "cl-exceso" }, "■ exceso (e)"), el("span", { class: "cl-artificial" }, "■ artificial (a)")),
      el("div", { style: "margin-top:12px" }, "Base inicial: ",
        el("span", { class: "chips", style: "display:inline-flex" }, fe.base0.map((v) => el("span", { class: "chip" }, v))),
        el("span", { class: "nota" }, "   →  B = I,  B⁻¹ = I"))));
}

// ── ② Iteraciones ──
function pararReproduccion() {
  if (estado.timer) { clearInterval(estado.timer); estado.timer = null; }
}

function irPaso(k) {
  const lista = estado.vistaIter === "primal" ? estado.datos.iter : estado.datos.iter_dual;
  estado.paso[estado.vistaIter] = Math.max(0, Math.min(lista.length - 1, k));
  pintarIteraciones();
}

function pintarIteraciones() {
  const d = estado.datos;
  const cual = estado.vistaIter;
  const lista = cual === "primal" ? d.iter : d.iter_dual;
  const mod = cual === "primal" ? d.primal : d.dual;
  const nombreObj = cual === "primal" ? "Z" : "W";
  const idx = Math.max(0, Math.min(lista.length - 1, estado.paso[cual]));
  const rec = lista[idx];
  const panel = $("#panel-iter");

  const selectorModelo = el("div", { class: "seg" },
    el("button", { class: cual === "primal" ? "activo" : "", onclick: () => { estado.vistaIter = "primal"; pararReproduccion(); pintarIteraciones(); } }, "Primal"),
    el("button", { class: cual === "dual" ? "activo" : "", onclick: () => { estado.vistaIter = "dual"; pararReproduccion(); pintarIteraciones(); } }, "Dual"));

  if (!rec) { panel.replaceChildren(selectorModelo, el("p", {}, "Sin iteraciones.")); return; }
  const f1 = rec.fase === "FASE 1";
  const slider = el("input", { type: "range", min: 0, max: lista.length - 1, value: idx, "aria-label": "Iteración" });
  slider.addEventListener("input", () => { pararReproduccion(); irPaso(+slider.value); });
  const controles = el("div", { class: "controles-iter" },
    el("button", { title: "Primera iteración (Inicio)", onclick: () => { pararReproduccion(); irPaso(0); } }, "⏮"),
    el("button", { title: "Anterior (←)", onclick: () => { pararReproduccion(); irPaso(idx - 1); } }, "◀"),
    slider,
    el("button", { title: "Siguiente (→)", onclick: () => { pararReproduccion(); irPaso(idx + 1); } }, "▶"),
    el("button", { title: "Resultado final (Fin)", onclick: () => { pararReproduccion(); irPaso(lista.length - 1); } }, "⏭"),
    el("button", {
      class: "reproducir", onclick: () => {
        if (estado.timer) { pararReproduccion(); pintarIteraciones(); return; }
        if (idx >= lista.length - 1) irPaso(0);
        estado.timer = setInterval(() => {
          const L = estado.vistaIter === "primal" ? estado.datos.iter : estado.datos.iter_dual;
          if (estado.paso[estado.vistaIter] >= L.length - 1) { pararReproduccion(); pintarIteraciones(); return; }
          irPaso(estado.paso[estado.vistaIter] + 1);
        }, 1600);
        pintarIteraciones();
      },
    }, estado.timer ? "⏸ Pausa" : "⏵ Reproducir"));

  const cab = el("div", { class: "visor-cab" },
    el("div", { style: "display:flex; gap:12px; align-items:center; flex-wrap:wrap" }, selectorModelo,
      el("span", { class: "paso-actual" },
        el("span", { class: "fase-badge " + (f1 ? "f1" : "f2") }, f1 ? "FASE 1" : "FASE 2"), "  Iteración " + rec.it,
        el("small", {}, `  (paso ${idx + 1} de ${lista.length})`))),
    controles);

  // chips de todos los pasos con su valor objetivo
  const chips = el("div", { class: "chips-pasos" });
  let faseAnt = null;
  lista.forEach((r, k) => {
    if (r.fase !== faseAnt) {
      chips.append(el("span", { class: "separador-fase" }, r.fase === "FASE 1" ? "Fase 1 (Σ artificiales):" : `Fase 2 (${nombreObj}):`));
      faseAnt = r.fase;
    }
    if (r.omitidas) chips.append(el("span", { class: "separador-fase" }, `… ${r.omitidas} omitidas …`));
    chips.append(el("button", {
      class: "chip-paso " + (r.fase === "FASE 1" ? "f1" : "f2") + (k === idx ? " activo" : ""),
      onclick: () => { pararReproduccion(); irPaso(k); },
    }, "it " + r.it, el("span", { class: "val" }, "· " + fmt(r.z))));
  });

  // banner de decisión
  const etiquetaObj = f1 ? "W = Σ artificiales" : nombreObj;
  let decision;
  if (rec.estado === "continua") {
    decision = el("div", { class: "decision continua" },
      el("div", { class: "mov" },
        el("span", {}, "Entra"), el("span", { class: "pill entra" }, rec.entra),
        el("span", {}, "Sale"), el("span", { class: "pill sale" }, rec.sale),
        el("span", {}, "Pivote"), el("span", { class: "pill pivote" }, fmt(rec.pivote)),
        rec.regla === "Bland" ? el("span", { class: "pill neutro", title: "Se usa la regla de Bland (menor índice) para evitar ciclaje" }, "regla de Bland") : null),
      el("div", { class: "valor-obj" }, el("small", {}, etiquetaObj + " = "), fmt(rec.z)));
  } else if (rec.estado === "optimo") {
    let txt;
    if (f1) txt = esCero(rec.z) ? "✔ Fin de la Fase 1: Σ artificiales = 0 → el modelo es FACTIBLE. Sigue la Fase 2."
      : "✘ Fin de la Fase 1: Σ artificiales > 0 → el modelo es INFACTIBLE.";
    else txt = "✔ Todos los z_j − c_j ≥ 0 → la solución es ÓPTIMA.";
    decision = el("div", { class: "decision " + (f1 && !esCero(rec.z) ? "malo" : "optimo") },
      el("b", {}, txt), el("div", { class: "valor-obj" }, el("small", {}, etiquetaObj + " = "), fmt(rec.z)));
  } else {
    decision = el("div", { class: "decision malo" },
      el("b", {}, `✘ Entra ${rec.entra}, pero ningún α_i es positivo → la variable crece sin límite: NO ACOTADO.`),
      el("div", { class: "valor-obj" }, el("small", {}, etiquetaObj + " = "), fmt(rec.z)));
  }

  const avisoCiclaje = rec.ciclaje
    ? el("div", { class: "alerta aviso", style: "margin:0 0 12px" }, "⚠ CICLAJE DETECTADO: esta base ya había aparecido en una iteración anterior (pivotes degenerados). A partir de aquí se usa la regla de Bland (entra y sale la variable de menor índice), que garantiza que el simplex termine.")
    : null;
  const avisoOmitidas = rec.omitidas
    ? el("div", { class: "alerta aviso", style: "margin:0 0 12px" }, `Este modelo necesitó demasiadas iteraciones para mostrarlas todas: se omitieron las ${rec.omitidas} iteraciones anteriores a esta (sí se calcularon). B⁻¹ viene de multiplicar todas las matrices E intermedias.`)
    : null;
  const r = rec.fila_pivote;
  // tabla de la base
  const tablaBase = el("table", { class: "tabla" },
    el("tr", {}, el("th", {}, "Var. básica"), el("th", {}, "C_B"), el("th", {}, "X_B = B⁻¹b")),
    rec.base.map((v, i) => el("tr", { class: i === r ? "sale" : "" },
      el("td", {}, el("b", {}, v), i === r ? el("span", { class: "pill sale", style: "margin-left:8px; font-size:11px" }, "sale") : null),
      el("td", { class: "n" }, fmt(rec.cB[i])), el("td", { class: "n" }, fmt(rec.XB[i])))));

  const costos = rec.red.length
    ? el("div", { class: "costos" }, rec.red.map(([nm, v]) => el("div", {
      class: "costo" + (nm === rec.entra ? " entra" : aNum(v) < 0 ? " neg" : ""),
    }, el("span", { class: "nm" }, nm), el("span", { class: "v" }, fmt(v)))))
    : el("p", { class: "nota" }, "No hay variables no básicas candidatas.");

  const tarjetas = [
    caja("c4", "Base actual", null, tablaBase,
      el("div", { class: "nota" }, `${etiquetaObj} = C_B · X_B = `, el("b", {}, fmt(rec.z)))),
    caja("c4", "B", "columnas de A de la base", matriz(rec.B, { cols: rec.base, colRoja: r }),
      rec.E ? el("div", { class: "nota" }, `La columna de ${rec.sale} (la que sale) se reemplazará por la de ${rec.entra}.`) : null),
    caja("c4", "B⁻¹", "inversa de la base", matriz(rec.B_inv, { filaMarcada: r }),
      el("div", { class: "nota" }, idx === 0 ? "Base inicial: B = I, por lo tanto B⁻¹ = I." : "Se obtuvo como E · B⁻¹ de la iteración anterior.")),
    caja("c6", "Precios simplex π", "π = C_B · B⁻¹", vector(rec.pi, rec.pi.map((_, i) => "R" + (i + 1)))),
    caja("c6", "Costos reducidos", "z_j − c_j = π·a_j − c_j", costos,
      el("div", { class: "nota" }, rec.estado === "continua" || rec.estado === "no_acotado"
        ? `Se elige el más negativo → entra ${rec.entra}.` : "Ninguno es negativo → óptimo.")),
  ];
  if (rec.alfa) {
    const tablaRazon = el("table", { class: "tabla" },
      el("tr", {}, el("th", {}, "Básica"), el("th", {}, "X_B"), el("th", {}, "α"), el("th", {}, "X_B / α")),
      rec.razones.map(([v, xb, a, raz], i) => el("tr", { class: i === r ? "sale" : raz == null ? "gris" : "" },
        el("td", {}, el("b", {}, v)), el("td", { class: "n" }, fmt(xb)), el("td", { class: "n" }, fmt(a)),
        el("td", { class: "n" }, raz == null ? "— (α ≤ 0)" : fmt(raz), i === r ? "  ← mínima" : ""))));
    tarjetas.push(caja(rec.E ? "c7" : "c12", `Columna entrante y razón mínima`, `α = B⁻¹ · a_${rec.entra}`, tablaRazon,
      el("div", { class: "nota" }, rec.E ? `Sale ${rec.sale} (menor cociente con α > 0).` : "Ningún α > 0: no hay restricción que limite el crecimiento.")));
  }
  if (rec.E) {
    tarjetas.push(caja("c5", "Matriz elemental E", "B⁻¹ nueva = E · B⁻¹",
      matriz(rec.E, { colMarcada: r, pivote: [r, r] }),
      el("div", { class: "nota" }, `Es la identidad con la columna ${r + 1} cambiada: 1/α_r en el pivote y −α_i/α_r en las demás filas.`)));
  }
  if (mod.n === 2) {
    const fase2 = lista;
    tarjetas.push(caja("c7", "Gráfica: región factible y recorrido del simplex", null, grafica(mod, fase2, idx)));
    tarjetas.push(caja("c5", "Valores de las variables en este paso", null,
      el("div", { class: "vars" }, mod.nombres.map((nm, j) => el("div", { class: "var-card" + (esCero(rec.x[j]) ? " cero" : "") },
        el("div", { class: "nm" }, nm), el("div", { class: "v" }, fmt(rec.x[j]))))),
      el("div", { class: "nota" }, "Cada iteración del simplex corresponde a un vértice (solución básica). En la fase 1 el punto puede estar fuera de la región porque las artificiales todavía son positivas.")));
  } else {
    tarjetas.push(caja("c12", "Valores de las variables originales en este paso", null,
      el("div", { class: "vars" }, mod.nombres.map((nm, j) => el("div", { class: "var-card" + (esCero(rec.x[j]) ? " cero" : "") },
        el("div", { class: "nm" }, nm), el("div", { class: "v" }, fmt(rec.x[j])))))));
  }

  panel.replaceChildren(...[cab, chips, avisoCiclaje, avisoOmitidas, decision].filter(Boolean), el("div", { class: "rejilla", style: "margin-top:14px" }, tarjetas),
    el("p", { class: "nota" }, "Atajos: ← → para moverte entre iteraciones, Inicio / Fin para ir al principio o al final."));
}

// ── ③ Resultado ──
function panelResultado(res, mod, lista, nombreObj, que) {
  const cont = el("div", { class: "rejilla" });
  if (res.estado === "infactible") {
    cont.append(el("div", { class: "banner malo c12" },
      el("div", {}, el("h2", {}, `El modelo ${que} es INFACTIBLE`),
        el("p", {}, `Al terminar la Fase 1 la suma de artificiales es W = ${fmt(res.W)} > 0: ningún punto cumple todas las restricciones.`))));
  } else if (res.estado === "no_acotado") {
    cont.append(el("div", { class: "banner aviso c12" },
      el("div", {}, el("h2", {}, `El modelo ${que} es NO ACOTADO`),
        el("p", {}, `La variable ${res.entra} puede crecer sin límite y ${nombreObj} mejora indefinidamente (ningún α_i > 0 en la prueba de la razón).`))));
  } else {
    cont.append(el("div", { class: "banner ok c12" },
      el("div", {}, el("h2", {}, `Solución óptima del ${que.toLowerCase()}`),
        el("p", {}, `Iteraciones: Fase 1 = ${res.it1}, Fase 2 = ${res.it2}`)),
      el("div", { class: "grande" }, `${nombreObj}* = ${fmt(res.z)}`)));
    cont.append(caja("c12", "Valores óptimos", null,
      el("div", { class: "vars" }, mod.nombres.map((nm, j) => el("div", { class: "var-card" + (esCero(res.x[j]) ? " cero" : "") },
        el("div", { class: "nm" }, nm), el("div", { class: "v" }, fmt(res.x[j])))))));
  }
  const avisos = [];
  if (res.alternativo) avisos.push("Hay una variable no básica con z_j − c_j = 0 → existen ÓPTIMOS ALTERNATIVOS (otro vértice da el mismo valor).");
  if (res.degenerada) avisos.push("Hay variables básicas con valor 0 → la solución es DEGENERADA.");
  (res.redundantes || []).forEach((r) => avisos.push(`La restricción ${r} es redundante.`));
  (res.notas || []).forEach((n) => avisos.push(n));
  if (avisos.length) cont.append(caja("c12", "Observaciones", null, el("ul", { class: "lista-avisos" }, avisos.map((a) => el("li", {}, a)))));
  if (res.base) {
    cont.append(caja(mod.n === 2 ? "c5" : "c12", "Tabla final del simplex revisado", null,
      el("div", {}, "Base: ", el("span", { class: "chips", style: "display:inline-flex" }, res.base.map((v) => el("span", { class: "chip" }, v)))),
      el("div", { style: "margin-top:10px" }, el("div", { class: "nota" }, "B⁻¹ final"), matriz(res.B_inv)),
      el("div", { style: "margin-top:10px" }, el("div", { class: "nota" }, "X_B = B⁻¹·b"), vector(res.XB, res.base)),
      res.pi ? el("div", { style: "margin-top:10px" }, el("div", { class: "nota" }, "π = C_B·B⁻¹"), vector(res.pi, res.pi.map((_, i) => "R" + (i + 1)))) : null));
  }
  if (mod.n === 2 && lista.length) cont.append(caja(res.base ? "c7" : "c12", "Gráfica", null, grafica(mod, lista, lista.length - 1)));
  return cont;
}

// ── ④ Dual ──
function panelDual(d) {
  const P = d.primal, D = d.dual, res = d.res, rd = d.res_dual;
  const esMax = P.tipo === "max";
  const tipoY = esMax ? { "<=": ">=0", ">=": "<=0", "=": "libre" } : { ">=": ">=0", "<=": "<=0", "=": "libre" };
  const sigR = esMax ? { ">=0": ">=", "<=0": "<=", libre: "=" } : { ">=0": "<=", "<=0": ">=", libre: "=" };
  const cont = el("div", { class: "rejilla" });
  cont.append(caja("c6", "Modelo PRIMAL", null, el("div", { class: "modelo-texto" }, textoModelo(P, "Z"))));
  cont.append(caja("c6", "Modelo DUAL", null, el("div", { class: "modelo-texto" }, textoModelo(D, "W"))));
  cont.append(caja("c6", "Cómo se construye el dual", null,
    el("ul", { class: "lista-avisos" },
      el("li", {}, `Primal ${P.tipo.toUpperCase()} → dual ${esMax ? "MIN" : "MAX"}.`),
      el("li", {}, `Cada restricción del primal (${P.m}) genera una variable dual y_i; cada variable del primal (${P.n}) genera una restricción dual.`),
      el("li", {}, "Coeficientes de W = lados derechos b del primal; lados derechos del dual = coeficientes c del primal."),
      el("li", {}, "La matriz del dual es la transpuesta Aᵀ."))));
  cont.append(caja("c6", "Correspondencia de signos (para este modelo)", null,
    el("table", { class: "tabla" },
      el("tr", {}, el("th", {}, "Primal"), el("th", {}, "→"), el("th", {}, "Dual")),
      P.signos.map((s, i) => el("tr", {}, el("td", {}, `R${i + 1} (${SIMB[s]})`), el("td", {}, "→"), el("td", {}, `y${i + 1} ${TIPO_TXT[tipoY[s]]}`))),
      P.tipos_var.map((t, j) => el("tr", {}, el("td", {}, `${P.nombres[j]} ${TIPO_TXT[t]}`), el("td", {}, "→"), el("td", {}, `Restricción dual ${j + 1} (${SIMB[sigR[t]]})`))))));

  if (res.estado === "optimo" && rd.estado === "optimo") {
    const v = d.verificacion;
    cont.append(el("div", { class: "banner ok c12" },
      el("div", {}, el("h2", {}, "Teorema de dualidad: Z* = W*"),
        el("p", {}, "El valor óptimo del primal y del dual coinciden.")),
      el("div", { class: "grande" }, `${fmt(v.z)} = ${fmt(v.w)}  ${v.iguales ? "✔" : "✘"}`)));
    cont.append(caja("c12", "Valores de las variables duales (precios sombra)", null,
      el("table", { class: "tabla" },
        el("tr", {}, el("th", {}, "Variable dual"), el("th", {}, "Desde la tabla óptima del primal (π = C_B·B⁻¹)"), el("th", {}, "Resolviendo el dual con simplex revisado")),
        D.nombres.map((nm, i) => el("tr", {}, el("td", {}, el("b", {}, nm)), el("td", { class: "n" }, fmt(res.y[i])), el("td", { class: "n" }, fmt(rd.x[i]))))),
      el("div", { class: "nota" }, "Los precios sombra salen directamente de π = C_B·B⁻¹ en la última iteración del primal (ajustando el signo si el primal es Min o si alguna fila se multiplicó por −1)."),
      v.y_difiere ? el("div", { class: "alerta aviso" }, "El dual tiene óptimos alternativos (el primal es degenerado): ambas soluciones duales dan el mismo W*. Para el análisis se usan los precios sombra de la tabla del primal.") : null));
  } else if (res.estado === "no_acotado") {
    cont.append(el("div", { class: "alerta aviso c12" }, "El primal es NO ACOTADO → por el teorema de dualidad débil, el dual es INFACTIBLE."));
  } else if (res.estado === "infactible") {
    cont.append(el("div", { class: "alerta aviso c12" }, `El primal es INFACTIBLE → el dual es NO ACOTADO o también INFACTIBLE (aquí resultó: ${rd.estado === "no_acotado" ? "no acotado" : rd.estado}).`));
  }
  cont.append(el("div", { class: "c12" }, el("h3", { style: "margin-top:10px" }, "Solución del dual con el simplex revisado"),
    el("button", { class: "boton sec chico", onclick: () => { estado.vistaIter = "dual"; pintarIteraciones(); abrirTab("iter"); } }, "Ver iteraciones del dual →")));
  const r = panelResultado(rd, D, d.iter_dual, "W", "DUAL");
  r.classList.add("c12");
  cont.append(r);
  return cont;
}

// ── ⑤ Holguras complementarias ──
function panelHolguras(d) {
  if (!d.holguras) return el("div", { class: "alerta info" }, "El teorema de holguras complementarias se aplica cuando el primal y el dual tienen solución óptima. Este modelo no la tiene.");
  const h = d.holguras, P = d.primal;
  const badge = (ok) => el("span", { class: ok ? "ok-badge" : "mal-badge" }, ok ? "✔ = 0" : "✘ ≠ 0");
  return el("div", { class: "rejilla" },
    el("div", { class: "banner " + (h.ok ? "ok" : "malo") + " c12" },
      el("div", {}, el("h2", {}, "Teorema de holguras complementarias"),
        el("p", {}, "x* y y* son óptimos si y solo si:  yᵢ · (holgura de la restricción primal i) = 0  y  xⱼ · (holgura de la restricción dual j) = 0")),
      el("div", { class: "grande" }, h.ok ? "✔ Se cumple" : "✘ No se cumple")),
    caja("c12", "(1) Restricciones del PRIMAL ↔ variables del DUAL", "yᵢ · sᵢ = 0",
      el("table", { class: "tabla" },
        el("tr", {}, ["Restricción", "aᵢ·x*", "bᵢ", "Holgura sᵢ", "Var. dual yᵢ", "yᵢ · sᵢ", "", "Lectura"].map((t) => el("th", {}, t))),
        h.primal.map((f) => el("tr", {},
          el("td", {}, el("b", {}, f.restr), ` (${SIMB[f.signo]})`), el("td", { class: "n" }, fmt(f.lhs)), el("td", { class: "n" }, fmt(f.b)),
          el("td", { class: "n" }, fmt(f.holgura)), el("td", { class: "n" }, `${f.var} = ${fmt(f.y)}`), el("td", { class: "n" }, fmt(f.producto)),
          el("td", {}, badge(f.ok)),
          el("td", {}, !esCero(f.holgura) ? "holgura > 0 ⇒ yᵢ = 0" : !esCero(f.y) ? "yᵢ ≠ 0 ⇒ restricción activa" : "activa y yᵢ = 0"))))),
    caja("c12", "(2) Variables del PRIMAL ↔ restricciones del DUAL", "xⱼ · tⱼ = 0",
      el("table", { class: "tabla" },
        el("tr", {}, ["Variable", "Σ aᵢⱼ·yᵢ", "cⱼ", "Holgura dual tⱼ", "xⱼ · tⱼ", "", "Lectura"].map((t) => el("th", {}, t))),
        h.dual.map((f) => el("tr", {},
          el("td", {}, el("b", {}, f.var), ` = ${fmt(f.x)}`), el("td", { class: "n" }, fmt(f.aty)), el("td", { class: "n" }, fmt(f.c)),
          el("td", { class: "n" }, fmt(f.holgura)), el("td", { class: "n" }, fmt(f.producto)), el("td", {}, badge(f.ok)),
          el("td", {}, !esCero(f.x) ? "xⱼ > 0 ⇒ restricción dual activa" : !esCero(f.holgura) ? "tⱼ > 0 ⇒ xⱼ = 0" : "xⱼ = 0 y tⱼ = 0")))),
      el("div", { class: "nota" }, P.tipo === "max"
        ? "Para un primal Max: tⱼ = Σ aᵢⱼ·yᵢ − cⱼ (exceso de la restricción dual)."
        : "Para un primal Min: tⱼ = cⱼ − Σ aᵢⱼ·yᵢ (holgura de la restricción dual).")));
}

// ── ⑥ Interpretación económica ──
const COLOR_TAG = {
  "ESCASO": "t-rojo", "ABUNDANTE": "t-verde", "CON EXCEDENTE": "t-verde", "REQUISITO ACTIVO": "t-naranja",
  "IGUALDAD": "t-azul", "ACTIVA (degenerada)": "t-gris", "EN LA SOLUCIÓN": "t-teal", "NO CONVIENE": "t-gris", "ALTERNATIVO": "t-morado",
};
function tarjetaInterp(it) {
  return el("div", { class: "interp " + (COLOR_TAG[it.tag] || "t-gris") },
    el("h4", {}, el("span", {}, it.clave), el("span", { class: "tag" }, it.tag)),
    it.lineas.map((l) => el("p", {}, fmtTexto(l))));
}
function panelInterpretacion(d) {
  if (!d.interpretacion) return el("div", { class: "alerta info" }, "La interpretación económica requiere que el primal y el dual tengan solución óptima.");
  const it = d.interpretacion;
  return el("div", {},
    el("div", { class: "alerta info", style: "margin-top:0" },
      el("b", {}, "Precio sombra: "), "cada variable dual yᵢ indica cuánto cambia Z* si el lado derecho bᵢ aumenta en una unidad (mientras la base óptima no cambie):  ΔZ ≈ yᵢ · Δbᵢ."),
    el("h3", { style: "margin-top:18px" }, "Recursos / restricciones"),
    el("div", { class: "interp-grid" }, it.recursos.map(tarjetaInterp)),
    el("h3", { style: "margin-top:18px" }, "Variables de decisión (costos reducidos)"),
    el("div", { class: "interp-grid" }, it.variables.map(tarjetaInterp)),
    el("div", { class: "banner ok", style: "margin-top:18px" },
      el("div", {}, el("h2", {}, "Conclusión"), it.conclusion.map((l) => el("p", {}, fmtTexto(l))))));
}

// ════════════════════════════════════════════════════════════════
//  Inicio
// ════════════════════════════════════════════════════════════════
function iniciar() {
  try {
    const g = JSON.parse(localStorage.getItem("simplex-modelo"));
    if (g && Array.isArray(g.A) && Array.isArray(g.tipos) && Array.isArray(g.nombres) && g.n >= 1 && g.m >= 1 && g.n <= MAX_N && g.m <= MAX_M) estado.modelo = g;
  } catch (_) { /* ignorar */ }
  if (!estado.modelo) estado.modelo = modeloVacio();
  pintarEditor();

  $$("#tipo button").forEach((b) => b.addEventListener("click", () => { estado.modelo.tipo = b.dataset.v; pintarEditor(); cambioModelo(); }));
  $$(".contador button").forEach((b) => b.addEventListener("click", () => {
    const M = estado.modelo, d = +b.dataset.d;
    if (b.dataset.k === "n") redimensionar(M.n + d, M.m); else redimensionar(M.n, M.m + d);
    cambioModelo();
  }));
  $$("#formato button").forEach((b) => b.addEventListener("click", () => {
    estado.formato = b.dataset.v;
    $$("#formato button").forEach((x) => x.classList.toggle("activo", x === b));
    pintarPreview();
    pintarResultados();
  }));
  $$("#tabs button").forEach((b) => b.addEventListener("click", () => abrirTab(b.dataset.tab)));
  $("#btn-pasos").addEventListener("click", () => resolver("pasos"));
  $("#btn-directo").addEventListener("click", () => resolver("directo"));
  $("#limpiar").addEventListener("click", () => { estado.modelo = modeloVacio(estado.modelo.n, estado.modelo.m); pintarEditor(); cambioModelo(); });

  // Enter = siguiente celda
  $("#grid").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const campos = $$("#grid input, #grid select");
    const i = campos.indexOf(e.target);
    if (i >= 0) { e.preventDefault(); (campos[i + 1] || $("#btn-pasos")).focus(); campos[i + 1]?.select?.(); }
  });

  // Flechas en el visor de iteraciones
  document.addEventListener("keydown", (e) => {
    if (!estado.datos || estado.tab !== "iter" || $("#resultados").hidden) return;
    if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName) && document.activeElement.type !== "range") return;
    const k = estado.paso[estado.vistaIter];
    const L = (estado.vistaIter === "primal" ? estado.datos.iter : estado.datos.iter_dual).length;
    if (e.key === "ArrowRight") { pararReproduccion(); irPaso(k + 1); e.preventDefault(); }
    else if (e.key === "ArrowLeft") { pararReproduccion(); irPaso(k - 1); e.preventDefault(); }
    else if (e.key === "Home") { pararReproduccion(); irPaso(0); e.preventDefault(); }
    else if (e.key === "End") { pararReproduccion(); irPaso(L - 1); e.preventDefault(); }
  });

  // Ejemplos
  fetch("/api/ejemplos").then((r) => r.json()).then((d) => {
    const s = $("#ejemplos");
    (d.ejemplos || []).forEach((ej, k) => s.append(el("option", { value: k }, ej.descripcion || ej.archivo)));
    s.addEventListener("change", () => {
      if (s.value === "") return;
      cargarModeloServidor(d.ejemplos[+s.value].modelo);
      ocultarError();
      s.value = "";
    });
  }).catch(() => {});

  // Abrir archivo .txt
  $("#archivo").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    if (f.size > 100000) return mostrarError("El archivo es demasiado grande.");
    try {
      const d = await post("/api/texto", { texto: await f.text() });
      if (!d.ok) return mostrarError(`No se pudo leer «${f.name}»: ${d.error}`);
      cargarModeloServidor(d.modelo);
      ocultarError();
    } catch (_) { mostrarError("No se pudo conectar con el servidor."); }
  });

  // Guardar .txt
  $("#descargar").addEventListener("click", () => {
    const err = validarCliente();
    if (err) return mostrarError(err);
    const m = modeloParaEnviar();
    const txt = [m.tipo, m.c.join(" "), ...m.A.map((f, i) => `${f.join(" ")} ${m.signos[i]} ${m.b[i]}`),
      "vars: " + m.tipos_var.join(" "), "nombres: " + m.nombres.join(" ")].join("\n") + "\n";
    const a = el("a", { href: URL.createObjectURL(new Blob([txt], { type: "text/plain" })), download: "modelo.txt" });
    document.body.append(a); a.click(); a.remove();
  });
}

iniciar();
