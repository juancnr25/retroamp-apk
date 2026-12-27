# JcMUsiC 3.1.1 (antes RetroAmp) · APK con Capacitor compilada en GitHub Actions

Reproductor de música con ecualizador, radios del Perú y videos de YouTube sin anuncios, con subtítulos, doblaje al español latino y descargas.

**Descarga directa de la última APK:** https://github.com/juancnr25/retroamp-apk/releases/latest/download/JcMUsiC.apk
**PWA:** https://juancnr25.github.io/retroamp-apk/

## Correcciones de la 3.1.1

- **YouTube en iPhone:** los controles de la app tapaban el botón de YouTube y el video no arrancaba. iOS exige un toque dentro del reproductor de YouTube, así que ahora nada va encima del video. El reproductor se conserva entre un video y otro.
- Botón **Abrir en YouTube** para los videos cuyo autor no permite verlos en otras páginas.
- **Títulos largos (también en la APK):** corrían los controles del video hacia la derecha y dejaban fuera de la pantalla la duración y el botón de pantalla completa.

## Novedades de la 3.1

### Salida: torres LG XBOOM, Sony, JBL y audífonos

En el reproductor, toca el nombre del parlante (arriba, bajo el título) o entra a **Sonido, Salida**.

- **Perfiles:** Torre LG XBOOM, Torre Sony, JBL PartyBox, Parlante portátil, Audífonos, Parlante del celular y Sin perfil. Cada uno quita las frecuencias que ese parlante no reproduce, junta los graves en mono en las torres y agrega armónicos de graves en los portátiles.
- **Android reconoce el equipo** por su nombre Bluetooth, sin pedir permisos nuevos, y recuerda el ajuste de cada uno. Si no lo conoce, pregunta una vez.
- **iPhone** no informa a una página qué parlante está conectado: se elige a mano y queda guardado.
- **Potencia:** Natural, Fiesta o Máxima (compresión en 3 bandas ligadas, para no cambiarle el tono a la canción).
- **Protección siempre activa:** el limitador nuevo (`maestro.js`, AudioWorklet) mide el pico real según ITU-R BS.1770 y no deja pasar de -1 dBTP. Reemplaza al interruptor Limitador de la 3.0, que en canciones fuertes dejaba picos de hasta +0,5 dBTP con el volumen de la app al 100 %.
- Avisa cuando los graves de la app y el refuerzo del equipo (Sound Boost, ULT, MEGA BASS, Bass Boost) se pueden sumar.

| Perfil | Corte | Graves en mono | Armónicos | Potencia inicial |
|---|---|---|---|---|
| Torre LG XBOOM | 35 Hz | sí | no | Fiesta |
| Torre Sony | 32 Hz | sí | no | Fiesta |
| JBL PartyBox | 38 Hz | sí | no | Fiesta |
| Parlante portátil | 55 Hz | sí | sí | Fiesta |
| Audífonos | 18 Hz | no | no | Natural |
| Parlante del celular | 90 Hz | no | sí | Fiesta |

### Radio

- Las 13 emisoras principales aparecen al instante. Antes la lista quedaba vacía hasta que respondía el directorio, a veces más de 8 segundos.

### iPhone y iPad

- Abre la página en Safari, toca Compartir y **Agregar a inicio**. Desde ese ícono la app usa toda la pantalla.
- La música sigue con la pantalla bloqueada y pasa sola a la siguiente, con controles en la pantalla de bloqueo. En iOS 17.4 o anterior el sistema calla el ecualizador al bloquear: la app sigue por un reproductor simple y vuelve al ecualizador cuando la abres.
- El interruptor de silencio ya no calla la música.
- Las radios suenan directo, sin ecualizador ni perfil de salida: Safari no entrega a la app el sonido de una señal en vivo.
- El volumen se maneja con los botones del equipo: iOS no deja que una página lo cambie.

## Novedades de la 3.0

Se instala encima de la 2.3 y conserva canciones, listas, radios, videos, ecualizador y la canción que tenías a medias.

### Interfaz

- Cuatro secciones abajo: **Inicio, Biblioteca, Radio y YouTube**. El reproductor queda como una barra y se abre a pantalla completa al tocarlo. Se cierra deslizando hacia abajo.
- **Inicio** con lo escuchado hace poco, lo más repetido, tus artistas, tus radios y lo recién agregado.
- **Biblioteca** por canciones, artistas, álbumes, listas, carpetas, YouTube, videos y radios. Ordena también por más escuchadas.
- **Reproductor** con carátula, espectro o letra. Sin carátula muestra un disco que gira mientras suena. El fondo toma el color de la carátula.
- **Lupa** que busca en canciones, artistas, álbumes, listas y radios, y salta a YouTube.
- Mantén presionada una canción para elegir varias.
- Títulos limpios: separa "Artista - Tema (Official Video)" y descarta etiquetas de programas de descarga. **Editar** en el menú de cada canción corrige lo que falte. El archivo del teléfono no se modifica.
- Las barras del sistema toman el color de la app.

### Reproducción

- La música del teléfono empieza al instante: se lee por tramos desde el servidor interno y ya no se copia entera a la memoria.
- Paso de una canción a otra sin silencio, o con fundido de 2 a 10 segundos (Ajustes, Música).
- **Volumen parejo**: mide la sonoridad de cada canción y la acerca a -13 LUFS (entre -9 y +6 dB). Se apaga en Sonido, Efectos.
- **Cola** visible: reproducir a continuación, ordenar arrastrando, quitar con deshacer y guardar como lista.
- Favoritas, historial, velocidad de 0,75x a 2x y apagado al terminar la canción.
- Una canción dañada ya no corta la música: avisa y sigue la próxima.
- Letras sincronizadas de LRCLIB y carátulas de MusicBrainz y Cover Art Archive. La app envía a esos servicios el título y el artista de la canción que suena. Se apaga en Ajustes, Música.

### Android

- Controles en la notificación, la pantalla de bloqueo, los audífonos Bluetooth y el auto: anterior, pausa, siguiente, avance y favorita (`PlaybackService.java`, con `MediaSession`).
- La música y el video se pausan al desconectar los audífonos.
- Las radios pasan por el servidor interno (ruta `/radio`): arrancan al primer intento, con ecualizador y con el título del tema al aire. Antes el primer intento fallaba siempre y sumaba unos 5 segundos.
- Carátulas leídas de los archivos y guardadas en caché (`ArtLoader.java`, ruta `/art` de `LocalServer.java`).

### Código

`app.js` pasó de 2138 líneas a módulos: `core` (base), `library` (biblioteca), `player` (reproducción), `engine` (audio), `pages` y `views` (páginas), `now` (reproductor), `sound`, `online` (radio y YouTube), `settings`, `art` y `lyrics`. Las listas dibujan solo las filas visibles.

## Novedades de la 2.1

- **Arreglo: los videos descargados se quedaban cargando.** El reproductor recibía el archivo por intercepción del WebView y nunca llegaba a leerlo. Ahora la app levanta un servidor interno en `127.0.0.1` protegido con clave aleatoria (`LocalServer.java`) que entrega videos guardados y video de YouTube con soporte completo de saltos. Si ese servidor falla, la app usa el método anterior sola, y si ambos fallan muestra el error exacto en pantalla.
- **Inicio de YouTube.** La pestaña YouTube abre un feed "Para ti" con Música, Ciencia, Tecnología, IA y Terror. Música incluye artistas de tu biblioteca. El feed aprende: lo que miras o escuchas sube ese tema, y **No me interesa** (menú ⋯) lo oculta. Con el lápiz agregas temas propios, ocultas los que no quieres o reinicias lo aprendido. Las recomendaciones se renuevan cada 3 horas o al tocar actualizar.
- **Panel arrastrable** (reemplazado en la 3.0 por el reproductor a pantalla completa). Arrastra la barrita sobre las pestañas hacia arriba: la lista cubre el reproductor hasta donde la sueltes y la app recuerda esa altura. Un toque la sube o la baja del todo.

## Novedades de la 2.0

- **Nuevo nombre: JcMUsiC.** El identificador interno sigue siendo `com.jc.retroamp`, así que la APK se instala encima de RetroAmp y conservas biblioteca, listas y descargas.
- **Video de YouTube sin anuncios hasta 1080p.** En la pestaña YouTube toca **Video**. La app pide la imagen (H.264) y el sonido por separado, como los entrega YouTube en alta calidad, y los reproduce sincronizados. Toca **Calidad** para cambiar entre 1080p, 720p, 480p y 360p sin perder el punto donde vas.
- **Subtítulos.** Toma las pistas del video y, si el video está en otro idioma, pide a YouTube la traducción al español (`es-419` cuando existe).
- **Doblaje al español latino.** Si el video está en otro idioma:
  1. Si YouTube ya trae doblaje oficial en español, la app usa esa pista.
  2. Si no, une los subtítulos traducidos en frases y los lee con la voz de Google del teléfono, sincronizados con el video. La voz original queda de fondo al 15 % (lo cambias en **Voz original**).
  Sin subtítulos no hay doblaje: YouTube no entrega texto para traducir.
- **Descargas de video.** Botón **Descargar** en el video o menú ⋯ de un resultado. La app baja imagen y sonido por tramos, los une con el códec nativo de Android (sin recomprimir) y guarda un MP4 en **Películas/JcMUsiC**. Los subtítulos y la miniatura quedan guardados, así que el video se mira sin internet con subtítulos y doblaje.
- **Pestaña Videos** con lo descargado, el progreso de las descargas en curso y la opción de borrar.
- **Pantalla completa horizontal**, doble toque a los lados para ±10 s y pantalla siempre encendida mientras ves un video.
- **Botón Atrás de Android**: cierra el menú o el video abierto. Si no hay nada abierto, manda la app al fondo sin cortar la música (antes la cerraba).
- La música de YouTube ya no toma por error una pista doblada cuando el video trae varios idiomas.

### Ajustes, sección Video

Calidad máxima, subtítulos, doblaje automático, preferir doblaje oficial de YouTube, voz del doblaje (EE. UU., México y otras que tenga tu teléfono), velocidad de la voz y volumen de la voz original. **Probar voz** te deja escucharla.

Si la voz suena en inglés o no suena: Ajustes de Android → Sistema → Idioma → Texto a voz → Motor de Google → Instalar datos de voz → Español (Estados Unidos).

### Diagnóstico

**Ajustes → Probar YouTube directo** ahora revisa también el video: calidades disponibles, pistas de audio, pistas de subtítulos y si la traducción al español responde.

## Funciones nativas

- **YouTube directo**: la app habla con YouTube desde tu teléfono. `YtProxy.java` entrega audio y video con soporte de adelantar y retroceder.
- **Videos descargados**: `VideoDownloader.java` (descarga por tramos + MediaMuxer) y `MediaProxy.java` (los reproduce dentro de la app con soporte de Range).
- **Voz de doblaje**: TextToSpeech de Android en `RetroNativePlugin.java`.
- **Escanear música**: lee toda la música del teléfono (MediaStore) sin copiarla.
- **Servicio en primer plano**: la música sigue sonando con la pantalla apagada.
- **Firma fija** (`signing/debug.keystore`): cada APK nueva se instala encima de la anterior.

## Cambios de la 1.2.2

- Ritmo Romántica y las demás radios de CRP vuelven a sonar. El directorio tenía enlaces de Mediastream con sesión temporal (parámetros `ote`, `listenerId`) que ya vencieron. La app ahora extrae el identificador fijo de la emisora y usa su enlace estable (`mdstrm.com/audio/<id>/icecast.audio`).
- Lista propia de 13 radios peruanas con enlaces estables: Ritmo Romántica, Moda, Oxígeno, Radiomar, La Inolvidable, Nueva Q, Planeta, Corazón, Studio 92, Felicidad, Onda Cero, RPP y Exitosa. Funciona aunque el directorio no responda.
- Si el proxy de la app no logra conectar, se prueba la conexión directa y, como último recurso, el modo simple (suena sin ecualizador).
- Si una radio falla, debajo de la lista aparece el detalle técnico de cada intento.

## Cambios de la 1.2.1

- Arreglo del error "código 4" en radios. Las emisoras de CRP (Ritmo Romántica, Radiomar y otras) figuran en el directorio con enlaces HLS de Mediastream (`live.m3u8`), que el reproductor no acepta directo.
- Ahora cada radio prueba en orden: el audio continuo de Mediastream (`icecast.audio`), el enlace original, respaldos de StreamTheWorld para Ritmo Romántica y, al final, la lista HLS con el decodificador hls.js.
- La app recuerda qué fuente funcionó en cada emisora y la prueba primero la próxima vez.

## Cambios de la 1.2

**Audio fluido**
- La reverb y el expansor estéreo dejan de consumir CPU cuando están apagados. Antes la reverb trabajaba aunque estuviera en 0 %.
- Pausar, reanudar, cambiar de canción y activar efectos ahora usan fundidos de 15 a 60 ms: se acabaron los clics.
- YouTube prepara la canción completa antes de sonar y descarga la siguiente mientras escuchas. Un bajón de internet ya no corta la música. Se puede desactivar en Ajustes.
- El visualizador corre a 30 cuadros por segundo y sin sombras: libera CPU para el audio.
- El proceso que reproduce el audio tiene prioridad alta frente al ahorro de energía de MIUI, y el audio se reanuda solo si el sistema lo suspende.

**Radios del Perú**
- Pestaña Radio con las emisoras peruanas del directorio Radio Browser. Ritmo Romántica, La Zona, Moda, Oxígeno, RPP, Exitosa y otras conocidas aparecen primero.
- Muestra la canción que suena en la radio (cuando la emisora la envía), favoritas con estrella y búsqueda por nombre.
- Si la señal se cae, la app se reconecta sola hasta 4 veces.
- El ecualizador y los efectos también funcionan con la radio.

## Cambios de la 1.1.1

- La app cabe completa en pantalla en teléfonos con letra grande o tamaño de pantalla ampliado (MIUI/HyperOS). Antes el reloj del display empujaba el diseño hacia los costados.
- El texto del sistema se limita a 115 % dentro de la app para conservar el diseño.
- Al elegir una canción que tarda en cargar (YouTube o formato raro), la anterior se detiene. Antes su final podía saltar a otra pista y descartar tu elección.
- Los avisos de abajo ya no bloquean los toques sobre la lista.

## Cambios de la 1.1

- YouTube funciona sin configurar nada. Si YouTube cambia su sistema, editas `yt-clients.json` en tu repositorio y la app lo descarga sola (una vez al día o con Ajustes > Actualizar clientes). No necesitas recompilar.
- Ajustes > Probar YouTube directo muestra qué cliente funcionó o el motivo exacto del fallo.
- Interfaz nueva: el ecualizador, los efectos y el volumen viven en paneles que abres con los botones Sonido y Volumen. Los deslizadores solo cambian si arrastras, un toque accidental no los mueve. El candado de arriba bloquea toda la pantalla (para el bolsillo); se desbloquea manteniendo presionado.

**Importante si ya instalaste la 1.0:** la 1.0 se firmó con una llave temporal. Desinstálala una sola vez antes de instalar la 1.1. Desde la 1.1 las actualizaciones se instalan encima.

**Repositorio público o privado:** `yt-clients.json` se descarga desde `raw.githubusercontent.com`, y eso solo funciona si el repositorio es público. Si lo prefieres privado, la app usa la configuración incluida y puedes pegar otra dirección en Ajustes. La llave de `signing/` es de depuración: sirve para tus equipos, no la uses para publicar en Play Store.

## Compilar la APK en GitHub (desde el celular o la PC)

1. Crea un repositorio nuevo en github.com, por ejemplo `retroamp-apk`.
2. Sube el contenido de esta carpeta a la raíz del repo: `www/`, `native/`, `scripts/`, `android-res/`, `signing/`, `server/`, `package.json`, `capacitor.config.json`, `yt-clients.json`.
3. La carpeta `.github` empieza con punto y muchos exploradores de Android la ocultan. Si no la ves, créala desde GitHub:
   Add file → Create new file → nombre `.github/workflows/build-apk.yml` → pega el contenido del archivo `build-apk.yml` incluido (copia en `workflow-build-apk.yml`) → Commit.
4. Ve a la pestaña **Actions** → "Compilar APK de RetroAmp". Arranca solo con cada commit; también puedes lanzarlo con **Run workflow**.
5. Cuando termine (5 a 8 minutos), entra al run → sección **Artifacts** → descarga `RetroAmp-APK` (zip con `RetroAmp.apk`).
6. Instala la APK en el Xiaomi (permite "instalar apps desconocidas" para el navegador o el gestor de archivos).

Con Termux y git también puedes subirlo así:

```bash
cd retroamp-apk
git init && git add -A && git commit -m "RetroAmp 1.1.0"
git branch -M main
git remote add origin https://github.com/juancnr25/retroamp-apk.git
git push -u origin main
```

## Primer uso

1. Abre RetroAmp → **ESCANEAR MÚSICA** → acepta el permiso de música.
2. Al reproducir por primera vez, Android 13+ pide permiso de notificaciones: acéptalo para que el audio no se corte en segundo plano.
3. MIUI/HyperOS: Ajustes → Apps → RetroAmp → Ahorro de batería → **Sin restricciones**. Sin esto, MIUI puede cerrar la app con la pantalla apagada.

## Actualizar la app

Cambia lo que necesites en `www/`, sube el cambio y GitHub compila una APK nueva. Instálala encima de la anterior: conserva tu biblioteca.

## Detalles técnicos

- Capacitor 6.2.1, Java 17, compileSdk 34, minSdk 22 (Android 5.1+).
- `scripts/patch-android.sh` copia el plugin nativo (`native/*.java`), íconos, splash, permisos y el servicio al proyecto que genera `npx cap add android`.
- La APK que sale es de depuración (debug): sirve para instalar en tus equipos, no para Play Store.

## Si YouTube deja de funcionar

1. Abre Ajustes > Probar YouTube directo y lee el resultado.
2. Si todos los clientes fallan, revisa qué clientes usa la última versión de yt-dlp (archivo `yt_dlp/extractor/youtube/_base.py`, sección `INNERTUBE_CLIENTS`) y copia nombre, versión y userAgent en `yt-clients.json`.
3. Sube el cambio a GitHub y toca Actualizar clientes en la app.
4. Mientras tanto, el servidor yt-dlp en Termux (`server/`) sirve de respaldo.
