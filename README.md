# Barrio Bajo: Madrid 1985

Aventura 3D por capítulos, con conducción arcade y estética de barrio español de los ochenta. Recorre un distrito ficticio de Madrid, ayuda a tu cuadrilla y a los chavales del barrio, busca coches de época y decide cuándo bajar el ritmo. La ciudad, la trama, los nombres y los vehículos son ficticios; no es un producto oficial ni está afiliado a ninguna saga.

## Requisitos

- Node.js 22 o compatible con Vite 6.
- Navegador moderno con WebGL habilitado.
- No se requiere servidor de juego, API, cuenta ni conexión una vez cargada la página. La partida se guarda en el dispositivo.

## Instalación y desarrollo

```bash
npm install
npm run dev
```

Vite anuncia la dirección local; el juego se sirve bajo `/El-torete/` para mantener la misma base que GitHub Pages.

```bash
npm test            # pruebas de guardado, economía, misiones y movimiento
npm run typecheck   # TypeScript estricto
npm run lint        # ESLint
npm run build       # comprobación de tipos + build de producción en dist/
npm run preview     # previsualizar dist/ en local
npm run build:aventurero  # regenerar el GLB optimizado del protagonista
npm run format      # aplicar Prettier
npm run format:check
```

## Publicar en GitHub Pages

El workflow `.github/workflows/deploy.yml` valida y construye el proyecto en cada push a `main` y despliega `dist/` con las acciones oficiales (`configure-pages`, `upload-pages-artifact` y `deploy-pages`). Antes de publicar, `scripts/verify-build.mjs` comprueba que `dist/index.html` solo referencia los assets compilados y no el código fuente de `src/`, que es el fallo que dejaba la web en blanco.

Configuración requerida en GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**. Si el sitio está en _Deploy from a branch_, Pages publica el código fuente tal cual (no ejecuta Vite) y el navegador recibe `/src/main.ts`, un TypeScript que no puede ejecutar. La ruta base de Vite es `/El-torete/`; si el repositorio cambia de nombre, actualiza `base` en `vite.config.ts`.

## Cómo jugar

La selección de idioma aparece antes del menú la primera vez. Elige Español, Français, English o Português; la preferencia queda guardada.

**PC**

- `W A S D`: desplazarte / acelerar y girar al conducir.
- Ratón: orientar la cámara (haz clic sobre el juego para capturar el puntero).
- `E`: hablar, interactuar, subir/bajar o vender en el desguace.
- `F`: iniciar el puenteo del vehículo cercano.
- `Espacio`: saltar a pie; freno de mano al conducir; detener el pulso en la zona verde durante el puenteo.
- `Shift`: correr. `G`: golpe cuerpo a cuerpo. `Q`: lanzar un refresco para reducir una estrella de búsqueda; solo se consume si te persigue la policía. `Esc`: pausa/cerrar panel.

**Móvil o tableta**

Pulsa **V** o el botón **3ª/1ª** del HUD para alternar entre cámara de persecución y primera persona. En pantallas táctiles los joysticks son flotantes: mantén pulsada la mitad **izquierda** de la pantalla y aparece bajo el dedo el stick de movimiento (dirección al conducir); mantén pulsada la mitad **derecha** y aparece el stick de cámara (en primera persona también inclina la vista). Ambos desaparecen al soltar. Al conducir, el eje horizontal del stick izquierdo dirige, el vertical acelera/frena y los pedales independientes permiten acelerar o frenar mientras giras. Los vehículos en marcha sueltan humo por el escape, más denso al acelerar desde parado; el minimapa marca la ruta del objetivo.

**Primeros encargos**

1. Sal del hogar católico Santa María, lee el tutorial de controles y busca a Lolo en la plaza.
2. Acércate a un vehículo aparcado, pulsa `F` y detén el pulso dentro de la franja verde. Llévalo al desguace del sur y vende a baja velocidad.
3. En el puesto de la Puri compra pan y un refresco; entrégalos en el hogar de los chavales.
4. Recoge el sobre en el taller del este y llega a la salida del sur.

**Servicios y encargos opcionales**

- La gasolinera está al este de la plaza central; detén un coche junto al surtidor y pulsa `E`. Los depósitos son de 15 L (moto), 50 L (turismos) o 65 L (furgoneta y todoterreno). Se consume según la distancia recorrida, a 4–12 L/100 km según el tipo; llenar cuesta 8 ptas/L. El HUD muestra litros. El mapa representa distancias cortas en metros, por lo que un depósito dura muchas vueltas.
- En el taller del oeste puedes reparar, cambiar entre cuatro colores y mejorar una vez el motor. Detente junto al marcador y pulsa `E`. En el taller, la gasolinera y el desguace puedes elegir bajar del vehículo desde el menú de servicio.
- El banco del norte y la joyería del sur ofrecen un atraco simplificado y único cada uno: recompensa inmediata y dos estrellas. Rafa y Carmen, en el norte, proponen dos encargos de reparto consecutivos.
- Junto al hogar hay una caja de ejemplo: `E` para cogerla o soltarla y `G` para lanzarla. Se rompe al chocar contra un edificio y se repara con `E`. No todos los objetos del escenario son interactivos.

La tasación del coche considera modelo, rareza, estado, calor policial y capítulo. El nivel de búsqueda sube con delitos y desciende tras alejarse de la zona. Durante una persecución puedes lanzar una lata con `Q` para bajar una estrella; si gastas el refresco destinado a la entrega, compra otro. También puedes explorar el distrito, comprar otros alimentos y conducir nueve modelos ficticios.

## Partidas y privacidad

- **Partida rápida** y autoguardado: `localStorage` como respaldo y `IndexedDB` como almacén principal cuando está disponible.
- Diez ranuras independientes, carga y guardado manual; desde pausa abre **Partidas guardadas** para guardar una copia en otra ranura. La ranura activa y la partida rápida se actualizan al completar misiones, al cambiar el dinero y periódicamente. Si fallan tanto IndexedDB como localStorage, el juego muestra un aviso en lugar de confirmar el guardado.
- Exportación e importación de partidas JSON desde **Partidas guardadas**.
- Idioma, calidad gráfica y remapeo de teclas permanecen en `localStorage`.
- No se envían datos a servicios externos ni se necesita Supabase/backend.

## Alcance de la simulación

El movimiento usa aceleración, frenado, salto con gravedad, colisiones aproximadas con edificios y vehículos, y peatones que evitan al jugador y las fachadas. Los cuerpos siguen siendo modelos animados: no hay simulación ragdoll ni colisiones independientes por extremidad. Los atracos y la caja son mecánicas sencillas, no sistemas generales de destrucción o interacción con todos los objetos. Los números de consumo y capacidad son aproximaciones por categoría, no datos específicos de modelos reales.

## Arquitectura

```text
src/
  core/        app, store, loop/entrada, i18n, calidad, logger, guardado, errores
  scenes/      pantalla de idioma, menú, ajustes, ranuras, escena de juego y ciudad
  entities/    jugador humanoide articulado, vehículos, tráfico y multitud
  systems/     misiones, economía, reputación y búsqueda policial
  ui/          HUD, diálogos, menús y tema CRT
  data/        vehículos, mercado, capítulos y traducciones JSON
  style.css   interfaz adaptable, controles táctiles y efectos retro ligeros
public/       archivos estáticos de Pages
```

## Decisiones técnicas y optimizaciones

- **Three.js + TypeScript estricto + Vite**, sin framework de UI ni backend. Las pantallas se cargan con `import()` y la salida se minifica; Three.js va en un chunk separado.
- El protagonista usa el GLB **riggeado** del aventurero: conserva sus 78 190 triángulos, tres texturas, 22 huesos Mixamo y siete clips CC0 (Meshopt + cuantización, sin simplificar). Se reutilizan `idle`, `walk`, `run`, `jump` y `wave` (como `talk`), y se generan `sit`, `crouch` y `punch` sobre el mismo esqueleto. Los vecinos, peatones y conductores del tráfico conservan el modelo anterior y sus animaciones Mixamo retargeteadas.
- Ciudad modular con fachadas procedurales, asfalto, aceras, pasos de cebra, comercios y mobiliario urbano, con niebla para acotar el horizonte. Los edificios, ventanas y vegetación repetida usan `InstancedMesh`; los viandantes comparten seis instancias animadas y los vehículos usan `LOD`.
- Vehículos con carrocería volumétrica, cristales, llantas, retrovisores, pintura con reflejos y ruedas directrices animadas; geometría estática fusionada para reducir llamadas de dibujo.
- Tráfico con un pool fijo reutilizable y colisiones; lluvia como un único buffer de puntos. No se cargan modelos ni texturas remotas, de modo que no hay peticiones de assets de terceros ni problemas de CORS.
- Perfil automático a partir de WebGL, memoria/CPU disponibles y renderer GPU cuando el navegador lo expone. Los perfiles manuales controlan escala de render, distancia, sombras, tráfico, peatones, efecto CRT y límite de FPS. La escala dinámica puede bajar o subir según el rendimiento medido.
- Renderizado con `requestAnimationFrame`, pausa al ocultar la pestaña, resize con debounce, controles Pointer Events y liberación de geometrías/materiales al salir de la escena. Sombras desactivadas en el perfil bajo.
- i18n propio con JSON semántico para los cuatro idiomas; store pequeño para el estado compartido y logger configurable con `localStorage` (`bb85.log-level`: `debug`, `info`, `warn` o `error`).

El objetivo es mantener el arranque y la carga de la ciudad ligeros y sostener al menos 30 FPS en hardware móvil medio, pero el rendimiento real depende del navegador, GPU, temperatura y resolución del dispositivo. Usa **Ajustes → Perfil gráfico → Bajo** si aparecen tirones; el panel opcional muestra FPS y llamadas de dibujo.

## Checklist de QA manual

- [ ] Primera carga: selector de idioma antes del menú; elección persiste tras recargar.
- [ ] Cambiar entre Español, Français, English y Português; revisar menús, diálogo y misiones.
- [ ] Probar perfil Bajo/Medio/Alto/Ultra, sombras, distancia, densidad, efecto CRT y escala dinámica.
- [ ] Remapear una tecla, cancelar con `Esc` y restaurar las teclas por defecto.
- [ ] A pie: hablar con Lolo, caminar/correr, saltar, agacharse con `C`, dar un golpe y usar `Q` durante una persecución; verificar que el refresco se consume y baja una estrella, pero no se gasta sin búsqueda activa.
- [ ] En móvil/tableta: probar el botón táctil de desvío, su contador de refrescos y el resto de acciones.
- [ ] Forzar un coche con el minijuego, conducir, dañar y venderlo en el desguace; comprobar tasación y estrellas.
- [ ] Comprar pan y refresco en el mercado y entregarlos en el hogar; verificar recompensa y capítulo siguiente.
- [ ] Completar los cinco capítulos hasta la salida; probar búsqueda policial de día/noche y lluvia.
- [ ] Guardar/cargar las diez ranuras, usar la partida rápida, exportar/importar JSON y recargar la página.
- [ ] Abrir en Android con orientación vertical y horizontal; comprobar joystick, botones, safe areas y pausa al cambiar de pestaña.

## Créditos y licencia

Hecho con [Three.js](https://threejs.org/), Vite y TypeScript. Los nombres, personajes y vehículos son originales y ficticios. Licencia MIT; consulta `LICENSE`.
