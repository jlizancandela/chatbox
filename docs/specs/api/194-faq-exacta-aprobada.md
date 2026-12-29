# FAQ exacta con respuestas aprobadas

Issue [#194](https://github.com/jlizancandela/chatbox/issues/194).

## Problem Statement

Las preguntas sugeridas del widget recorren actualmente la recuperación vectorial y la generación con Groq aunque su respuesta pueda estar revisada de antemano. Esto consume cuota y añade latencia en preguntas previsibles sobre Jorge y Chatbox.

Se busca reducir llamadas a Groq manteniendo la calidad de las respuestas como condición de aceptación. Esta primera entrega se limita a coincidencias exactas y variantes explícitamente aprobadas.

## Solution

En una petición sin historial, el backend comprobará si la pregunta coincide con una entrada vigente del catálogo de respuestas aprobadas. En caso de acierto devolverá literalmente el texto aprobado, con sus fuentes y mediante el contrato SSE actual, sin inferencia de embeddings ni generación con Groq durante esa petición.

Si no existe coincidencia, hay historial o las fuentes han cambiado, continuará el RAG actual. El widget no necesita cambios. Las tres preguntas sugeridas actuales constituirán el catálogo inicial.

## User Stories

1. Como visitante, quiero recibir una respuesta preparada a la pregunta sobre la arquitectura RAG para conocer cómo funciona Chatbox.
2. Como visitante, quiero consultar la experiencia y los proyectos de Jorge en TypeScript y React para valorar su perfil.
3. Como visitante, quiero consultar sus competencias en bases de datos y backend para conocer su práctica técnica.
4. Como visitante, quiero que diferencias de mayúsculas no impidan reconocer mi pregunta para escribir con naturalidad.
5. Como visitante, quiero que espacios adicionales y signos de interrogación no impidan reconocer mi pregunta para obtener la misma respuesta.
6. Como visitante, quiero que las palabras y tildes se conserven al comparar para evitar respuestas a preguntas diferentes.
7. Como visitante, quiero que una pregunta con negaciones o contenido adicional pase al RAG para recibir una respuesta acorde con lo que pregunté.
8. Como visitante, quiero que el historial siga influyendo en los turnos posteriores para conservar el sentido de la conversación.
9. Como visitante, quiero ver las fuentes reales de una respuesta preparada para comprobar su fundamento.
10. Como visitante, quiero mantener la experiencia actual del widget para leer la respuesta sin nuevos controles.
11. Como visitante, quiero que las preguntas sin respuesta preparada sigan funcionando con RAG para conservar la cobertura actual.
12. Como visitante, quiero que una respuesta preparada desactualizada deje de utilizarse para evitar información que ya no esté respaldada.
13. Como responsable del contenido, quiero aprobar el texto de cada respuesta antes de activarla para controlar su exactitud.
14. Como responsable del contenido, quiero vincular una respuesta a varias fuentes cuando sea necesario para respaldar todas sus afirmaciones.
15. Como responsable del contenido, quiero revisar las respuestas cuando cambie cualquiera de sus fuentes para mantenerlas vigentes.
16. Como mantenedor, quiero un catálogo versionado con el backend para revisar y desplegar sus cambios mediante el flujo habitual.
17. Como mantenedor, quiero detectar preguntas normalizadas duplicadas para impedir respuestas dependientes del orden del catálogo.
18. Como mantenedor, quiero que un acierto directo evite embeddings y Groq durante la petición para reducir trabajo y consumo.
19. Como responsable del servicio, quiero contabilizar cada respuesta preparada como un turno con cero tokens de Groq para mantener el presupuesto acordado.
20. Como responsable del servicio, quiero conservar los límites globales y de sesión para mantener la política actual de uso.
21. Como mantenedor, quiero comprobar el comportamiento sin red ni credenciales para disponer de pruebas reproducibles.
22. Como responsable del producto, quiero medir respuestas directas y llamadas evitadas sin registrar las conversaciones para evaluar la utilidad de la mejora.

## Implementation Decisions

- El alcance es backend y documentación. No se modificarán el frontend, sus textos, sus tipos, su validador de fuentes ni su comportamiento.
- Se añadirá un catálogo estático versionado con identificador estable, pregunta canónica, variantes explícitas, respuesta aprobada y referencias a las versiones aprobadas de sus fuentes. No se introduce una tabla FAQ ni un servicio externo.
- El catálogo inicial tiene exactamente tres entradas, reproducidas en Further Notes. Las listas de variantes estarán inicialmente vacías. La infraestructura permitirá añadir variantes revisadas en cambios posteriores.
- Se entiende por respuesta aprobada el texto revisado por Jorge que puede entregarse directamente. Una variante de pregunta es una formulación explícitamente aprobada que admite la misma respuesta completa. Estos términos se incorporarán al glosario durante la implementación.
- La normalización convierte a minúsculas, elimina espacios exteriores, colapsa secuencias de espacios y elimina únicamente los signos de interrogación «¿» y «?». Conserva tildes, palabras y el resto de la puntuación. No hay stemming, equivalencias semánticas, coincidencia parcial ni corrección ortográfica.
- El catálogo se valida antes de admitir tráfico. Una pregunta canónica o variante que, tras normalizarse, pertenezca a dos entradas distintas impide publicar un catálogo válido. Una repetición dentro de la misma entrada se puede deduplicar.
- La elegibilidad se determina sobre el historial recibido, antes del recorte canónico. Solo un historial vacío permite respuesta directa. No se presentará esta regla como prueba de que sea el primer turno real de la sesión, pues el cliente controla el historial. Los límites de sesión siguen usando el identificador de sesión actual.
- La rama FAQ se resuelve en la orquestación de respuestas antes de recuperar contexto RAG. No se representa como un fragmento que luego se entregue a Groq.
- Los límites de petición y el presupuesto de sesión se comprueban antes de servir una respuesta aprobada. Agotar tokens, turnos o el límite global también bloquea las FAQs, incluso cuando no necesitan Groq.
- Un acierto completado registra un turno y cero tokens de Groq cuando existe identificador de sesión. Sin identificador se conserva la ausencia actual de contabilidad por sesión.
- Cada entrada exige que todas sus fuentes sigan activas y mantengan la versión aprobada. La versión existente incluye contenido, título y firma de embeddings. No se toma automáticamente la versión nueva ni se vuelve a aprobar al arrancar.
- Si alguna fuente está ausente, inactiva o tiene otra versión, la entrada no es elegible y la petición continúa por el RAG. El fallo operativo de la base de datos conserva el manejo actual de errores, sin presentar una respuesta no verificada.
- La preparación del catálogo y la revisión de fuentes son operaciones previas al despliegue. Una utilidad local preparará las referencias y artefactos a partir de las fuentes revisadas y la configuración local de embeddings. No tendrá acceso implícito a credenciales de producción ni modificará la base de datos. El artefacto se revisará y versionará junto con el catálogo.
- La primera respuesta se atribuye al informe de GitHub. La segunda y tercera se atribuyen al currículum y al informe de GitHub. La explicación arquitectónica también se contrastó con el código durante el diseño. Por decisión expresa de Jorge, su texto seguirá describiendo el recorrido RAG y no añadirá una explicación de la nueva rama FAQ.
- La atribución conserva el objeto de fuente que ya acepta el widget, con identificador documental, índice de fragmento, título, contenido y distancia numérica. No se inventan documentos, índices ni distancias.
- Para conservar ese contrato sin inferencia en el acierto FAQ, la preparación del catálogo generará una vez un vector de consulta por pregunta canónica. Su configuración y el prefijo de consulta quedarán identificados. En ejecución, la base de datos calculará distancias reales entre ese vector preparado y los fragmentos de las versiones aprobadas. Esta consulta queda restringida a las fuentes aprobadas, devuelve al menos un fragmento real por fuente y no decide la coincidencia FAQ. Las variantes explícitas futuras comparten esta atribución de la pregunta canónica. No hay búsqueda semántica de FAQs.
- Un cambio de configuración del vector preparado o de firma de los documentos deshabilita la entrada hasta regenerar y revisar sus artefactos. No se comparan vectores de espacios incompatibles.
- El SSE mantiene los eventos sources con historial canónico, token y done. Se puede enviar el texto aprobado completo en un único token. No se simula una generación progresiva ni se añade un nuevo evento.
- La cancelación debe comprobarse antes de emitir la respuesta directa y no debe provocar trabajo posterior innecesario. Se conserva el manejo existente de errores del stream.
- Se utiliza el punto único de inyección de proveedores al construir la aplicación, conforme a la decisión 012. Los servicios reciben sus colaboradores. No se crean puntos alternativos de sustitución de proveedores ni se construyen clientes dentro del resolvedor FAQ.
- La observabilidad distinguirá aciertos FAQ y recorrido RAG, permitiendo derivar llamadas evitadas. Solo se registrarán metadatos técnicos como identificador de entrada y duración, sin pregunta, respuesta, historial, contenido documental ni secretos. No se compromete una cifra de ahorro sin tráfico medido.

## Testing Decisions

- La comprobación principal se hará a través de la ruta HTTP y sus eventos SSE, utilizando la construcción de aplicación y los proveedores inyectados existentes. Esta es la concreción del enfoque de pruebas herméticas con proveedores simulados discutido en la entrevista. No se introduce un nuevo punto de inyección global.
- Un buen test comprueba el texto recibido, las fuentes visibles, los límites y las llamadas a proveedores. Evita fijar detalles privados, orden incidental de consultas o estructura interna de módulos.
- Se aprovecharán los helpers actuales de aplicación, análisis de SSE y dobles de base de datos, generación y embeddings. Los dobles de base de datos distinguirán los resultados de versiones, atribución FAQ y recuperación RAG cuando proceda.
- Para cada pregunta inicial, afirmar respuesta literal aprobada, todas sus fuentes reales y secuencia sources → token → done. Configurar generación y embeddings para fallar si se invocan en el acierto directo.
- Cubrir normalización de mayúsculas, espacios y signos de interrogación. Cubrir tildes diferentes, palabras añadidas, negaciones, puntuación no normalizada y preguntas compuestas que no coinciden exactamente.
- Cubrir petición con historial, también cuando el recorte canónico lo elimine, para impedir que el recorte active la FAQ.
- Cubrir ausencia de coincidencia, fuente ausente, fuente inactiva, versión distinta, cambio en una de varias fuentes y firma incompatible. Verificar continuación por el RAG y ausencia de texto preparado.
- Cubrir duplicados entre entradas, catálogo válido y referencias a las tres respuestas aprobadas.
- En integración con PostgreSQL y pgvector, verificar selección de versiones activas, referencias documentales reales, presencia de todas las fuentes y distancias reales calculadas con el vector preparado. Usar vectores sintéticos reproducibles sin cargar el modelo.
- Cubrir artefactos de preparación con dimensión o firma incorrectas, y comprobar que la preparación no cambia automáticamente una aprobación existente.
- Cubrir un turno FAQ con cero tokens, sin identificador de sesión, presupuesto agotado y límites globales. Aprovechar las pruebas actuales de presupuesto y middleware.
- Cubrir errores de consulta y cancelación conforme al manejo actual del stream. Aprovechar las pruebas actuales de resiliencia y socket real.
- Comprobar que los objetos de fuentes satisfacen todos los campos que exige actualmente el consumidor del widget, sin modificar frontend.
- Comprobar metadatos de acierto y ausencia de contenido de conversaciones en los registros. No añadir una plataforma de métricas.
- Durante la implementación ejecutar pnpm test y pnpm lint en la API. Esta especificación no afirma que se hayan ejecutado pruebas de una funcionalidad todavía no implementada.

## Out of Scope

- Cambios de frontend, nuevas sugerencias, nuevos controles o un indicador visual del origen FAQ.
- Coincidencia semántica de FAQs, calibración de umbrales y nuevas variantes iniciales.
- Caché automática de respuestas generadas o uso de conversaciones de visitantes para alimentar el catálogo.
- Respuestas directas en peticiones con historial.
- Panel de administración, edición en caliente, nuevas tablas o migraciones para FAQs.
- Cambios en límites globales, presupuesto, política de sesión o atribución pública.
- Nuevos modelos o servicios externos.
- Independizar el arranque de la carga del modelo local. El ahorro de inferencia se aplica a la petición, no al arranque del proceso.
- Publicación, despliegue, commit, PR o merge como parte de la tarea de escribir esta spec.

## Further Notes

Las decisiones de alcance y los textos siguientes fueron aprobados por Jorge durante la entrevista. La invocación de to-spec autoriza sintetizar y publicar esta especificación. La implementación se realizará en una tarea posterior mediante el flujo del repositorio.

El informe de GitHub utilizado tiene fecha de corte del 19 de noviembre de 2026. Las referencias de versión y los vectores preparados deberán obtenerse de los documentos aprobados y verificarse en el entorno de despliegue antes de activar las entradas. Esta tarea no accede a una base de producción ni fabrica valores de versión o embeddings.

La estrategia de vector preparado para preservar la atribución es una decisión técnica añadida al redactar la spec tras comprobar que el widget rechaza fuentes sin distancia numérica. Mantiene el alcance backend y evita inferencia durante el acierto. El cómputo de distancias no es una búsqueda semántica de respuestas FAQ.

La documentación técnica de implementación se conserva también bajo docs/specs/api conforme a las convenciones del repositorio. La issue registra alcance y criterios verificables. No se crea un ADR nuevo porque la decisión es específica de esta feature.

### Respuesta aprobada 1

**Pregunta** — ¿Cómo funciona la arquitectura RAG de este chatbox?

Este chat combina búsqueda documental y generación de respuestas. Su API utiliza Fastify y TypeScript.

Primero, EmbeddingGemma convierte la pregunta en un vector dentro del propio servidor. Después, PostgreSQL con pgvector busca fragmentos relevantes del currículum y los repositorios de Jorge. Si existe historial, también lo utiliza para contextualizar la búsqueda.

Con los fragmentos recuperados, Groq genera una respuesta que se envía progresivamente al widget mediante SSE. Si no encuentra contexto, el sistema termina sin llamar a Groq.

El widget está desarrollado con Preact y Vite y se integra en el portfolio como paquete reutilizable.

### Respuesta aprobada 2

**Pregunta** — ¿Qué experiencia y proyectos tiene Jorge en TypeScript y React?

Jorge es desarrollador web full stack junior, graduado en Desarrollo de Aplicaciones Web. Utiliza TypeScript, React y Preact en proyectos propios.

Entre sus proyectos destacan Chatbox, con API en Fastify y TypeScript y widget en Preact, y su portfolio, construido con Astro y Preact.

Con React y TypeScript ha desarrollado HeroApp y un carrusel. También cuenta con un componente de consentimiento en React y una aplicación de consulta de películas con React Router y pruebas con Vitest y MSW.

Complementa esta práctica con formación especializada en React, hooks y gestión de estado. Sus prácticas FCT se centraron en WordPress.

### Respuesta aprobada 3

**Pregunta** — ¿Cuáles son sus competencias en bases de datos y backend?

Jorge desarrolla backend con PHP y con Node.js sobre TypeScript, y trabaja con bases de datos MySQL y PostgreSQL.

En su sistema de reservas utiliza PHP 8.2, MySQL y PDO, con organización por módulos siguiendo DDD. El proyecto incluye pruebas con Pest y Mockery, pagos con Stripe y despliegue con Docker Compose.

En Chatbox utiliza Fastify 5, TypeScript estricto y PostgreSQL con pgvector para recuperación vectorial, con migraciones mediante node-pg-migrate y pruebas con node:test.

Su currículum también recoge conocimientos de Laravel y Express. Estos proyectos muestran práctica en APIs, acceso a datos, integraciones externas, pruebas e integración continua con GitHub Actions.
