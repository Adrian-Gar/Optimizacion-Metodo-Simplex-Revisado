# Método Simplex Revisado · Dual · Holguras Complementarias

Programa para resolver **cualquier modelo de Programación Lineal** con el **método simplex revisado**
(dos fases), que además construye y resuelve el **modelo dual**, verifica el **teorema de holguras
complementarias** y da la **interpretación económica** (precios sombra).

Todos los cálculos se hacen con **fracciones exactas** (sin errores de redondeo).
Solo necesita **Python 3.8+**; no hay que instalar ninguna librería.

## Cómo ejecutarlo

### Interfaz visual (recomendada)
```bash
python app.py
```
Se abre el navegador en `http://127.0.0.1:8000` (si el puerto está ocupado usa el siguiente).
Para detenerlo: `Ctrl + C` en la terminal.

### Versión de consola
```bash
python simplex_revisado.py                                      # menú interactivo
python simplex_revisado.py ejemplos/01_maximizar.txt --pasos    # iteración por iteración
python simplex_revisado.py ejemplos/01_maximizar.txt --directo  # solo el resultado final
```

### Con Docker (opcional)
```bash
docker build -t simplex .
docker run --rm -p 8000:8000 simplex
```
y abrir `http://localhost:8000`.

## Qué hace

| Pestaña | Contenido |
|---|---|
| ① Forma estándar | Holguras, excesos, artificiales, variables ≤0 / libres, filas con lado derecho negativo, Min → Max |
| ② Iteraciones | Paso a paso (◀ ▶, teclado, reproducción automática): base, **B**, **B⁻¹**, X_B = B⁻¹b, π = C_B·B⁻¹, costos reducidos z_j − c_j, columna α = B⁻¹a_k, razón mínima, matriz elemental **E** (B⁻¹ nueva = E·B⁻¹). Variable que entra en verde, la que sale en rojo y el pivote en naranja. Para el primal **y** para el dual |
| ③ Resultado | Solución óptima, tabla final, avisos (óptimos alternativos, degeneración, redundancia) |
| ④ Modelo dual | Construcción del dual, correspondencia de signos, precios sombra desde B⁻¹ y resolviendo el dual, Z* = W* |
| ⑤ Holguras complementarias | yᵢ·sᵢ = 0 y xⱼ·tⱼ = 0 con verificación |
| ⑥ Interpretación económica | Recursos escasos / abundantes, cuánto vale una unidad extra, costos reducidos |

Con **2 variables** dibuja la región factible y el **recorrido del simplex** de vértice en vértice,
junto con la recta de Z que pasa por el punto de cada iteración.

## Casos especiales que maneja
- Maximizar / minimizar; restricciones ≤, ≥, =; lados derechos negativos.
- Variables ≥ 0, ≤ 0 o libres.
- **Infactible** (Fase 1 termina con W > 0) y **no acotado** (ningún α > 0).
- **Óptimos alternativos**, **degeneración** y **restricciones redundantes**.
- **Ciclaje**: si una base se repite, se detecta y se cambia a la regla de Bland (ver ejemplo 6, Beale).
- Validación de entradas: letras, `1/0`, celdas vacías (= 0), nombres repetidos o reservados, tamaños excesivos.

## Formato de archivo `.txt`
```
max                 # o min
3 5                 # coeficientes de Z
1 0 <= 4            # coeficientes  signo  lado derecho
0 2 <= 12
3 2 <= 18
vars: >=0 >=0       # opcional (>=0, <=0, libre)
nombres: x1 x2      # opcional
```
Se aceptan decimales (`0.4`) y fracciones (`1/3`). En la carpeta `ejemplos/` hay 11 modelos de prueba.

## Archivos
- `simplex_revisado.py`: motor de cálculo (simplex revisado, dual, holguras, interpretación) y versión de consola.
- `app.py`: servidor web local (librería estándar de Python).
- `web/`: interfaz (HTML, CSS y JavaScript sin dependencias).
- `ejemplos/`: modelos de prueba.
