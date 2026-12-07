#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Interfaz visual del Método Simplex Revisado.

    python app.py              -> abre http://localhost:8000 en el navegador
    python app.py --port 9000  -> otro puerto
    python app.py --no-browser -> no abrir el navegador automáticamente

Solo usa la librería estándar de Python. Los cálculos los hace simplex_revisado.py
(fracciones exactas); la página web (carpeta web/) solo los dibuja.
"""
import concurrent.futures
import json
import os
import re
import sys
import threading
import webbrowser
from fractions import Fraction
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import simplex_revisado as sr

DIR = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(DIR, "web")
EJEMPLOS = os.path.join(DIR, "ejemplos")

MAX_VARIABLES = 15
MAX_RESTRICCIONES = 15
TIEMPO_LIMITE = 60          # segundos (Klee-Minty con 15 variables: 32 767 iteraciones, ~25 s)
MAX_CUERPO = 200_000        # bytes de la petición

_pool = concurrent.futures.ThreadPoolExecutor(max_workers=4)


class ErrorModelo(ValueError):
    pass


# ─────────────────────────────────────────────────────────────────────────
#  Validación del modelo recibido desde la página
# ─────────────────────────────────────────────────────────────────────────
def validar_modelo(d):
    if not isinstance(d, dict):
        raise ErrorModelo("El modelo enviado no tiene el formato correcto.")
    tipo = str(d.get("tipo", "")).lower()
    if tipo not in ("max", "min"):
        raise ErrorModelo("El objetivo debe ser Max o Min.")
    c, A, signos, b = d.get("c"), d.get("A"), d.get("signos"), d.get("b")
    if not isinstance(c, list) or not isinstance(A, list) or not isinstance(signos, list) or not isinstance(b, list):
        raise ErrorModelo("Faltan datos del modelo.")
    n, m = len(c), len(A)
    if n < 1:
        raise ErrorModelo("El modelo necesita al menos una variable.")
    if m < 1:
        raise ErrorModelo("El modelo necesita al menos una restricción.")
    if n > MAX_VARIABLES or m > MAX_RESTRICCIONES:
        raise ErrorModelo(f"Máximo {MAX_VARIABLES} variables y {MAX_RESTRICCIONES} restricciones.")
    if len(signos) != m or len(b) != m:
        raise ErrorModelo("Cada restricción necesita su signo y su lado derecho.")

    def numero(valor, donde):
        try:
            return sr.num(valor)
        except ValueError as e:
            raise ErrorModelo(f"{donde}: {e}.")

    c = [numero(v, f"Función objetivo, coeficiente {j + 1}") for j, v in enumerate(c)]
    filas = []
    for i, fila in enumerate(A):
        if not isinstance(fila, list) or len(fila) != n:
            raise ErrorModelo(f"La restricción R{i + 1} debe tener {n} coeficientes.")
        filas.append([numero(v, f"R{i + 1}, coeficiente {j + 1}") for j, v in enumerate(fila)])
    sig = []
    for i, s in enumerate(signos):
        s = str(s).strip()
        if s not in sr.SIGNOS_VALIDOS:
            raise ErrorModelo(f"R{i + 1}: signo no válido '{s}'.")
        sig.append(sr.SIGNOS_VALIDOS[s])
    b = [numero(v, f"R{i + 1}, lado derecho") for i, v in enumerate(b)]

    tipos = d.get("tipos_var") or [">=0"] * n
    if not isinstance(tipos, list) or len(tipos) != n:
        raise ErrorModelo("Falta el tipo (≥0, ≤0, libre) de alguna variable.")
    tv = []
    for j, t in enumerate(tipos):
        t = str(t).strip().lower()
        if t not in sr.TIPOS_VAR:
            raise ErrorModelo(f"Tipo de variable no válido: '{t}'.")
        tv.append(sr.TIPOS_VAR[t])

    nombres = d.get("nombres") or [f"x{j + 1}" for j in range(n)]
    if not isinstance(nombres, list) or len(nombres) != n:
        raise ErrorModelo("Falta el nombre de alguna variable.")
    nombres = [str(v).strip() for v in nombres]
    for v in nombres:
        if not re.fullmatch(r"[A-Za-zÁÉÍÓÚáéíóúÑñ_][A-Za-z0-9ÁÉÍÓÚáéíóúÑñ_]{0,11}", v):
            raise ErrorModelo(f"Nombre de variable no válido: '{v[:20]}'. Usa letras y números "
                              "(máx. 12 caracteres, que empiece con letra).")
        if re.fullmatch(r"[seaSEA]\d+", v):
            raise ErrorModelo(f"El nombre '{v}' está reservado (s = holgura, e = exceso, a = artificial).")
    if len(set(nombres)) != n:
        raise ErrorModelo("Hay nombres de variables repetidos.")
    return sr.Modelo(tipo, c, filas, sig, b, tv, nombres)


# ─────────────────────────────────────────────────────────────────────────
#  Conversión a JSON (las fracciones viajan como texto exacto "3/2")
# ─────────────────────────────────────────────────────────────────────────
def a_json(o):
    if isinstance(o, Fraction):
        return str(o)
    if isinstance(o, sr.Modelo):
        return dict(tipo=o.tipo, c=a_json(o.c), A=a_json(o.A), signos=o.signos, b=a_json(o.b),
                    tipos_var=o.tipos_var, nombres=o.nombres, n=o.n, m=o.m)
    if isinstance(o, dict):
        return {str(k): a_json(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [a_json(v) for v in o]
    return o


def resumen_fe(fe):
    return dict(A=fe["A"], b=fe["b"], c=fe["c"], nombres=fe["nombres"], clase=fe["clase"],
                base0=[fe["nombres"][k] for k in fe["base0"]], notas=fe["notas"],
                signos=fe["signos"], min_a_max=fe["s_obj"] < 0)


def resumen_res(res):
    fe = res["fe"]
    r = dict(estado=res["estado"], it1=res.get("it1", 0), it2=res.get("it2", 0), notas=res.get("notas", []))
    if res["estado"] == "infactible":
        r["W"] = res["W"]
        return r
    r.update(base=[fe["nombres"][k] for k in res["base"]], B_inv=res["B_inv"], XB=res["XB"],
             redundantes=[f"R{i + 1}" for i in res.get("redundantes", [])])
    if res["estado"] == "no_acotado":
        r["entra"] = res["entra"]
        return r
    r.update(x=res["x"], z=res["z"], y=res["y"], pi=res["pi"], alternativo=res["alternativo"],
             degenerada=any(v == 0 for v in res["XB"]))
    return r


def resolver_todo(mod):
    ctl = sr.Control(False)
    reg_p, reg_d = [], []
    res = sr.resolver(mod, ctl, "Z", mostrar_fe=False, registro=reg_p)
    dual = sr.construir_dual(mod)
    res_d = sr.resolver(dual, ctl, "W", mostrar_fe=False, registro=reg_d)
    for reg in (reg_p, reg_d):
        for rec in reg:
            rec.pop("xcol", None)
    salida = dict(ok=True, primal=mod, dual=dual,
                  fe=resumen_fe(res["fe"]), fe_dual=resumen_fe(res_d["fe"]),
                  res=resumen_res(res), res_dual=resumen_res(res_d),
                  iter=reg_p, iter_dual=reg_d)
    if res["estado"] == "optimo" and res_d["estado"] == "optimo":
        hc = sr.calcular_holguras(mod, res["x"], res["y"])
        salida["holguras"] = hc
        salida["interpretacion"] = sr.calcular_interpretacion(mod, res["x"], res["y"], hc)
        salida["verificacion"] = dict(z=res["z"], w=res_d["z"], iguales=res["z"] == res_d["z"],
                                      y_difiere=res_d["x"] != res["y"])
    return a_json(salida)


def modelo_desde_texto(texto):
    lineas = [l.split("#")[0].strip() for l in texto.splitlines()]
    lineas = [l for l in lineas if l]
    if len(lineas) < 3:
        raise ErrorModelo("El archivo debe tener: max/min, coeficientes de Z y al menos una restricción.")
    tipo = lineas[0].lower()
    if tipo not in ("max", "min"):
        raise ErrorModelo("La primera línea debe ser 'max' o 'min'.")
    try:
        c = sr.numeros(lineas[1])
        n = len(c)
        A, signos, b, tipos, nombres = [], [], [], None, None
        for k, l in enumerate(lineas[2:], start=3):
            low = l.lower()
            if low.startswith("vars"):
                tipos = sr.leer_tipos(l.split(":", 1)[-1], n)
            elif low.startswith("nombres"):
                nombres = l.split(":", 1)[-1].replace(",", " ").split()
            else:
                try:
                    a, s, rhs = sr.leer_restriccion(l, n)
                except ValueError as e:
                    raise ErrorModelo(f"Línea '{l[:40]}': {e}.")
                A.append(a); signos.append(s); b.append(rhs)
    except ErrorModelo:
        raise
    except ValueError as e:
        raise ErrorModelo(str(e))
    return validar_modelo(dict(tipo=tipo, c=[str(v) for v in c], A=[[str(v) for v in f] for f in A],
                               signos=signos, b=[str(v) for v in b], tipos_var=tipos, nombres=nombres))


def listar_ejemplos():
    salida = []
    if not os.path.isdir(EJEMPLOS):
        return salida
    for nombre in sorted(os.listdir(EJEMPLOS)):
        if not nombre.endswith(".txt"):
            continue
        try:
            with open(os.path.join(EJEMPLOS, nombre), encoding="utf-8") as f:
                texto = f.read()
            descripcion = next((l.lstrip("# ").strip() for l in texto.splitlines() if l.startswith("#")), "")
            salida.append(dict(archivo=nombre, descripcion=descripcion,
                               modelo=a_json(modelo_desde_texto(texto))))
        except Exception:
            continue
    return salida


# ─────────────────────────────────────────────────────────────────────────
#  Servidor HTTP
# ─────────────────────────────────────────────────────────────────────────
class Manejador(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=WEB, **kwargs)

    def log_message(self, formato, *args):
        pass  # consola limpia

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, obj, codigo=200):
        datos = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(datos)))
        self.end_headers()
        self.wfile.write(datos)

    def do_GET(self):
        if self.path.startswith("/api/ejemplos"):
            return self._json(dict(ok=True, ejemplos=listar_ejemplos()))
        return super().do_GET()

    def do_POST(self):
        try:
            largo = int(self.headers.get("Content-Length", 0))
            if largo > MAX_CUERPO:
                return self._json(dict(ok=False, error="La información enviada es demasiado grande."))
            cuerpo = self.rfile.read(largo).decode("utf-8", errors="replace")
            datos = json.loads(cuerpo) if cuerpo else {}
            if self.path.startswith("/api/resolver"):
                mod = validar_modelo(datos.get("modelo"))
                futuro = _pool.submit(resolver_todo, mod)
                try:
                    return self._json(futuro.result(timeout=TIEMPO_LIMITE))
                except concurrent.futures.TimeoutError:
                    return self._json(dict(ok=False, error="El cálculo tardó demasiado y se canceló."))
            if self.path.startswith("/api/texto"):
                mod = modelo_desde_texto(str(datos.get("texto", ""))[:MAX_CUERPO])
                return self._json(dict(ok=True, modelo=a_json(mod)))
            return self._json(dict(ok=False, error="Ruta desconocida."), 404)
        except ErrorModelo as e:
            return self._json(dict(ok=False, error=str(e)))
        except json.JSONDecodeError:
            return self._json(dict(ok=False, error="Petición con formato incorrecto."))
        except RuntimeError as e:
            return self._json(dict(ok=False, error=str(e)))
        except Exception as e:  # nunca tumbar el servidor
            return self._json(dict(ok=False, error=f"Error inesperado: {type(e).__name__}: {e}"))


def main():
    args = sys.argv[1:]
    puerto = 8000
    if "--port" in args:
        puerto = int(args[args.index("--port") + 1])
    host = "0.0.0.0" if "--host-all" in args else "127.0.0.1"
    servidor = None
    for p in range(puerto, puerto + 20):
        try:
            servidor = ThreadingHTTPServer((host, p), Manejador)
            puerto = p
            break
        except OSError:
            continue
    if servidor is None:
        print("No se encontró un puerto libre.")
        return
    url = f"http://127.0.0.1:{puerto}"
    print("═" * 60)
    print("  Método Simplex Revisado — interfaz visual")
    print(f"  Abre en el navegador:  {url}")
    print("  (Ctrl + C para detener)")
    print("═" * 60)
    if "--no-browser" not in args:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor detenido.")


if __name__ == "__main__":
    main()
