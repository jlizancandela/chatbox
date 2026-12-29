# Chatbox API

[![API CI](https://github.com/jlizancandela/chatbox/actions/workflows/api.yml/badge.svg?branch=main)](https://github.com/jlizancandela/chatbox/actions/workflows/api.yml) ![Fastify](https://img.shields.io/badge/Fastify-000000?logo=fastify&logoColor=white) ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-4169E1?logo=postgresql&logoColor=white) ![Groq](https://img.shields.io/badge/Groq-F55036?logo=groq&logoColor=white) [![Image](https://img.shields.io/docker/image-size/jlizancandela/api_chatbox?label=image)](https://hub.docker.com/r/jlizancandela/api_chatbox)

API Fastify en TypeScript para ingesta de documentos, recuperación vectorial con
PostgreSQL/pgvector y respuestas fundamentadas mediante Groq, con embeddings autoalojados.

## Requisitos

- Node.js compatible con el proyecto.
- pnpm.
- Docker y Docker Compose, para ejecutar PostgreSQL con pgvector.
- Una clave de API de Groq para la generación.

Todos los comandos de esta guía se ejecutan desde `api/`.

## Instalación y variables de entorno

Instala las dependencias y crea el archivo local de configuración:

```bash
pnpm install
cp .env.example .env
```

Edita `.env` y sustituye los placeholders por valores reales. `.env` está
ignorado por Git y no debe versionarse ni compartirse.

### Variables de la API

| Variable | Obligatoria | Secreto | Valor por defecto | Uso |
|---|---:|---:|---|---|
| `DATABASE_URL` | Sí | Sí | — | Conexión de la API a PostgreSQL. |
| `EMBEDDING_CACHE_DIR` | No | No | `.cache/embeddings` | Directorio con los ficheros de EmbeddingGemma. La imagen usa `/app/model`. |
| `GROQ_API_KEY` | Sí | Sí | — | Acceso al modelo generativo de Groq. |
| `GROQ_MODEL_DEFAULT` | No | No | `qwen/qwen3.8-27b` | Modelo usado para responder. |
| `SIMILARITY_THRESHOLD` | No | No | `0.8` | Distancia coseno máxima para recuperar contexto. |
| `RETRIEVAL_TOP_K` | No | No | `5` | Número de fragmentos recuperados por pregunta. |
| `GENERATION_TEMPERATURE` | No | No | `0.6` | Temperatura de la generación, entre `0` y `2`. |
| `GENERATION_MAX_COMPLETION_TOKENS` | No | No | `1200` | Límite de tokens de la respuesta, razonamiento incluido. |
| `GENERATION_REASONING_EFFORT` | No | No | `low` | Esfuerzo de razonamiento del modelo: `none`, `low`, `medium` o `high` (se omite en `none` y modelos `llama-*`). |
| `CORS_ORIGIN` | Sí | No | — | Orígenes permitidos por CORS, separados por comas, por ejemplo `http://localhost:3000`. |
| `TRUST_PROXY` | No | No | vacío | IP o rango CIDR del proxy inverso de confianza. Vacío, no se confía en ninguno. |
| `REQUEST_TIMEOUT_MS` | No | No | `30000` | Tiempo máximo para recibir la petición completa. |
| `CONNECTION_TIMEOUT_MS` | No | No | `10000` | Tiempo máximo para establecer la conexión. |
| `LOG_LEVEL` | No | No | `info` | Nivel del logger: `fatal`, `error`, `warn`, `info`, `debug`, `trace` o `silent`. Un valor inválido cae en `info`. |
| `HISTORY_MAX_MESSAGES` | No | No | `12` | Mensajes de historial que se conservan. |
| `HISTORY_MAX_MESSAGE_CHARS` | No | No | `1000` | Caracteres máximos por mensaje de historial; por encima, la petición se rechaza con `400`. |
| `HISTORY_MAX_TOTAL_CHARS` | No | No | `4000` | Caracteres máximos del historial completo. |
| `SESSION_BUDGET_MAX_TOKENS` | No | No | `20000` | Tokens que una sesión puede consumir antes del corte. |
| `SESSION_BUDGET_MAX_TURNS` | No | No | `12` | Turnos que una sesión puede consumir antes del corte. |

«Secreto» marca las variables cuyo valor no debe aparecer en un repositorio, en una
imagen ni en un log: las claves de los proveedores y la URL de la base de datos, que
lleva la contraseña dentro.

Los valores con los que la API está configurada hoy, y de dónde sale cada clave real,
viven en `api/README.local.md`: ese fichero no se versiona, porque lleva valores que
no deben salir de la máquina.

El límite de tokens incluye el razonamiento del modelo: con un esfuerzo alto, el
modelo puede gastar el presupuesto antes de responder y devolver la respuesta
vacía. `GENERATION_MAX_COMPLETION_TOKENS` tiene que cubrir las dos cosas. Con
`low`, el razonamiento de una pregunta del widget son unos pocos tokens; con
`medium` (el valor por defecto del proveedor) son del orden de varios cientos.

### Variables de Docker Compose

Estas variables configuran el contenedor de PostgreSQL definido en
`compose.yaml`:

| Variable | Obligatoria | Secreto | Valor por defecto | Uso |
|---|---:|---:|---|---|
| `POSTGRES_USER` | No | No | `postgres` | Usuario creado en PostgreSQL. |
| `POSTGRES_PASSWORD` | Sí | Sí | — | Contraseña del usuario de PostgreSQL. |
| `POSTGRES_DB` | No | No | `chatbox` | Base de datos creada. |

`DATABASE_URL` debe apuntar al mismo usuario, contraseña, host, puerto y base de
datos que utiliza Compose. `api/.env.example` contiene una plantilla segura con
placeholders; no contiene credenciales reales.

## PostgreSQL y migraciones

Arranca PostgreSQL con la imagen que incluye pgvector:

```bash
docker compose up -d db
```

Carga las variables en la shell y aplica todas las migraciones pendientes:

```bash
set -a
source .env
set +a
pnpm db:migrate
```

Las migraciones se encuentran en `database/migrations/`, se ejecutan en orden
por nombre y quedan registradas en la tabla `pgmigrations`. Es seguro volver a
ejecutar el comando: solo se aplican las migraciones pendientes.

> **Una base de datos con una migración que ya no está en el directorio se queda
> atascada.** `node-pg-migrate` compara la lista de migraciones aplicadas con la
> lista de ficheros por posición, así que un registro huérfano en `pgmigrations`
> —una migración que se aplicó en su día y luego se borró del repositorio— impide
> aplicar cualquier otra. El caso real del repositorio es `004_conversation_history`,
> que se eliminó al quitar el historial en el servidor y dejó su fila en las bases
> de datos que lo:applyaron. La salida es borrar esa fila:
>
> ```sql
> DELETE FROM pgmigrations WHERE name = '004_conversation_history';
> ```
>
> La migración que la acompaña, `005_drop_conversation_history`, hace el resto
> (`DROP TABLE IF EXISTS`) y no deja rastro.


La migración de embeddings cambia el esquema de `vector(384)` a `vector(768)`.
Los embeddings antiguos no se pueden convertir de forma segura, por lo que esa
migración elimina los documentos almacenados. Después de aplicarla hay que
volver a ingerir los documentos.

Para detener el contenedor sin borrar los datos:

```bash
docker compose stop db
```

## Ingesta de documentos

Coloca archivos Markdown o texto plano en `ingest/`. El comando recibe uno o
más nombres de archivo relativos a ese directorio:

```bash
pnpm ingest curriculum-jorge-lizan.md
pnpm ingest curriculum-jorge-lizan.md informe-github-jlizancandela.md
```

La ingesta:

1. Lee cada archivo desde `ingest/`.
2. Lo divide en fragmentos de 512 caracteres con solapamiento de 50.
3. Genera embeddings de 768 dimensiones con EmbeddingGemma en proceso, con el
   prefijo de documento (`title: … | text: …`) y normalización L2.
4. Guarda el documento, sus fragmentos y vectores en PostgreSQL.
5. Informa los archivos y fragmentos procesados; termina con código de error si
   algún archivo falla.

Antes de ingerir, aplica las migraciones, configura `DATABASE_URL` y descarga el
modelo una vez con `pnpm embeddings:fetch` (la imagen ya lo trae dentro).

### Reingerir el corpus

La versión de un documento se calcula con su contenido, su título y la firma de la
configuración de embeddings (modelo, cuantización, dimensión y prefijo del documento).

La ingesta compara la versión **antes** de pedir los embeddings: si el documento ya está
con esa versión, lo reactiva y no hace ni una llamada al proveedor. Reingerir un corpus
sin cambios es gratis y lo dice en el log:

```text
✓ curriculum-jorge-lizan.md — sin cambios
✓ informe-github-jlizancandela.md — sin cambios
Done. 2 files, 13 chunks, 2 unchanged, 0 errors.
```

Solo se vuelve a embeber lo que cambió, y solo si **de verdad** cambió: el contenido, el
título o la firma de embeddings.

Cambiar la firma de embeddings —por ejemplo, cambiar de modelo o de cuantización—
invalida el corpus: los vectores anteriores viven en otro espacio y no son comparables
con los nuevos. Cuando eso ocurre hay que reingerir:

```bash
pnpm ingest curriculum-jorge-lizan.md informe-github-jlizancandela.md
```

El corpus se embebe antes de que se sirva la primera consulta: comparar vectores de
espacios distintos no da error, da rankings sin sentido. Después de reingerir,
`SIMILARITY_THRESHOLD` hay que recalibrarlo sobre el espacio nuevo, porque el umbral
vigente se calibró sobre el anterior. El CLI de calibración imprime las distancias
de los mejores fragmentos sin llamar al modelo generativo:

```bash
node dist/cli/calibrate.js "¿Qué stack tecnológico usa Jorge?"
```

## Arranque de la API

Para desarrollo, con compilación y recarga durante los cambios:

```bash
pnpm dev
```

La API queda disponible en `http://localhost:7000`. Para comprobar que está
levantada:

```bash
curl http://localhost:7000/health
```

Para arrancar la versión de producción local:

```bash
pnpm start
```

Los comandos de arranque usan logging mínimo (`warn`) para no registrar cuerpos
de petición ni contenido sensible.

## La imagen de Docker

La API se distribuye como imagen en Docker Hub: `jlizancandela/api_chatbox`. El tag
`latest` apunta al último push a `main`, y cada push publica además un tag con el
SHA del commit.

La imagen lleva el TypeScript ya compilado, las dependencias de producción, las
migraciones, el corpus que se ingiere y **los pesos de EmbeddingGemma** (~200 MB en
`q4`). Se descargan al construir, así que el arranque no necesita red. Arranca como
un usuario sin privilegios (`node`), escucha en `$PORT` y comprueba su salud contra
`/health`.

El modelo se carga una vez al arrancar (~4 s) y la aplicación no empieza a escuchar
hasta que está listo: `/health` no puede declarar sano un proceso que todavía no
puede embeber. Su RSS estabilizado ronda los 620 MB; `compose.yaml` limita el
servicio a 1 GB para que un fallo del modelo no arrastre al resto del servidor.

### Variables de la imagen

Además de las variables de la API, la imagen lee:

| Variable | Obligatoria | Valor por defecto | Uso |
|---|---:|---|---|
| `PORT` | No | `7000` | Puerto en el que escucha la API. |
| `SKIP_MIGRATIONS` | No | `0` | Con `1`, el contenedor arranca **sin** aplicar migraciones. |
| `NODE_ENV` | No | `production` | Modo de ejecución. |

Las claves de los proveedores no están en la imagen: viajan por variables de
entorno, igual que en local.

### Con Compose

`compose.yaml` levanta la API y PostgreSQL con pgvector, aplica las migraciones y
espera a que la base de datos esté lista:

```bash
cp .env.example .env   # y rellena los secretos
docker compose up -d --build
curl http://localhost:7000/health
```

La API queda en `http://localhost:7000` y la base de datos en `5432`. El servicio
`api` depende de `db` con `condition: service_healthy`: sin ese healthcheck, el
primer arranque choca contra una base de datos que todavía está arrancando.

### Con Docker a pelo

```bash
docker build -t chatbox-api:test api/
docker run --rm -p 7000:7000 \
  -e DATABASE_URL=postgresql://postgres:change-me@host.docker.internal:5432/chatbox \
  -e GROQ_API_KEY=... \
  -e CORS_ORIGIN=https://jorgelizancandela.com \
  chatbox-api:test
```

### Migraciones

El contenedor aplica las migraciones pendientes antes de arrancar. Es seguro
repetirlo: `node-pg-migrate` solo aplica lo que falta.

Con más de una réplica, las migraciones tienen que correr una sola vez. Para eso
está `SKIP_MIGRATIONS`: con `1`, el contenedor arranca sin tocar el esquema y
espera a que otro lo haga.

```bash
docker compose run --rm -e SKIP_MIGRATIONS=1 api start
```

### Ingesta

El comando `ingest` lee el corpus que viaja en la imagen y lo graba en la base de
datos:

```bash
docker compose run --rm api ingest curriculum-jorge-lizan.md
docker compose run --rm api ingest curriculum-jorge-lizan.md informe-github-jlizancandela.md
```

Sin nombres, ingiere todo el corpus de la imagen:

```bash
docker compose run --rm api ingest
```

El comando **aplica las migraciones antes de ingerir**, así que funciona sobre una base
de datos recién creada sin que la API haya arrancado nunca. Y no vuelve a embeber lo que
no cambió: si el corpus de la imagen es el mismo que el de la base, la ingesta termina en
un segundo y sin llamar al proveedor.

### Healthcheck

La imagen declara un `HEALTHCHECK` contra `/health`:

```bash
docker inspect --format '{{.State.Health.Status}}' <contenedor>
```

Un contenedor `healthy` es el que responde `{"status":"ok"}` en `/health` y el que
el balanceador da por bueno.

### En el VPS

El VPS (`/home/jorge/svr`) corre su propio `docker-compose.yml`, con Traefik
enrutando por `Host(...)` y `cloudflared` publicando el túnel. Los servicios del
chatbox son dos: `chatbox-api` (el servicio, con la imagen
`jlizancandela/api_chatbox`) y `chatbox-db` (PostgreSQL con pgvector, con volumen
nombrado).

```yaml
services:
  chatbox-api:
    image: jlizancandela/api_chatbox:latest
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.chatboxapi.rule=Host(`api.jorgelizancandela.com`)"
      - "traefik.http.routers.chatboxapi.entrypoints=web"
      - "traefik.http.services.chatboxapi.loadbalancer.server.port=7000"
    environment:
      DATABASE_URL: postgresql://postgres:${POSTGRES_PASSWORD}@chatbox-db:5432/chatbox
      GROQ_API_KEY: ${GROQ_API_KEY}
      CORS_ORIGIN: https://jorgelizancandela.com
    # EmbeddingGemma vive dentro del contenedor: ~620 MB de RSS y un techo de 1 GB.
    mem_limit: 1g
    depends_on:
      - chatbox-db
    networks:
      - traefik-public
    restart: always

  chatbox-db:
    image: pgvector/pgvector:pg18
    volumes:
      - chatbox-db-data:/var/lib/postgresql
    environment:
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: chatbox
    restart: always
```

El despliegue es el de siempre: `just deploy` tira de la imagen y levanta el stack.

Al pasar al corpus de EmbeddingGemma, actualiza o borra `SIMILARITY_THRESHOLD` en el
`.env` del VPS: el `0.5` que servía para Gemini deja las cuatro preguntas del widget
sin contexto. El valor calibrado es `0.8`.

**La ingesta va colgada del despliegue**, no del arranque del contenedor. Como el corpus
viaja dentro de la imagen, cualquier cambio en un documento obliga a publicar una imagen
nueva; con la ingesta dentro de `just deploy`, el corpus no se queda viejo nunca y el
arranque de la API no depende del proveedor de embeddings:

```make
deploy:
	docker compose down
	docker compose pull
	docker compose up -d
	docker compose run --rm chatbox-api ingest
```

Y como la ingesta no reembebe lo que no cambió, un despliegue sin documentos nuevos
termina en un segundo.

El hostname `api.jorgelizancandela.com` se declara en el panel de Cloudflare: el
túnel corre con `--token` y sus ingress no viven en un fichero.

## Llamada a `POST /api/chat`

Con la API arrancada y desde cualquier directorio, realiza una petición JSON
incluyendo una pregunta:

```bash
curl -N -X POST http://localhost:7000/api/chat \
  -H 'Content-Type: application/json' \
  -d '{
    "question": "¿Qué tecnologías usa Jorge en el proyecto?",
    "history": []
  }'
```

El cuerpo debe contener `question` (obligatorio) y opcionalmente `history`.
1000 caracteres después de quitar espacios al principio y al final.

La respuesta es un stream Server-Sent Events (`Content-Type:
text/event-stream`): el servidor emite eventos mientras genera la respuesta, en
lugar de esperar al resultado completo.

### Contrato de eventos

| Evento | Datos | Significado |
|---|---|---|
| `sources` | `{"sources":[...],"history":[...]}` | Fragmentos recuperados y el historial canónico ya recortado; se emite antes de llamar a Groq. |
| `token` | `{"token":"..."}` | Fragmento de la respuesta generada por el modelo. |
| `done` | `{}` | Fin del stream. |
| `error` | `{"code":"GENERATION_FAILED" \| "QUOTA_EXHAUSTED" \| "SESSION_BUDGET_EXCEEDED","message":"...","retryAfterSeconds":42}` | Error durante el stream (no filtra detalles internos). `QUOTA_EXHAUSTED` es cuota agotada del proveedor y `SESSION_BUDGET_EXCEEDED` el presupuesto de la conversación; `retryAfterSeconds` solo aparece si el proveedor lo da. |

Secuencia normal: `sources`, uno o más `token`, `done`. Sin contexto
suficiente, la API no invoca al modelo generativo y emite únicamente
`sources` (con lista vacía) y `done`. Los errores de validación previos al
stream vuelven a responder como JSON con código `400`.

### Errores HTTP

Todo error previo al stream —y toda ruta que no existe— responde con el mismo cuerpo:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Request validation failed" } }
```

| Código | `code` | Cuándo |
|---:|---|---|
| `400` | `VALIDATION_ERROR` | El cuerpo no cumple el esquema: falta `question`, un mensaje del historial supera su límite, o el JSON está mal formado. |
| `404` | `NOT_FOUND` | La ruta no existe. |
| `413` | `REQUEST_TOO_LARGE` | El cuerpo supera 16 KB. |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | El `Content-Type` no es `application/json`. |
| `429` | `RATE_LIMIT_EXCEEDED`, `GLOBAL_LIMIT_EXCEEDED` | Se superó la ráfaga, el cupo del día o el tope global. `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset` y `retry-after` dicen cuánto falta. |
| `500` | `INTERNAL_ERROR` | Fallo no manejado. El mensaje es genérico a propósito: la causa queda en el log, con el `x-request-id` de la petición. |

Dentro del stream, en cambio, el error viaja como un frame `error` (ver arriba): la
respuesta ya empezó y no admite un cuerpo JSON nuevo.

Ejemplo de frames:

```text
event: sources
data: {"sources":[{"documentId":"123","chunkIndex":0,"content":"Fragmento documental de ejemplo.","distance":0.23}]}

event: token
data: {"token":"La respuesta basada en los documentos recuperados"}

event: done
data: {}
```

### Consumo desde el front

Ejemplo con `fetch` y `ReadableStream`:

```js
const response = await fetch('/api/chat', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ question })
})

if (response.status !== 200) {
  const error = await response.json()
  throw new Error(error.error?.message ?? 'Request failed')
}

const reader = response.body.getReader()
const decoder = new TextDecoder()
let buffer = ''

while (true) {
  const { done, value } = await reader.read()
  if (done) break

  buffer += decoder.decode(value, { stream: true })
  const frames = buffer.split('\n\n')
  buffer = frames.pop() ?? ''

  for (const frame of frames) {
    const event = frame.match(/^event: (.+)$/m)?.[1]
    const data = frame.match(/^data: (.+)$/m)?.[1]
    if (!event || !data) continue

    const payload = JSON.parse(data)
    if (event === 'sources') renderSources(payload.sources)
    if (event === 'token') appendToken(payload.token)
    if (event === 'done') finish()
    if (event === 'error') fail(payload.message)
  }
}
```

Si el cliente se desconecta a mitad de la respuesta, el servidor cancela la
petición a Groq mediante un `AbortController` ligado a la señal de la
petición, de modo que no se sigue consumiendo el modelo generativo.

### Historial de conversación

El cliente envía el historial de la conversación en cada petición, dentro del
campo `history` del cuerpo de la petición:

```json
{
  "question": "...",
  "history": [
    { "role": "user", "content": "Primera pregunta" },
    { "role": "assistant", "content": "Primera respuesta" }
  ]
}
```

El servidor no persiste el historial. Este campo es opcional; si se omite, la
conversación empieza sin historial. Cada mensaje se valida contra
`HISTORY_MAX_MESSAGE_CHARS` (1000 por defecto) y, si lo excede, la petición se
rechaza con `400` antes de abrir el stream. El servidor recorta el historial a
`HISTORY_MAX_MESSAGES` y `HISTORY_MAX_TOTAL_CHARS`, y devuelve el historial
canónico dentro del evento `sources` para que el cliente sincronice su estado. Los
mensajes de usuario y asistente se incluyen tal cual en el contexto enviado a Groq.

### Presupuesto por sesión

El cliente envía el identificador de la conversación en `x-session-id`. El servidor
suma los tokens reales de cada turno y corta con `SESSION_BUDGET_EXCEEDED` al superar
`SESSION_BUDGET_MAX_TOKENS` o `SESSION_BUDGET_MAX_TURNS`. `POST
/api/chat/session/reset` con la misma cabecera devuelve el contador a cero; empezar
una conversación nueva es la salida del corte. Es **equidad, no seguridad**: la
cabecera la controla el cliente y rotarla reinicia el presupuesto.

## Tests

Ejecuta la suite completa desde `api/`:

```bash
pnpm test
```

Los tests compilan TypeScript, ejecutan la suite y recogen cobertura. `pnpm verify`
es lo mismo sin cobertura, y es lo que corre CI.

La suite es **hermética**: no hace ninguna petición a los proveedores y no necesita
sus credenciales. Los proveedores —base de datos, generación y embeddings— entran por el **punto
único de inyección de la aplicación**, las opciones de
construcción (`src/dependencies.ts`): los tests de ruta pasan dobles por ahí y en
producción no se pasa nada, así que se usan los de verdad. Los servicios, a su vez,
reciben su colaborador por parámetro en vez de construirlo dentro.

Lo único que pide el entorno es lo del test de integración de `pgvector`
(`DATABASE_URL`) y `CORS_ORIGIN`. Ni la clave de Groq ni la de ningún proveedor de
embeddings: el modelo corre en el proceso y los tests lo doblan.

Un guardián (`test/setup.ts`, cargado con `-r`) cierra `fetch` a todo lo que no sea el
bucle local: si un test se olvida de un doble, falla al instante y dice qué URL intentó
alcanzar, en vez de quedarse colgado hasta que la red agota el tiempo. Para hablar con
el proveedor de verdad a propósito, `API_TEST_ALLOW_NETWORK=1`.

## Scripts disponibles

| Comando | Descripción |
|---|---|
| `pnpm dev` | Desarrollo con compilación y recarga. |
| `pnpm start` | Arranque local de producción. |
| `pnpm test` | Compilación y suite de tests con cobertura. |
| `pnpm verify` | Compilación, typecheck de los tests y suite, sin cobertura. |
| `pnpm test:run` | Solo la suite, sin el paso de compilación previa (ts-node compila al vuelo). |
| `pnpm db:migrate` | Aplica migraciones pendientes. |
| `pnpm ingest <archivos>` | Ingresa uno o más archivos desde `ingest/`. |
| `pnpm embeddings:fetch` | Descarga el modelo de embeddings en `EMBEDDING_CACHE_DIR`. |

## Respuestas aprobadas

Las tres preguntas sugeridas del widget pueden contestarse directamente con sus
textos aprobados. El catálogo vive en `src/services/faqCatalog.ts` y el artefacto
revisado en `src/services/faq.prepared.json`. Véase la
[especificación](../docs/specs/api/194-faq-exacta-aprobada.md).

| Entrada | Pregunta canónica | Fuentes exigidas |
| --- | --- | --- |
| `arquitectura-rag` | ¿Cómo funciona la arquitectura RAG de este chatbox? | Informe de GitHub |
| `experiencia-typescript-react` | ¿Qué experiencia y proyectos tiene Jorge en TypeScript y React? | Currículum e informe de GitHub |
| `competencias-bases-datos-backend` | ¿Cuáles son sus competencias en bases de datos y backend? | Currículum e informe de GitHub |

Las tres listas de variantes están vacías. Las entradas de experiencia y backend
exigen todas sus fuentes vigentes: se atribuye un fragmento real de cada una
sin un límite global que pueda dejar fuera el currículum o el informe. Si solo
una de ellas cambia, se desactiva o desaparece, la petición continúa por el
RAG sin servir una respuesta aprobada parcial.

La coincidencia exige historial recibido vacío. Se ignoran mayúsculas, espacios
repetidos y signos de interrogación, conservando tildes, palabras y el resto de
puntuación. Las variantes deben aprobarse expresamente. No se usa similitud para
elegir una respuesta preparada.

Un acierto evita inferencia y llamadas a Groq durante la petición. El modelo local
sigue cargándose al arrancar. La atribución consulta fragmentos reales y calcula
distancias con el vector canónico preparado, conservando el contrato del widget.
Los límites globales y de sesión se mantienen. El turno suma cero tokens y un turno
cuando hay identificador de sesión.

### Preparar y revisar el catálogo

1. Revisar la pregunta, el texto aprobado, sus variantes y la lista de fuentes en
   el catálogo. Las fuentes se leen de `ingest/`, igual que en la ingesta.
2. Tener disponible el modelo local mediante el procedimiento de embeddings ya
   documentado. Desde `api/`, generar un candidato en un archivo nuevo.

   ```bash
   pnpm faq:prepare /tmp/chatbox-faq-candidato.json
   ```

   El comando no usa PostgreSQL ni Groq, no descarga modelos y no sobrescribe
   archivos existentes. Genera un vector real por pregunta canónica y fija las
   versiones de las fuentes, la definición aprobada y las firmas de configuración.
3. Revisar el texto del catálogo contra todas las fuentes del candidato y revisar
   el diff de ambos. Para una entrada nueva, comprobar sus referencias a cada
   documento aprobado, la versión y las firmas de los embeddings; no aceptar un
   candidato que cambie una entrada ya aprobada sin revisar el cambio. Generar un
   candidato no aprueba los cambios de contenido.
4. Tras la revisión, copiar el candidato a `src/services/faq.prepared.json`, ejecutar
   `pnpm test` y `pnpm lint`, y versionar el catálogo y su artefacto juntos.
5. Desplegar mediante el flujo habitual. Las versiones de los documentos ingeridos
   deben corresponder a las del artefacto. El arranque nunca adopta nuevas versiones
   ni genera candidatos automáticamente.

Si cambia una fuente, desaparece, se desactiva o cambia la configuración de embeddings,
la entrada deja de utilizarse y la petición continúa por el RAG. Para reactivarla se
revisa el contenido y se repite la preparación. Cambiar la definición también exige
un artefacto nuevo. Los duplicados normalizados entre entradas impiden el arranque.

Los registros `answer resolved` distinguen los recorridos `faq` y `rag`, incluyen
duración y, en un acierto FAQ, el identificador de entrada. Permiten contar las
llamadas evitadas sin registrar las preguntas ni las respuestas. No representan
una garantía de entrega cuando el visitante se desconecta durante el envío.
