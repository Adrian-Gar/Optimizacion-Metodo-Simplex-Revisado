#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
MÉTODO SIMPLEX REVISADO  ·  MODELO DUAL  ·  HOLGURAS COMPLEMENTARIAS
=====================================================================

Resuelve cualquier modelo de Programación Lineal:
  * Maximizar o minimizar.
  * Restricciones <=, >= o = (lados derechos positivos o negativos).
  * Variables >= 0, <= 0 o libres (sin restricción de signo).

Se usa el Simplex Revisado en DOS FASES (fase 1 con variables artificiales
cuando hacen falta). En cada iteración se trabaja únicamente con la matriz
inversa de la base B^-1:

      X_B = B^-1 · b            π = C_B · B^-1
      z_j - c_j = π · a_j - c_j  α = B^-1 · a_k
      B^-1 (nueva) = E · B^-1   (E = matriz elemental / eta)

Después se construye y resuelve el modelo DUAL, se comprueba el teorema de
dualidad (Z* = W*), el teorema de HOLGURAS COMPLEMENTARIAS y se da la
interpretación económica (precios sombra).

Uso:
    python simplex_revisado.py                      -> menú interactivo
    python simplex_revisado.py modelo.txt           -> carga un archivo
    python simplex_revisado.py modelo.txt --pasos   -> iteración por iteración
    python simplex_revisado.py modelo.txt --directo -> solo resultado final
    (agrega --decimal para ver decimales en lugar de fracciones)

Todos los cálculos se hacen con fracciones exactas (sin errores de redondeo).
"""

import re
import sys
from fractions import Fraction as F

try:  # para que los símbolos (≤, π, α, ✔) se vean bien en la consola de Windows
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

# ═════════════════════════════════════════════════════════════════════════
#  Formato de números y matrices
# ═════════════════════════════════════════════════════════════════════════
MODO_DECIMAL = False

# Límite de iteraciones por fase. La regla de Dantzig puede necesitar 2^n - 1
# iteraciones (cubo de Klee-Minty): con 15 variables son 32 767.
MAX_ITER = 100_000
# Cuántas iteraciones se guardan en el registro (para la interfaz web). Pasado
# este número se sigue calculando, pero solo se conserva el inicio de cada fase
# y la última iteración; las intermedias se cuentan en "omitidas".
MAX_REGISTRO = 500


def fmt(x):
    """Convierte un número a texto (fracción exacta o decimal)."""
    if not isinstance(x, F):
        return str(x)
    if MODO_DECIMAL:
        s = f"{float(x):.4f}".rstrip("0").rstrip(".")
        return "0" if s in ("-0", "") else s
    return str(x)


def fmt_coef(a):
    s = fmt(a)
    return f"({s})" if "/" in s else s


def linea(car="═", n=74):
    print(car * n)


def titulo(texto, car="═"):
    print()
    linea(car)
    print(f"  {texto}")
    linea(car)


def imprimir_matriz(M, filas=None, cols=None, sangria="     "):
    if not M:
        return
    cad = [[fmt(v) for v in fila] for fila in M]
    ancho = max([len(c) for f in cad for c in f] + [len(c) for c in (cols or [])])
    wf = max(len(r) for r in filas) + 1 if filas else 0
    if cols:
        print(sangria + " " * wf + "  " + " ".join(c.rjust(ancho) for c in cols))
    for i, f in enumerate(cad):
        et = filas[i].ljust(wf) if filas else ""
        print(sangria + et + "[ " + " ".join(c.rjust(ancho) for c in f) + " ]")


def imprimir_vector(nombre, v, etiquetas=None, sangria="     "):
    if etiquetas:
        partes = [f"{e}={fmt(x)}" for e, x in zip(etiquetas, v)]
        print(f"{sangria}{nombre} = ( " + ", ".join(partes) + " )")
    else:
        print(f"{sangria}{nombre} = [ " + "  ".join(fmt(x) for x in v) + " ]")


def imprimir_tabla(encabezados, filas, sangria="     "):
    filas = [[str(c) for c in f] for f in filas]
    anchos = [max(len(encabezados[j]), *(len(f[j]) for f in filas)) for j in range(len(encabezados))]
    sep = sangria + "+".join("-" * (a + 2) for a in anchos)
    print(sangria + "|".join(f" {h.center(a)} " for h, a in zip(encabezados, anchos)))
    print(sep)
    for f in filas:
        print(sangria + "|".join(f" {c.center(a)} " for c, a in zip(f, anchos)))


# ═════════════════════════════════════════════════════════════════════════
#  Álgebra lineal básica (con fracciones)
# ═════════════════════════════════════════════════════════════════════════
def matvec(M, v):
    # Se saltan los ceros: con fracciones exactas cada multiplicación cuesta caro.
    return [sum((a * b for a, b in zip(f, v) if a and b), F(0)) for f in M]


def vecmat(v, M):
    salida = [F(0)] * len(M[0])
    for vi, fila in zip(v, M):
        if vi:
            salida = [s + vi * x if x else s for s, x in zip(salida, fila)]
    return salida


def matmul(A, B):
    return [[sum(A[i][k] * B[k][j] for k in range(len(B))) for j in range(len(B[0]))]
            for i in range(len(A))]


def por_elemental(E, r, M):
    """
    Calcula E · M cuando E es la identidad con la columna r cambiada (matriz elemental).
    Da exactamente lo mismo que matmul(E, M), pero en O(m²) en vez de O(m³):
    fila_i(E·M) = fila_i(M) + E[i][r]·fila_r(M)  (i ≠ r),   fila_r(E·M) = E[r][r]·fila_r(M).
    """
    fila_r = M[r]
    salida = []
    for i, fila in enumerate(M):
        e = E[i][r]
        if i == r:
            salida.append([e * x for x in fila_r])
        elif e == 0:
            salida.append(list(fila))
        else:
            salida.append([a + e * x for a, x in zip(fila, fila_r)])
    return salida


def columna(A, j):
    return [f[j] for f in A]


def identidad(m):
    return [[F(1) if i == j else F(0) for j in range(m)] for i in range(m)]


# ═════════════════════════════════════════════════════════════════════════
#  Modelo de Programación Lineal
# ═════════════════════════════════════════════════════════════════════════
SIGNOS_VALIDOS = {"<=": "<=", "=<": "<=", "≤": "<=", "<": "<=",
                  ">=": ">=", "=>": ">=", "≥": ">=", ">": ">=", "=": "="}
TIPOS_VAR = {">=0": ">=0", "≥0": ">=0", "+": ">=0", "<=0": "<=0", "≤0": "<=0", "-": "<=0",
             "libre": "libre", "l": "libre", "free": "libre", "irrestricta": "libre", "srs": "libre"}


class Modelo:
    def __init__(self, tipo, c, A, signos, b, tipos_var=None, nombres=None):
        self.tipo = tipo.lower()
        self.c = [F(x) for x in c]
        self.A = [[F(x) for x in f] for f in A]
        self.signos = list(signos)
        self.b = [F(x) for x in b]
        self.n = len(self.c)
        self.m = len(self.b)
        self.tipos_var = list(tipos_var) if tipos_var else [">=0"] * self.n
        self.nombres = list(nombres) if nombres else [f"x{j + 1}" for j in range(self.n)]


def expresion(coefs, nombres):
    partes = [(a, v) for a, v in zip(coefs, nombres) if a != 0]
    if not partes:
        return "0"
    texto = ""
    for k, (a, v) in enumerate(partes):
        mag = abs(a)
        term = v if mag == 1 else f"{fmt_coef(mag)}{v}"
        if k == 0:
            texto = ("-" if a < 0 else "") + term
        else:
            texto += (" - " if a < 0 else " + ") + term
    return texto


def mostrar_modelo(mod, encabezado, nombre_obj="Z"):
    titulo(encabezado)
    print(f"     {mod.tipo.capitalize()} {nombre_obj} = {expresion(mod.c, mod.nombres)}")
    print("     sujeto a:")
    simb = {"<=": "≤", ">=": "≥", "=": "="}
    for i in range(mod.m):
        print(f"        R{i + 1}:  {expresion(mod.A[i], mod.nombres)}  {simb[mod.signos[i]]}  {fmt(mod.b[i])}")
    grupos = {">=0": [], "<=0": [], "libre": []}
    for v, t in zip(mod.nombres, mod.tipos_var):
        grupos[t].append(v)
    partes = []
    if grupos[">=0"]:
        partes.append(", ".join(grupos[">=0"]) + " ≥ 0")
    if grupos["<=0"]:
        partes.append(", ".join(grupos["<=0"]) + " ≤ 0")
    if grupos["libre"]:
        partes.append(", ".join(grupos["libre"]) + " libre(s) (sin restricción de signo)")
    print("        " + ";   ".join(partes))


# ═════════════════════════════════════════════════════════════════════════
#  Forma estándar
# ═════════════════════════════════════════════════════════════════════════
def forma_estandar(mod):
    """
    Convierte el modelo a:  Max c'x  s.a.  A'x = b' (b' >= 0),  x >= 0
    Devuelve un diccionario con toda la información para regresar al
    modelo original.
    """
    s_obj = F(1) if mod.tipo == "max" else F(-1)       # Min Z  ->  Max (-Z)
    cols_A, c, nombres, clase = [], [], [], []
    mapa_var = []          # x_original_j = Σ coef * x_col
    notas = []

    # 1) Variables de decisión
    for j in range(mod.n):
        a_j = columna(mod.A, j)
        v, t = mod.nombres[j], mod.tipos_var[j]
        if t == ">=0":
            mapa_var.append([(len(c), F(1))])
            cols_A.append(a_j); c.append(s_obj * mod.c[j]); nombres.append(v); clase.append("dec")
        elif t == "<=0":
            notas.append(f"{v} ≤ 0  →  {v} = -{v}'  con {v}' ≥ 0")
            mapa_var.append([(len(c), F(-1))])
            cols_A.append([-x for x in a_j]); c.append(-s_obj * mod.c[j]); nombres.append(v + "'"); clase.append("dec")
        else:
            notas.append(f"{v} libre  →  {v} = {v}⁺ - {v}⁻  con {v}⁺, {v}⁻ ≥ 0")
            mapa_var.append([(len(c), F(1)), (len(c) + 1, F(-1))])
            cols_A.append(a_j); c.append(s_obj * mod.c[j]); nombres.append(v + "⁺"); clase.append("dec")
            cols_A.append([-x for x in a_j]); c.append(-s_obj * mod.c[j]); nombres.append(v + "⁻"); clase.append("dec")

    m = mod.m
    A = [[cols_A[j][i] for j in range(len(cols_A))] for i in range(m)]
    b = list(mod.b)
    signos = list(mod.signos)
    r_fila = [F(1)] * m

    # 2) Lados derechos negativos: multiplicar la fila por -1
    for i in range(m):
        if b[i] < 0:
            A[i] = [-x for x in A[i]]
            b[i] = -b[i]
            r_fila[i] = F(-1)
            signos[i] = {"<=": ">=", ">=": "<=", "=": "="}[signos[i]]
            notas.append(f"R{i + 1} tiene lado derecho negativo: se multiplica por -1 (cambia el sentido)")

    # 3) Holguras, excesos y artificiales
    def agregar_columna(fila_uno, valor, nombre, cl):
        for i in range(m):
            A[i].append(valor if i == fila_uno else F(0))
        c.append(F(0)); nombres.append(nombre); clase.append(cl)
        return len(c) - 1

    base = [None] * m
    for i in range(m):
        if signos[i] == "<=":
            base[i] = agregar_columna(i, F(1), f"s{i + 1}", "holgura")
        elif signos[i] == ">=":
            agregar_columna(i, F(-1), f"e{i + 1}", "exceso")
    for i in range(m):
        if signos[i] in (">=", "="):
            base[i] = agregar_columna(i, F(1), f"a{i + 1}", "artificial")

    return dict(A=A, b=b, c=c, nombres=nombres, clase=clase, base0=base, s_obj=s_obj,
                r_fila=r_fila, mapa_var=mapa_var, signos=signos, notas=notas, m=m, N=len(c))


def mostrar_forma_estandar(fe, mod, nombre_obj):
    titulo("FORMA ESTÁNDAR", "─")
    for nota in fe["notas"]:
        print(f"     • {nota}")
    if mod.tipo == "min":
        print(f"     • Min {nombre_obj}  ⇔  Max {nombre_obj}' = -{nombre_obj}  (el algoritmo siempre maximiza)")
    print("     • ≤ : + holgura (s)    ≥ : - exceso (e) + artificial (a)    = : + artificial (a)")
    nombres_obj = [n for n, cl in zip(fe["nombres"], fe["clase"]) if cl != "artificial"]
    c_obj = [x for x, cl in zip(fe["c"], fe["clase"]) if cl != "artificial"]
    prima = "'" if mod.tipo == "min" else ""
    print(f"\n     Max {nombre_obj}{prima} = {expresion(c_obj, nombres_obj)}")
    filas = [f"R{i + 1}" for i in range(fe["m"])]
    print("\n     Matriz A (columnas = variables):")
    imprimir_matriz(fe["A"], filas, fe["nombres"])
    imprimir_vector("b", fe["b"])
    print("     Base inicial: (" + ", ".join(fe["nombres"][k] for k in fe["base0"]) + ")   →  B = I,  B^-1 = I")


# ═════════════════════════════════════════════════════════════════════════
#  Control del modo paso a paso
# ═════════════════════════════════════════════════════════════════════════
class Control:
    def __init__(self, paso_a_paso):
        self.mostrar = paso_a_paso
        self.pausar = paso_a_paso

    def pausa(self):
        if not self.pausar:
            return
        try:
            r = input("\n  ▶ [Enter] siguiente iteración   [c] mostrar todo sin pausas   "
                      "[f] saltar al resultado final: ")
        except EOFError:
            r = "c"
        r = r.strip().lower()
        if r == "c":
            self.pausar = False
        elif r == "f":
            self.pausar = False
            self.mostrar = False


# ═════════════════════════════════════════════════════════════════════════
#  Núcleo: Simplex Revisado
# ═════════════════════════════════════════════════════════════════════════
def simplex_revisado(A, b, c, base, B_inv, permitidas, nombres, ctl, fase, nombre_obj, signo_obj,
                     registro=None, max_iter=MAX_ITER):
    """
    Maximiza c·x sobre {Ax = b, x >= 0} partiendo de la base `base` con inversa `B_inv`.
    signo_obj convierte el valor interno al que se muestra (p. ej. W = -(max -W)).
    """
    m, N = len(A), len(A[0])
    base, B_inv = list(base), [list(f) for f in B_inv]
    it = 0
    vistas = set()          # bases ya visitadas (para detectar ciclaje)
    bland = False
    # Columnas de A guardadas solo con sus entradas distintas de cero: (fila, valor).
    # Las holguras/excesos/artificiales tienen una sola, así π·a_j y B^-1·a_j son mucho más rápidos.
    cols = [[(i, A[i][j]) for i in range(m) if A[i][j] != 0] for j in range(N)]
    while True:
        XB = matvec(B_inv, b)
        cB = [c[k] for k in base]
        pi = vecmat(cB, B_inv)
        z_int = sum(x * y for x, y in zip(cB, XB))
        en_base = set(base)
        no_basicas = [j for j in range(N) if j not in en_base and permitidas[j]]
        red = {j: sum(pi[i] * a for i, a in cols[j]) - c[j] for j in no_basicas}
        nb = [nombres[k] for k in base]
        rec = {}
        if registro is not None:
            xcol = [F(0)] * N
            for i, kk in enumerate(base):
                xcol[kk] = XB[i]
            rec = dict(fase=fase, it=it, base=list(nb), B=[[A[i][kk] for kk in base] for i in range(m)],
                       B_inv=[list(f) for f in B_inv], XB=XB, cB=cB, z=signo_obj * z_int, pi=pi,
                       red=[[nombres[j], red[j]] for j in no_basicas], xcol=xcol, estado="continua")
            ultimo = registro[-1] if registro else None
            if it > 0 and len(registro) >= MAX_REGISTRO and ultimo.get("cola") and ultimo["fase"] == fase:
                # Registro lleno: la iteración anterior se reemplaza y se cuenta como omitida
                rec.update(cola=True, omitidas=ultimo["omitidas"] + 1)
                registro[-1] = rec
            elif it > 0 and len(registro) >= MAX_REGISTRO:
                rec.update(cola=True, omitidas=0)
                registro.append(rec)
            else:
                registro.append(rec)

        if ctl.mostrar:
            titulo(f"{fase}  ·  ITERACIÓN {it}", "─")
            print("     Variables básicas: (" + ", ".join(nb) + ")")
            print("\n     B (columnas de A de las variables básicas):")
            imprimir_matriz([[A[i][k] for k in base] for i in range(m)], cols=nb)
            print("\n     B^-1:")
            imprimir_matriz(B_inv)
            print()
            imprimir_vector("X_B = B^-1·b", XB, nb)
            imprimir_vector("C_B", cB, nb)
            print(f"     {nombre_obj} = C_B·X_B = {fmt(signo_obj * z_int)}")
            imprimir_vector("π = C_B·B^-1", pi)
            print("\n     Costos reducidos de las no básicas (z_j - c_j = π·a_j - c_j):")
            print("        " + "   ".join(f"{nombres[j]}: {fmt(red[j])}" for j in no_basicas))

        candidatos = [j for j in no_basicas if red[j] < 0]
        if not candidatos:
            rec["estado"] = "optimo"
            if ctl.mostrar:
                print("\n     ✔ Todos los z_j - c_j ≥ 0  →  la solución es ÓPTIMA para esta fase.")
            return dict(estado="optimo", base=base, B_inv=B_inv, XB=XB, pi=pi, red=red, it=it,
                        z=signo_obj * z_int)

        # Regla de Dantzig (z_j - c_j más negativo). Si una base se repite hay CICLAJE:
        # desde ahí se usa la regla de Bland (menor índice), que garantiza terminar.
        clave = frozenset(base)
        ciclaje = clave in vistas and not bland
        if ciclaje:
            bland = True
            rec["ciclaje"] = True
            if ctl.mostrar:
                print("\n     ⚠ CICLAJE DETECTADO: esta base ya había aparecido. Se cambia a la regla de Bland.")
        vistas.add(clave)
        k = min(candidatos) if bland else min(candidatos, key=lambda j: (red[j], j))
        alfa = [sum(fila[i] * a for i, a in cols[k]) for fila in B_inv]   # B^-1·a_k
        rec.update(entra=nombres[k], alfa=alfa, razones=[], regla="Bland" if bland else "Dantzig")
        if ctl.mostrar:
            regla_txt = "regla de Bland: el de menor índice" if bland else "el más negativo"
            print(f"\n     → ENTRA {nombres[k]}  (z_j - c_j = {fmt(red[k])}, {regla_txt})")
            imprimir_vector(f"α = B^-1·a_{nombres[k]}", alfa, nb)
            print("\n     Prueba de la razón mínima (solo α_i > 0):")

        razones = []
        for i in range(m):
            if alfa[i] > 0:
                razones.append((XB[i] / alfa[i], base[i], i))
                rec.setdefault("razones", []).append([nb[i], XB[i], alfa[i], XB[i] / alfa[i]])
                if ctl.mostrar:
                    print(f"        {nb[i]:>5}: {fmt(XB[i])} / {fmt(alfa[i])} = {fmt(XB[i] / alfa[i])}")
            else:
                rec.setdefault("razones", []).append([nb[i], XB[i], alfa[i], None])
                if ctl.mostrar:
                    print(f"        {nb[i]:>5}: α = {fmt(alfa[i])}  →  no se considera")

        if not razones:
            rec["estado"] = "no_acotado"
            if ctl.mostrar:
                print(f"\n     ✘ Ningún α_i > 0: {nombres[k]} puede crecer sin límite → NO ACOTADO.")
            return dict(estado="no_acotado", base=base, B_inv=B_inv, XB=XB, entra=k, it=it)

        _, _, r = min(razones, key=lambda t: (t[0], t[1]))  # empate: menor índice (Bland)
        piv = alfa[r]
        E = identidad(m)
        for i in range(m):
            E[i][r] = (F(1) / piv) if i == r else (-alfa[i] / piv)
        rec.update(sale=nb[r], fila_pivote=r, pivote=piv, razon_min=XB[r] / piv, E=E)
        if ctl.mostrar:
            print(f"\n     → SALE {nb[r]}  (razón mínima = {fmt(XB[r] / piv)}),  elemento pivote = {fmt(piv)}")
            print("\n     Matriz elemental E (columna pivote: 1/α_r y -α_i/α_r):")
            imprimir_matriz(E)
            print("     Nueva B^-1 = E · B^-1")
        B_inv = por_elemental(E, r, B_inv)
        base[r] = k
        it += 1
        if it > max_iter:
            raise RuntimeError(f"Se superó el límite de {max_iter} iteraciones.")
        if ctl.mostrar:
            ctl.pausa()


# ═════════════════════════════════════════════════════════════════════════
#  Resolver un modelo completo (fase 1 + fase 2)
# ═════════════════════════════════════════════════════════════════════════
def resolver(mod, ctl, nombre_obj="Z", mostrar_fe=True, registro=None):
    fe = forma_estandar(mod)
    if mostrar_fe:
        mostrar_forma_estandar(fe, mod, nombre_obj)
    A, b, c, nombres, clase, m, N = fe["A"], fe["b"], fe["c"], fe["nombres"], fe["clase"], fe["m"], fe["N"]
    es_art = [cl == "artificial" for cl in clase]
    base, B_inv = list(fe["base0"]), identidad(m)
    it1 = 0
    redundantes = []
    notas = []

    # ---------------- FASE 1 ----------------
    if any(es_art):
        if ctl.mostrar:
            titulo("FASE 1: minimizar W = suma de artificiales  (se maximiza -W)")
        c1 = [F(-1) if a else F(0) for a in es_art]
        r1 = simplex_revisado(A, b, c1, base, B_inv, [True] * N, nombres, ctl, "FASE 1", "W", F(-1), registro)
        it1 = r1["it"]
        if r1["z"] > 0:
            _x_original(registro, fe)
            return dict(estado="infactible", fe=fe, it1=it1, it2=0, W=r1["z"], notas=notas)
        base, B_inv = r1["base"], r1["B_inv"]
        # Sacar de la base artificiales que quedaron con valor 0
        for r in range(m):
            if es_art[base[r]]:
                for j in range(N):
                    if es_art[j] or j in base:
                        continue
                    alfa = matvec(B_inv, columna(A, j))
                    if alfa[r] != 0:
                        E = identidad(m)
                        for i in range(m):
                            E[i][r] = (F(1) / alfa[r]) if i == r else (-alfa[i] / alfa[r])
                        nota = (f"La artificial {nombres[base[r]]} quedó en la base con valor 0: "
                                f"se cambia por {nombres[j]} (pivote degenerado).")
                        notas.append(nota)
                        if ctl.mostrar:
                            print("\n     " + nota)
                        B_inv = por_elemental(E, r, B_inv)
                        base[r] = j
                        break
                else:
                    redundantes.append(r)
                    nota = (f"La restricción R{r + 1} es redundante (la artificial "
                            f"{nombres[base[r]]} se queda en la base con valor 0).")
                    notas.append(nota)
                    if ctl.mostrar:
                        print("\n     " + nota)
        if ctl.mostrar:
            print("\n     ✔ W = 0: el modelo es FACTIBLE. Se eliminan las artificiales y empieza la Fase 2.")
            ctl.pausa()

    # ---------------- FASE 2 ----------------
    if ctl.mostrar:
        titulo("FASE 2: optimizar la función objetivo original")
    s_obj = fe["s_obj"]
    permitidas = [not a for a in es_art]
    r2 = simplex_revisado(A, b, c, base, B_inv, permitidas, nombres, ctl, "FASE 2", nombre_obj, s_obj,
                          registro)
    _x_original(registro, fe)
    res = dict(fe=fe, it1=it1, it2=r2["it"], redundantes=redundantes, base=r2["base"],
               B_inv=r2["B_inv"], XB=r2["XB"], notas=notas)
    if r2["estado"] == "no_acotado":
        res.update(estado="no_acotado", entra=nombres[r2["entra"]])
        return res

    # Recuperar la solución del modelo original
    xcol = [F(0)] * N
    for i, k in enumerate(r2["base"]):
        xcol[k] = r2["XB"][i]
    x = [sum(coef * xcol[k] for k, coef in mv) for mv in fe["mapa_var"]]
    # y_i = ∂Z/∂b_i : se ajusta π por el signo de la función objetivo y de la fila
    y = [s_obj * fe["r_fila"][i] * r2["pi"][i] for i in range(m)]
    # Óptimos alternativos: no básica con z_j - c_j = 0 (se ignora la "gemela" x⁺/x⁻ de una variable libre)
    gemela = {}
    for mv in fe["mapa_var"]:
        if len(mv) == 2:
            gemela[mv[0][0]], gemela[mv[1][0]] = mv[1][0], mv[0][0]
    alternativo = any(v == 0 and clase[j] != "artificial" and gemela.get(j) not in r2["base"]
                      for j, v in r2["red"].items())
    res.update(estado="optimo", x=x, z=r2["z"], y=y, pi=r2["pi"], xcol=xcol, alternativo=alternativo)
    return res


def _x_original(registro, fe):
    """Agrega a cada iteración registrada los valores de las variables originales."""
    for rec in registro or []:
        if "x" not in rec:
            rec["x"] = [sum(coef * rec["xcol"][k] for k, coef in mv) for mv in fe["mapa_var"]]


def imprimir_resultado(res, mod, nombre_obj, encabezado):
    titulo(encabezado)
    fe = res["fe"]
    print(f"     Iteraciones: Fase 1 = {res['it1']},  Fase 2 = {res.get('it2', 0)}")
    if res["estado"] == "infactible":
        print(f"\n     ✘ MODELO INFACTIBLE: al terminar la Fase 1, W = {fmt(res['W'])} > 0.")
        print("       No existe ningún punto que cumpla todas las restricciones.")
        return
    if res["estado"] == "no_acotado":
        print(f"\n     ✘ MODELO NO ACOTADO: la variable {res['entra']} puede crecer indefinidamente")
        print(f"       y {nombre_obj} mejora sin límite.")
        return
    nb = [fe["nombres"][k] for k in res["base"]]
    print("\n     Base óptima: (" + ", ".join(nb) + ")")
    print("     B^-1 óptima:")
    imprimir_matriz(res["B_inv"])
    imprimir_vector("X_B", res["XB"], nb)
    print("\n     Solución del modelo original:")
    for v, val in zip(mod.nombres, res["x"]):
        print(f"        {v} = {fmt(val)}")
    print(f"\n        {nombre_obj}* = {fmt(res['z'])}")
    if res["alternativo"]:
        print("\n     ⚠ Hay una variable no básica con z_j - c_j = 0: existen ÓPTIMOS ALTERNATIVOS.")
    if any(v == 0 for v in res["XB"]):
        print("     ⚠ Hay variables básicas con valor 0: la solución es DEGENERADA.")
    for r in res["redundantes"]:
        print(f"     ⚠ La restricción R{r + 1} es redundante.")


# ═════════════════════════════════════════════════════════════════════════
#  Modelo dual
# ═════════════════════════════════════════════════════════════════════════
def construir_dual(mod):
    if mod.tipo == "max":
        sig_res = {">=0": ">=", "<=0": "<=", "libre": "="}
        tipo_y = {"<=": ">=0", ">=": "<=0", "=": "libre"}
    else:
        sig_res = {">=0": "<=", "<=0": ">=", "libre": "="}
        tipo_y = {">=": ">=0", "<=": "<=0", "=": "libre"}
    At = [[mod.A[i][j] for i in range(mod.m)] for j in range(mod.n)]
    return Modelo("min" if mod.tipo == "max" else "max", mod.b, At,
                  [sig_res[t] for t in mod.tipos_var], mod.c,
                  [tipo_y[s] for s in mod.signos], [f"y{i + 1}" for i in range(mod.m)])


def mostrar_reglas_dual(mod):
    print("\n     Correspondencia primal ↔ dual:")
    print(f"        • Primal {mod.tipo.upper()} ({mod.m} restricciones, {mod.n} variables)  →  "
          f"Dual {'MIN' if mod.tipo == 'max' else 'MAX'} ({mod.n} restricciones, {mod.m} variables)")
    print("        • Coeficientes de W = lados derechos b del primal;  lados derechos del dual = c del primal")
    print("        • Matriz del dual = Aᵀ (transpuesta)")
    if mod.tipo == "max":
        print("        • Restricción primal ≤ → y_i ≥ 0 ;  ≥ → y_i ≤ 0 ;  = → y_i libre")
        print("        • Variable primal x_j ≥ 0 → restricción dual ≥ ;  x_j ≤ 0 → ≤ ;  x_j libre → =")
    else:
        print("        • Restricción primal ≥ → y_i ≥ 0 ;  ≤ → y_i ≤ 0 ;  = → y_i libre")
        print("        • Variable primal x_j ≥ 0 → restricción dual ≤ ;  x_j ≤ 0 → ≥ ;  x_j libre → =")


# ═════════════════════════════════════════════════════════════════════════
#  Holguras complementarias e interpretación económica
# ═════════════════════════════════════════════════════════════════════════
def calcular_holguras(mod, x, y):
    """Datos del teorema de holguras complementarias."""
    prim, dual = [], []
    for i in range(mod.m):
        lhs = sum(a * v for a, v in zip(mod.A[i], x))
        h = {"<=": mod.b[i] - lhs, ">=": lhs - mod.b[i], "=": F(0)}[mod.signos[i]]
        prim.append(dict(restr=f"R{i + 1}", signo=mod.signos[i], lhs=lhs, b=mod.b[i], holgura=h,
                         var=f"y{i + 1}", y=y[i], producto=y[i] * h, ok=y[i] * h == 0))
    for j in range(mod.n):
        aty = sum(mod.A[i][j] * y[i] for i in range(mod.m))
        t = aty - mod.c[j] if mod.tipo == "max" else mod.c[j] - aty
        dual.append(dict(var=mod.nombres[j], x=x[j], aty=aty, c=mod.c[j], holgura=t,
                         producto=x[j] * t, ok=x[j] * t == 0))
    ok = all(f["ok"] for f in prim) and all(f["ok"] for f in dual)
    return dict(primal=prim, dual=dual, ok=ok)


def holguras_complementarias(mod, x, y):
    titulo("TEOREMA DE HOLGURAS COMPLEMENTARIAS")
    print("     En el óptimo:  y_i · (holgura de la restricción primal i) = 0")
    print("                    x_j · (holgura de la restricción dual j)  = 0")
    hc = calcular_holguras(mod, x, y)
    filas = [[f"{f['restr']} ({f['signo']})", fmt(f["lhs"]), fmt(f["b"]), fmt(f["holgura"]),
              f"{f['var']} = {fmt(f['y'])}", fmt(f["producto"]), "✔" if f["ok"] else "✘"] for f in hc["primal"]]
    print("\n     (1) Restricciones del PRIMAL  ↔  variables del DUAL")
    imprimir_tabla(["Restricción", "a_i·x", "b_i", "Holgura", "Var. dual", "Producto", ""], filas)
    filas = [[f"{f['var']} = {fmt(f['x'])}", fmt(f["aty"]), fmt(f["c"]), fmt(f["holgura"]),
              fmt(f["producto"]), "✔" if f["ok"] else "✘"] for f in hc["dual"]]
    print("\n     (2) Variables del PRIMAL  ↔  restricciones del DUAL")
    imprimir_tabla(["Var. primal", "Σ a_ij·y_i", "c_j", "Holgura dual", "Producto", ""], filas)
    print("\n     " + ("✔ Se cumple el teorema de holguras complementarias: (x*, y*) son óptimos."
                      if hc["ok"] else "✘ No se cumple el teorema (revisar el modelo)."))
    return hc


def calcular_interpretacion(mod, x, y, hc):
    """Devuelve la interpretación económica como datos: recursos, variables y conclusión."""
    es_max = mod.tipo == "max"
    recursos, variables = [], []
    for i, f in enumerate(hc["primal"]):
        r, yi, h = f["restr"], y[i], f["holgura"]
        if h != 0:
            tag = "ABUNDANTE" if f["signo"] == "<=" else "CON EXCEDENTE"
            lineas = [f"{r} NO está activa: {'sobran' if f['signo'] == '<=' else 'se exceden'} "
                      f"{fmt(abs(h))} unidades.",
                      f"Precio sombra y{i + 1} = 0: aumentar b{i + 1} no cambia Z*. No conviene pagar por más."]
        elif yi == 0:
            tag = "ACTIVA (degenerada)"
            lineas = [f"{r} está activa (holgura 0), pero su precio sombra es y{i + 1} = 0.",
                      f"Una unidad más de b{i + 1} no cambia Z* (caso degenerado)."]
        else:
            tag = {"<=": "ESCASO", ">=": "REQUISITO ACTIVO", "=": "IGUALDAD"}[f["signo"]]
            desc = {"<=": "el recurso se usa por completo",
                    ">=": "el requerimiento se cumple exactamente, sin excedente",
                    "=": "restricción de igualdad"}[f["signo"]]
            lineas = [f"{r} está ACTIVA ({desc}).  Precio sombra y{i + 1} = {fmt(yi)}",
                      f"Si b{i + 1} aumenta 1 unidad, Z* {'aumenta' if yi > 0 else 'disminuye'} en {fmt(abs(yi))}."]
            if es_max and yi > 0:
                lineas.append(f"Lo máximo que convendría pagar por una unidad extra de este recurso es {fmt(yi)}.")
            elif es_max:
                lineas.append(f"Este requisito \"cuesta\": relajarlo 1 unidad aumentaría Z* en {fmt(-yi)}.")
            elif yi > 0:
                lineas.append(f"Exigir 1 unidad más encarece Z* en {fmt(yi)}; reducir la exigencia ahorra {fmt(yi)}.")
            else:
                lineas.append(f"Aumentar b{i + 1} en 1 unidad reduce el costo Z* en {fmt(-yi)}.")
        recursos.append(dict(clave=r, tag=tag, y=yi, lineas=lineas))

    contrib = "contribución (utilidad)" if es_max else "costo"
    for f in hc["dual"]:
        v, xj, t, aty = f["var"], f["x"], f["holgura"], f["aty"]
        if xj != 0:
            tag = "EN LA SOLUCIÓN"
            lineas = [f"{v} = {fmt(xj)} ≠ 0 → su restricción dual es ACTIVA (holgura dual = 0).",
                      f"El valor imputado de los recursos que consume (Σ a_ij·y_i = {fmt(aty)}) "
                      f"es igual a su {contrib} c_j = {fmt(f['c'])}."]
        elif t != 0:
            tag = "NO CONVIENE"
            if es_max:
                lineas = [f"{v} = 0 → los recursos que usaría valen {fmt(aty)} y solo aporta {fmt(f['c'])}.",
                          f"Su utilidad tendría que subir al menos {fmt(abs(t))} (costo reducido) para que convenga."]
            else:
                lineas = [f"{v} = 0 → cuesta {fmt(f['c'])} pero solo aporta un valor de {fmt(aty)}.",
                          f"Su costo tendría que bajar al menos {fmt(abs(t))} (costo reducido) para que convenga."]
        else:
            tag = "ALTERNATIVO"
            lineas = [f"{v} = 0 con holgura dual 0 → podría entrar a la base sin cambiar Z* (óptimo alternativo)."]
        variables.append(dict(clave=v, tag=tag, lineas=lineas))

    total = sum(bi * yi for bi, yi in zip(mod.b, y))
    conclusion = [f"Teorema fundamental de dualidad:  Z* = Σ b_i·y_i = {fmt(total)} = W*",
                  "El valor total de los recursos (a sus precios sombra) es igual a la utilidad máxima."
                  if es_max else
                  "El valor total de los requerimientos (a sus precios sombra) es igual al costo mínimo."]
    return dict(recursos=recursos, variables=variables, conclusion=conclusion)


def interpretacion_economica(mod, x, y, hc):
    titulo("INTERPRETACIÓN ECONÓMICA DEL DUAL")
    print("     Cada variable dual y_i es el PRECIO SOMBRA del recurso / requerimiento i:")
    print("     es lo que cambia Z* si el lado derecho b_i aumenta en una unidad")
    print("     (mientras la base óptima no cambie):   ΔZ ≈ y_i · Δb_i\n")
    it = calcular_interpretacion(mod, x, y, hc)
    for grupo in (it["recursos"], it["variables"]):
        for item in grupo:
            print(f"     • [{item['tag']}] " + item["lineas"][0])
            for l in item["lineas"][1:]:
                print("         " + l)
        print()
    for l in it["conclusion"]:
        print("     " + l)


# ═════════════════════════════════════════════════════════════════════════
#  Flujo completo de análisis
# ═════════════════════════════════════════════════════════════════════════
def preguntar_si(texto):
    try:
        return input(texto).strip().lower() in ("s", "si", "sí", "y", "yes")
    except EOFError:
        return False


def analizar(mod, paso_a_paso):
    mostrar_modelo(mod, "MODELO PRIMAL", "Z")
    ctl = Control(paso_a_paso)
    res = resolver(mod, ctl, "Z", mostrar_fe=True)
    imprimir_resultado(res, mod, "Z", "RESULTADO DEL PRIMAL")

    dual = construir_dual(mod)
    mostrar_modelo(dual, "MODELO DUAL", "W")
    mostrar_reglas_dual(mod)

    if res["estado"] == "optimo":
        titulo("SOLUCIÓN DUAL OBTENIDA DE LA TABLA ÓPTIMA DEL PRIMAL", "─")
        print("     π = C_B · B^-1 (de la última iteración del primal)")
        imprimir_vector("π", res["pi"])
        if mod.tipo == "min" or any(r < 0 for r in res["fe"]["r_fila"]):
            print("     (se ajusta el signo por Min → Max y por filas multiplicadas por -1)")
        for i, yi in enumerate(res["y"]):
            print(f"        y{i + 1} = {fmt(yi)}")

    ver = paso_a_paso and preguntar_si("\n  ¿Mostrar también las iteraciones del simplex revisado para el DUAL? (s/n): ")
    res_d = resolver(dual, Control(ver), "W", mostrar_fe=ver)
    imprimir_resultado(res_d, dual, "W", "RESULTADO DEL DUAL (resuelto con simplex revisado)")

    if res["estado"] == "optimo" and res_d["estado"] == "optimo":
        titulo("VERIFICACIÓN DEL TEOREMA DE DUALIDAD", "─")
        print(f"     Z* (primal) = {fmt(res['z'])}      W* (dual) = {fmt(res_d['z'])}      "
              + ("✔ iguales" if res["z"] == res_d["z"] else "✘ diferentes"))
        if res_d["x"] != res["y"]:
            print("     Nota: el dual tiene óptimos alternativos (primal degenerado); ambas soluciones duales")
            print("     dan el mismo W*. Para el análisis se usan los precios sombra de la tabla del primal.")
        hc = holguras_complementarias(mod, res["x"], res["y"])
        interpretacion_economica(mod, res["x"], res["y"], hc)
    elif res["estado"] == "no_acotado":
        print("\n     Como el primal es NO ACOTADO, el dual es INFACTIBLE (teorema de dualidad débil).")
    elif res["estado"] == "infactible":
        print("\n     Como el primal es INFACTIBLE, el dual es NO ACOTADO o también INFACTIBLE.")
    print()


# ═════════════════════════════════════════════════════════════════════════
#  Lectura y guardado de modelos
# ═════════════════════════════════════════════════════════════════════════
def num(t):
    """Convierte texto a fracción exacta, rechazando valores absurdos."""
    t = str(t).strip()
    if not t:
        raise ValueError("hay un valor vacío")
    if len(t) > 25:
        raise ValueError(f"el número '{t[:25]}…' es demasiado largo")
    # Un número es "a" o "a/b", donde a y b pueden ser enteros, decimales o con exponente
    # (Fraction("1.5/2") falla, por eso cada parte se convierte por separado).
    parte = r"[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d{1,2})?"
    if not re.fullmatch(rf"{parte}(/{parte})?", t):
        raise ValueError(f"'{t}' no es un número válido (usa enteros, decimales como 2.5 o fracciones como 1/3)")
    numerador, _, denominador = t.partition("/")
    if denominador and F(denominador) == 0:
        raise ValueError(f"'{t}' divide entre cero")
    return F(numerador) / F(denominador) if denominador else F(numerador)


def numeros(texto, cantidad=None):
    toks = texto.replace(",", " ").split()
    vals = [num(t) for t in toks]
    if cantidad is not None and len(vals) != cantidad:
        raise ValueError(f"se esperaban {cantidad} números y se recibieron {len(vals)}")
    return vals


def leer_restriccion(texto, n):
    texto = re.sub(r"(<=|>=|=<|=>|≤|≥|<|>|=)", r" \1 ", texto)
    toks = texto.replace(",", " ").split()
    pos = [k for k, t in enumerate(toks) if t in SIGNOS_VALIDOS]
    if len(pos) != 1:
        raise ValueError("debe haber exactamente un signo (<=, >= o =)")
    p = pos[0]
    coefs = [num(t) for t in toks[:p]]
    if len(coefs) != n:
        raise ValueError(f"se esperaban {n} coeficientes y se recibieron {len(coefs)}")
    if len(toks) != p + 2:
        raise ValueError("después del signo debe ir un solo número (lado derecho)")
    return coefs, SIGNOS_VALIDOS[toks[p]], num(toks[p + 1])


def leer_tipos(texto, n):
    toks = texto.replace(",", " ").split()
    if len(toks) != n:
        raise ValueError(f"se esperaban {n} tipos de variable")
    tipos = []
    for t in toks:
        if t.lower() not in TIPOS_VAR:
            raise ValueError(f"tipo de variable no reconocido: {t}  (usa >=0, <=0 o libre)")
        tipos.append(TIPOS_VAR[t.lower()])
    return tipos


def cargar_archivo(ruta):
    """
    Formato del archivo (las líneas con # son comentarios):
        max                 <- o min
        3 5                 <- coeficientes de la función objetivo
        1 0 <= 4            <- una restricción por línea: coeficientes signo lado_derecho
        0 2 <= 12
        3 2 <= 18
        vars: >=0 >=0       <- (opcional) >=0, <=0 o libre para cada variable
        nombres: x1 x2      <- (opcional) nombres de las variables
    """
    with open(ruta, encoding="utf-8") as f:
        lineas = [l.split("#")[0].strip() for l in f]
    lineas = [l for l in lineas if l]
    tipo = lineas[0].lower()
    if tipo not in ("max", "min"):
        raise ValueError("la primera línea debe ser 'max' o 'min'")
    c = numeros(lineas[1])
    n = len(c)
    A, signos, b, tipos, nombres = [], [], [], None, None
    for l in lineas[2:]:
        low = l.lower()
        if low.startswith("vars"):
            tipos = leer_tipos(l.split(":", 1)[1], n)
        elif low.startswith("nombres"):
            nombres = l.split(":", 1)[1].replace(",", " ").split()
            if len(nombres) != n:
                raise ValueError("la cantidad de nombres no coincide con la de variables")
        else:
            a, s, rhs = leer_restriccion(l, n)
            A.append(a); signos.append(s); b.append(rhs)
    if not A:
        raise ValueError("el modelo no tiene restricciones")
    return Modelo(tipo, c, A, signos, b, tipos, nombres)


def guardar_archivo(mod, ruta):
    with open(ruta, "w", encoding="utf-8") as f:
        f.write(f"{mod.tipo}\n")
        f.write(" ".join(str(x) for x in mod.c) + "\n")
        for i in range(mod.m):
            f.write(" ".join(str(x) for x in mod.A[i]) + f" {mod.signos[i]} {mod.b[i]}\n")
        f.write("vars: " + " ".join(mod.tipos_var) + "\n")
        f.write("nombres: " + " ".join(mod.nombres) + "\n")


def pedir(texto, convertir):
    while True:
        try:
            return convertir(input(texto))
        except (ValueError, ZeroDivisionError) as e:
            print(f"     ✘ Entrada inválida: {e}. Intenta de nuevo.")


def capturar_modelo():
    titulo("CAPTURA DEL MODELO")

    def tipo_ok(t):
        t = t.strip().lower()
        if t not in ("max", "min"):
            raise ValueError("escribe max o min")
        return t

    def entero_pos(t):
        v = int(t)
        if v <= 0:
            raise ValueError("debe ser mayor que 0")
        return v

    tipo = pedir("  ¿Maximizar o minimizar? (max/min): ", tipo_ok)
    n = pedir("  Número de variables de decisión: ", entero_pos)
    m = pedir("  Número de restricciones: ", entero_pos)
    nombres_txt = input(f"  Nombres de las variables (Enter = x1 ... x{n}): ").replace(",", " ").split()
    nombres = nombres_txt if len(nombres_txt) == n else None
    etiquetas = nombres or [f"x{j + 1}" for j in range(n)]
    print(f"\n  Coeficientes de la función objetivo ({' '.join(etiquetas)}). Se aceptan fracciones como 1/3.")
    c = pedir("  Z: ", lambda t: numeros(t, n))
    print("\n  Escribe cada restricción como:  coeficientes  signo  lado_derecho")
    print("  Ejemplo:   2 3 <= 10      1 -1 >= 2      1 1 = 5")
    A, signos, b = [], [], []
    for i in range(m):
        a, s, r = pedir(f"  R{i + 1}: ", lambda t: leer_restriccion(t, n))
        A.append(a); signos.append(s); b.append(r)
    print("\n  Signo de las variables: >=0, <=0 o libre.")
    tipos = pedir("  (Enter = todas >= 0): ", lambda t: leer_tipos(t, n) if t.strip() else None)
    return Modelo(tipo, c, A, signos, b, tipos, nombres)


# ═════════════════════════════════════════════════════════════════════════
#  Menú principal
# ═════════════════════════════════════════════════════════════════════════
def menu():
    global MODO_DECIMAL
    modelo = None
    while True:
        titulo("MÉTODO SIMPLEX REVISADO  ·  DUAL  ·  HOLGURAS COMPLEMENTARIAS")
        if modelo:
            print(f"     Modelo actual: {modelo.tipo.upper()} con {modelo.n} variables y {modelo.m} restricciones")
        print(f"     Formato numérico: {'decimales' if MODO_DECIMAL else 'fracciones'}\n")
        print("     1) Capturar un modelo por teclado")
        print("     2) Cargar un modelo desde archivo")
        print("     3) Resolver ITERACIÓN POR ITERACIÓN")
        print("     4) Resolver DIRECTO (solo el resultado final)")
        print("     5) Ver el modelo actual y su dual")
        print("     6) Guardar el modelo actual en un archivo")
        print("     7) Cambiar formato numérico (fracciones / decimales)")
        print("     0) Salir")
        try:
            op = input("\n  Opción: ").strip()
        except EOFError:
            return
        try:
            if op == "1":
                modelo = capturar_modelo()
                mostrar_modelo(modelo, "MODELO CAPTURADO", "Z")
            elif op == "2":
                ruta = input("  Ruta del archivo: ").strip().strip('"')
                modelo = cargar_archivo(ruta)
                mostrar_modelo(modelo, "MODELO CARGADO", "Z")
            elif op in ("3", "4", "5", "6") and modelo is None:
                print("\n     ✘ Primero captura o carga un modelo (opción 1 o 2).")
            elif op == "3":
                analizar(modelo, True)
            elif op == "4":
                analizar(modelo, False)
            elif op == "5":
                mostrar_modelo(modelo, "MODELO PRIMAL", "Z")
                mostrar_modelo(construir_dual(modelo), "MODELO DUAL", "W")
                mostrar_reglas_dual(modelo)
            elif op == "6":
                ruta = input("  Nombre del archivo (ej. modelo.txt): ").strip().strip('"')
                guardar_archivo(modelo, ruta)
                print(f"     ✔ Guardado en {ruta}")
            elif op == "7":
                MODO_DECIMAL = not MODO_DECIMAL
            elif op == "0":
                return
            else:
                print("     Opción no válida.")
        except (OSError, ValueError, ZeroDivisionError) as e:
            print(f"\n     ✘ Error: {e}")
        if op in ("3", "4", "5"):
            try:
                input("\n  [Enter] para volver al menú...")
            except EOFError:
                return


def main():
    global MODO_DECIMAL
    args = sys.argv[1:]
    if "--decimal" in args:
        MODO_DECIMAL = True
    archivos = [a for a in args if not a.startswith("--")]
    if not archivos:
        menu()
        return
    modelo = cargar_archivo(archivos[0])
    if "--pasos" in args:
        paso = True
    elif "--directo" in args:
        paso = False
    else:
        paso = preguntar_si("¿Resolver iteración por iteración? (s = paso a paso / n = directo): ")
    analizar(modelo, paso)


if __name__ == "__main__":
    main()
