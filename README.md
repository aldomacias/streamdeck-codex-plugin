# Codex Deck

Mira qué conversaciones de Codex están trabajando, cuáles terminaron y cuáles esperan tu respuesta. Pulsa una tecla de tu Stream Deck para abrir el hilo correspondiente en la app de escritorio para macOS.

[Descargar el instalador](https://github.com/aldomacias/streamdeck-codex-plugin/releases/latest/download/com.aldomacias.codex-deck.streamDeckPlugin) · [Versiones](https://github.com/aldomacias/streamdeck-codex-plugin/releases) · [Licencia MIT](LICENSE)

![Ejemplos de teclas de sesión y consumo con datos ficticios](docs/preview.png)

> **English summary** — A macOS Stream Deck plugin for local Codex desktop chats. Track progress, questions, permissions, completion and context use. Press to open the matching conversation. Usage keys show the quota windows available to your account.

## Instalación

Necesitas macOS, Stream Deck **7.1 o posterior** y una versión reciente de la app de escritorio que abra enlaces `codex://` y guarde las sesiones localmente. El plugin incluye su código compilado y usa el entorno de ejecución de Stream Deck.

1. Descarga el archivo `.streamDeckPlugin`, ábrelo con doble clic y elige **Instalar**.
2. En la categoría **Codex Deck**, arrastra **Sesión de Codex** a una tecla por conversación que quieras ver a la vez.
3. Añade **Consumo de Codex**. Deja el periodo en **Automático** para ver lo que tu cuenta ofrece.
4. Envía una tarea desde la app de escritorio. Cuando termine, pulsa su tecla para volver al hilo.

Para empezar con un MK.2 basta una fila de cinco teclas. Prueba con cuatro sesiones y una tecla de consumo. Puedes combinar teclas automáticas y otras dedicadas a proyectos concretos.

## Sesión de Codex

| Señal | Significado |
| --- | --- |
| Azul · Activo | Codex está trabajando. El contador `+2` indica dos subagentes activos. |
| Ámbar · Pregunta | Hay una solicitud de respuesta o el mensaje final parece una pregunta. |
| Ámbar · Permiso | Codex solicita autorización. Para ampliar la detección, activa el hook opcional. |
| Verde · Listo | El turno terminó sin una pregunta detectada. |
| Rojo · Error | Se registró un fallo del turno. |
| Gris · Pausa o En espera | Interrumpiste la tarea o ya viste el aviso. |

**Pulsación corta.** Abre el [hilo local](https://learn.chatgpt.com/docs/reference/commands#deep-links) y reconoce su aviso si macOS acepta el enlace. Si Codex sigue esperando un permiso o una respuesta interactiva, la señal permanece. Las decisiones se toman en la app.

**Mantener 1,2 segundos.** Oculta la sesión y su aviso hasta el próximo turno. No cierra ni interrumpe la tarea.

**Proyecto.** Deja el campo vacío para la asignación automática. Escribe el nombre exacto de la carpeta o su ruta absoluta para reservar esa tecla. Si varias conversaciones comparten proyecto, tienen prioridad las pendientes de atención y después las de actividad más reciente. Las teclas automáticas conservan su posición mientras sea posible y no repiten las sesiones reservadas. Usa **Nombre** para elegir una etiqueta corta.

**Modelo y razonamiento.** La línea central abrevia el modelo y el nivel de esfuerzo. Por ejemplo, `6.3A · Alto` indica la variante Astra con esfuerzo alto. Puedes sustituirla por el tiempo en el estado actual o desactivar la animación.

**Contexto.** La barra inferior estima el porcentaje ocupado con los tokens de la última petición y la capacidad de contexto informada. Puede diferir de la cifra de la app por compactación o reservas internas. El guion indica que falta información.

### Color y movimiento

Las teclas vacías, en pausa o en espera se atenúan. El fondo azul y el indicador giratorio identifican el trabajo en curso. Al recibir una pregunta, un permiso o un error, el borde de la sesión pulsa tres veces en 4,5 segundos. Después queda fijo mientras siga pendiente. Las tareas terminadas se muestran en verde fijo. Para evitar el movimiento, marca **Desactivar animaciones** en la tecla.

Desde la versión 1.1, cada sesión muestra sus propios avisos. Si actualizas desde la versión 1.0 y tenías la campana, puedes liberar esa tecla o asignarle otra sesión. Solo verás avisos de las sesiones con tecla visible.

### Avisos de permisos opcionales

La detección de tareas y preguntas funciona sin instalar hooks. Para recibir también los eventos `PermissionRequest` durante la ejecución:

1. Selecciona una tecla de sesión, despliega **Avisos de permisos** y pulsa **Activar avisos**.
2. En la app de escritorio abre **Ajustes → Hooks** y revisa el [hook de Codex](https://learn.chatgpt.com/docs/hooks) antes de confiar en él.
3. Para desactivarlo, vuelve al mismo panel y elige **Quitar avisos**. Hazlo antes de desinstalar el plugin.

Solo esta opción modifica `$CODEX_HOME/hooks.json` (por defecto `~/.codex/hooks.json`). Conserva las demás entradas y crea una copia antes de modificar un archivo existente. El hook asíncrono usa herramientas incluidas en macOS para extraer el identificador de sesión y actualizar un archivo vacío en `~/Library/Caches/com.aldomacias.codex-deck/`. Puedes borrar esa carpeta tras desactivar el hook.

## Consumo de Codex

El porcentaje indica la cuota **consumida**. La cuenta regresiva llega hasta el próximo reinicio. El modo automático adapta la tecla a las ventanas que devuelve la cuenta. También puedes elegir 5 horas, semana o ambas. Una ventana ausente aparece como **Sin datos**. Un signo de exclamación señala datos antiguos o una consulta fallida.

La consulta usa [Codex App Server](https://learn.chatgpt.com/docs/app-server) mediante `account/rateLimits/read` y el ejecutable integrado en la app de escritorio. Todas las teclas comparten una consulta cada cinco minutos mientras el medidor está visible. Pulsar la tecla fuerza una actualización con un intervalo mínimo de 10 segundos. El plugin también aprovecha las métricas que Codex registra durante el trabajo.

## Privacidad y límites

- El plugin observa en modo lectura los archivos locales `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl`. Procesa sus eventos en memoria, incluido el final de la respuesta para detectar preguntas. No copia conversaciones a disco, envía mensajes a terceros ni registra prompts. El panel de ajustes se sirve desde el propio plugin.
- No requiere pegar un token. La consulta de límites se comunica por entrada y salida estándar con el proceso local de Codex, que usa su propia sesión. No hay servidor HTTP ni telemetría del plugin.
- El formato de los archivos locales es interno y puede cambiar. Se admiten sesiones de la app de escritorio identificadas como tales. Quedan fuera las de terminal, extensiones, nube y conversaciones sin registro local.
- Una respuesta que termina en signo de interrogación se considera una pregunta. Puede haber falsos positivos y peticiones redactadas como afirmaciones que aparezcan en verde. Los avisos interactivos, errores y subagentes dependen de los eventos que exponga la versión instalada.
- El monitor reconstruye el estado reciente al iniciarse. Las confirmaciones y las posiciones automáticas viven en memoria. Las sesiones inactivas salen de la vista a las 8 horas y las activas o pendientes a las 24 horas sin actividad. Al leer un historial extenso se procesan su cabecera y los últimos 6 MiB. Se omiten líneas mayores de 2 MiB.
- Si la tecla está vacía, inicia un turno local y revisa el filtro de proyecto. Si el enlace falla, comprueba que la app de escritorio esté instalada y registrada para `codex://`.

## Desarrollo

Usa macOS con Node.js 24 o posterior y npm. El SDK de Elgato, el compilador y el generador de gráficos están fijados en el archivo de dependencias.

```sh
npm ci
npm run check
```

El comando comprueba tipos, genera los gráficos y el paquete JavaScript, ejecuta las pruebas, valida el manifiesto y crea el instalador en `dist/`. La prueba de integración ejecuta el plugin compilado con un servidor WebSocket simulado y sesiones ficticias.

| Comando | Uso |
| --- | --- |
| `npm test` | Compilar y ejecutar las pruebas. |
| `npm run probe` | Comprobar sesiones locales y periodos disponibles sin imprimir nombres ni identificadores. |
| `npm run assets` | Regenerar manifiesto, iconos, licencias y vista previa desde `scripts/assets.ts`. |
| `npm run link` | Vincular la carpeta de desarrollo a Stream Deck. |
| `npm run restart` | Reiniciar solo Codex Deck. |

Antes de publicar otra versión, actualiza la versión de npm, la del manifiesto en `scripts/assets.ts` y la identificación del cliente en `src/usage.ts`.

Proyecto independiente de [Aldo Macias](https://github.com/aldomacias), inspirado en [Claude Deck](https://github.com/aldomacias/streamdeck-claude-plugin). Sin afiliación con OpenAI ni Elgato.
