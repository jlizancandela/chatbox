import assert from "node:assert/strict";
import { test } from "node:test";
import "../../src/plugins/session-budget";
import { GLOBAL_MAX } from "../../src/middleware/rate-limit";
import { chatConfig } from "../../src/services/chat.config";
import { build, fakeGroq, fakePg, parseSSE, testDependencies } from "../helper";

const question = "¿Cómo funciona la arquitectura RAG de este chatbox?";
const answer = `Este chat combina búsqueda documental y generación de respuestas. Su API utiliza Fastify y TypeScript.

Primero, EmbeddingGemma convierte la pregunta en un vector dentro del propio servidor. Después, PostgreSQL con pgvector busca fragmentos relevantes del currículum y los repositorios de Jorge. Si existe historial, también lo utiliza para contextualizar la búsqueda.

Con los fragmentos recuperados, Groq genera una respuesta que se envía progresivamente al widget mediante SSE. Si no encuentra contexto, el sistema termina sin llamar a Groq.

El widget está desarrollado con Preact y Vite y se integra en el portfolio como paquete reutilizable.`;
const source = {
	document_id: "42",
	chunk_index: 2,
	title: "Informe de GitHub",
	content: "Chatbox utiliza Fastify, PostgreSQL y pgvector.",
	distance: 0.25,
};

test("la pregunta de arquitectura recibe el texto aprobado sin embeddings ni Groq", async (t) => {
	const app = await build(
		t,
		testDependencies({
			pg: fakePg([source]),
			embedContent: async () => {
				throw new Error("No debe generar embeddings");
			},
			groqClient: fakeGroq([], { failWith: new Error("No debe llamar a Groq") }).client,
		})
	);
	const response = await app.inject({ method: "POST", url: "/api/chat", payload: { question } });
	assert.equal(response.statusCode, 200);
	assert.deepEqual(parseSSE(response.body), [
		{
			event: "sources",
			data: {
				history: [],
				sources: [
					{
						documentId: "42",
						chunkIndex: 2,
						title: "Informe de GitHub",
						content: source.content,
						distance: 0.25,
					},
				],
			},
		},
		{ event: "token", data: { token: answer } },
		{ event: "done", data: {} },
	]);
});

const curriculumSource = {
	document_id: "84",
	chunk_index: 3,
	title: "Currículum",
	content: "Jorge es desarrollador web full stack junior.",
	distance: 0.12,
};

const experienceQuestion = "¿Qué experiencia y proyectos tiene Jorge en TypeScript y React?";
const experienceAnswer = `Jorge es desarrollador web full stack junior, graduado en Desarrollo de Aplicaciones Web. Utiliza TypeScript, React y Preact en proyectos propios.

Entre sus proyectos destacan Chatbox, con API en Fastify y TypeScript y widget en Preact, y su portfolio, construido con Astro y Preact.

Con React y TypeScript ha desarrollado HeroApp y un carrusel. También cuenta con un componente de consentimiento en React y una aplicación de consulta de películas con React Router y pruebas con Vitest y MSW.

Complementa esta práctica con formación especializada en React, hooks y gestión de estado. Sus prácticas FCT se centraron en WordPress.`;

const backendQuestion = "¿Cuáles son sus competencias en bases de datos y backend?";
const backendAnswer = `Jorge desarrolla backend con PHP y con Node.js sobre TypeScript, y trabaja con bases de datos MySQL y PostgreSQL.

En su sistema de reservas utiliza PHP 8.2, MySQL y PDO, con organización por módulos siguiendo DDD. El proyecto incluye pruebas con Pest y Mockery, pagos con Stripe y despliegue con Docker Compose.

En Chatbox utiliza Fastify 5, TypeScript estricto y PostgreSQL con pgvector para recuperación vectorial, con migraciones mediante node-pg-migrate y pruebas con node:test.

Su currículum también recoge conocimientos de Laravel y Express. Estos proyectos muestran práctica en APIs, acceso a datos, integraciones externas, pruebas e integración continua con GitHub Actions.`;

const multiSourceFaqs = [
	{ name: "experiencia", canonical: experienceQuestion, approvedAnswer: experienceAnswer },
	{ name: "backend", canonical: backendQuestion, approvedAnswer: backendAnswer },
];

for (const { name, canonical, approvedAnswer } of multiSourceFaqs) {
	test(`la pregunta de ${name} recibe el texto aprobado con ambas fuentes y sin proveedores`, async (t) => {
		const app = await build(
			t,
			testDependencies({
				pg: fakePg([curriculumSource, source]),
				embedContent: async () => {
					throw new Error("No debe generar embeddings");
				},
				groqClient: fakeGroq([], { failWith: new Error("No debe llamar a Groq") }).client,
			})
		);
		const response = await app.inject({
			method: "POST",
			url: "/api/chat",
			payload: { question: canonical },
		});
		assert.equal(response.statusCode, 200);
		assert.deepEqual(parseSSE(response.body), [
			{
				event: "sources",
				data: {
					history: [],
					sources: [
						{
							documentId: "84",
							chunkIndex: 3,
							title: "Currículum",
							content: curriculumSource.content,
							distance: 0.12,
						},
						{
							documentId: "42",
							chunkIndex: 2,
							title: "Informe de GitHub",
							content: source.content,
							distance: 0.25,
						},
					],
				},
			},
			{ event: "token", data: { token: approvedAnswer } },
			{ event: "done", data: {} },
		]);
	});
}

for (const { name, canonical, approvedAnswer } of multiSourceFaqs) {
	test(`la normalización permite la pregunta de ${name} y cada acierto cuenta un turno sin tokens`, async (t) => {
		const app = await build(
			t,
			testDependencies({
				pg: fakePg([curriculumSource, source]),
				embedContent: async () => {
					throw new Error("Embedding inesperado");
				},
				groqClient: fakeGroq([], { failWith: new Error("Groq inesperado") }).client,
			})
		);
		const sessionId = `faq-${name}`;
		const response = await app.inject({
			method: "POST",
			url: "/api/chat",
			headers: { "x-session-id": sessionId },
			payload: { question: `  ${canonical.toUpperCase().replaceAll(" ", "   ")}  ` },
		});
		assert.deepEqual(parseSSE(response.body).find((frame) => frame.event === "token")?.data, {
			token: approvedAnswer,
		});
		assert.equal(app.budget.usedTurns(sessionId), 1);
		assert.equal(app.budget.usedTokens(sessionId), 0);
	});

	test(`una atribución incompleta de ${name} continúa por RAG`, async (t) => {
		for (const remaining of [curriculumSource, source]) {
			const pg = fakePg([remaining]);
			const app = await build(
				t,
				testDependencies({ pg, groqClient: fakeGroq(["Contexto actualizado"]).client })
			);
			const response = await app.inject({
				method: "POST",
				url: "/api/chat",
				payload: { question: canonical },
			});
			assert.deepEqual(parseSSE(response.body).find((frame) => frame.event === "token")?.data, {
				token: "Contexto actualizado",
			});
		}
	});
}

for (const normalized of [
	"CÓMO FUNCIONA LA ARQUITECTURA RAG DE ESTE CHATBOX",
	"  ¿Cómo   funciona la arquitectura RAG de este chatbox?  ",
	"Cómo funciona la arquitectura RAG de este chatbox?",
]) {
	test(`la normalización permite la pregunta ${normalized}`, async (t) => {
		const app = await build(
			t,
			testDependencies({
				pg: fakePg([source]),
				embedContent: async () => {
					throw new Error("Embedding inesperado");
				},
			})
		);
		const response = await app.inject({
			method: "POST",
			url: "/api/chat",
			payload: { question: normalized },
		});
		assert.deepEqual(parseSSE(response.body).find((frame) => frame.event === "token")?.data, {
			token: answer,
		});
	});
}

for (const different of [
	"Como funciona la arquitectura RAG de este chatbox",
	"¿Cómo no funciona la arquitectura RAG de este chatbox?",
	"¿Cómo funciona la arquitectura RAG de este chatbox? ¿Usa React?",
	"¿Cómo funciona la arquitectura RAG de este chatbox?.",
	"¿Cómo funciona el RAG?",
	"¿Qué experiencia tiene Jorge en TypeScript y React?",
	"¿Qué experiencia y proyectos tiene Jorge en TypeScript y React? ¿Y Vue?",
	"¿Cuáles son sus competencias en bases de datos y backend sin PHP?",
	"¿Cuales son sus competencias en bases de datos y backend?",
]) {
	test(`la pregunta distinta sigue por RAG ${different}`, async (t) => {
		const app = await build(
			t,
			testDependencies({ pg: fakePg([source]), groqClient: fakeGroq(["Respuesta RAG"]).client })
		);
		const response = await app.inject({
			method: "POST",
			url: "/api/chat",
			payload: { question: different },
		});
		assert.deepEqual(parseSSE(response.body).find((frame) => frame.event === "token")?.data, {
			token: "Respuesta RAG",
		});
	});
}

for (const history of [
	[{ role: "user", content: "Antes hablábamos de reservas" }],
	[{ role: "assistant", content: "Este mensaje desaparece al recortar" }],
]) {
	test(`el historial recibido impide la FAQ aunque se recorte ${history[0].role}`, async (t) => {
		const app = await build(
			t,
			testDependencies({
				pg: fakePg([source]),
				groqClient: fakeGroq(["Respuesta contextual"]).client,
			})
		);
		const response = await app.inject({
			method: "POST",
			url: "/api/chat",
			payload: { question, history },
		});
		assert.deepEqual(parseSSE(response.body).find((frame) => frame.event === "token")?.data, {
			token: "Respuesta contextual",
		});
	});
}

test("la falta de fuente vigente continúa por RAG", async (t) => {
	const pg = fakePg();
	pg.query = (async (sql: string) => ({
		rows: sql.includes("WITH ORDINALITY") ? [] : [source],
	})) as unknown as typeof pg.query;
	const app = await build(
		t,
		testDependencies({ pg, groqClient: fakeGroq(["Contexto actualizado"]).client })
	);
	const response = await app.inject({ method: "POST", url: "/api/chat", payload: { question } });
	assert.deepEqual(parseSSE(response.body).find((frame) => frame.event === "token")?.data, {
		token: "Contexto actualizado",
	});
});

test("un error de consulta FAQ se convierte en error SSE y no revela su causa", async (t) => {
	const pg = fakePg();
	pg.query = (async () => {
		throw new Error("database password privado");
	}) as unknown as typeof pg.query;
	const app = await build(t, testDependencies({ pg }));
	const response = await app.inject({ method: "POST", url: "/api/chat", payload: { question } });
	assert.deepEqual(parseSSE(response.body), [
		{
			event: "error",
			data: {
				code: "GENERATION_FAILED",
				message: "An unexpected error occurred while generating the answer",
			},
		},
	]);
	assert.ok(!response.body.includes("privado"));
});

test("un turno FAQ registra cero tokens y conserva los cortes por sesión", async (t) => {
	const consumptions: unknown[] = [];
	const resolutions: unknown[] = [];
	const app = await build(
		t,
		testDependencies({
			pg: fakePg([source]),
			logger: {
				request: () => {},
				failure: () => {},
				consumption: (trace) => consumptions.push(trace),
				resolution: (trace) => resolutions.push(trace),
			},
		})
	);
	const sessionId = "faq-budget";
	const response = await app.inject({
		method: "POST",
		url: "/api/chat",
		headers: { "x-session-id": sessionId },
		payload: { question },
	});
	assert.equal(parseSSE(response.body).at(-1)?.event, "done");
	assert.equal(app.budget.usedTurns(sessionId), 1);
	assert.equal(app.budget.usedTokens(sessionId), 0);
	assert.deepEqual(consumptions, [{ sessionId, tokens: 0 }]);
	assert.equal((resolutions[0] as { mode: string }).mode, "faq");
	assert.equal((resolutions[0] as { entryId: string }).entryId, "arquitectura-rag");
	assert.ok(!JSON.stringify(resolutions).includes(question));
	assert.ok(!JSON.stringify(resolutions).includes(source.content));
	app.budget.record(sessionId, 10_000_000);
	const blocked = await app.inject({
		method: "POST",
		url: "/api/chat",
		headers: { "x-session-id": sessionId },
		payload: { question },
	});
	assert.equal(
		(parseSSE(blocked.body)[0].data as { code: string }).code,
		"SESSION_BUDGET_EXCEEDED"
	);
	assert.equal(consumptions.length, 1);
});

test("sin sesión la FAQ no registra consumo y el recorrido RAG se distingue", async (t) => {
	const consumptions: unknown[] = [];
	const resolutions: unknown[] = [];
	const app = await build(
		t,
		testDependencies({
			pg: fakePg([source]),
			logger: {
				request: () => {},
				failure: () => {},
				consumption: (trace) => consumptions.push(trace),
				resolution: (trace) => resolutions.push(trace),
			},
		})
	);
	await app.inject({ method: "POST", url: "/api/chat", payload: { question } });
	await app.inject({ method: "POST", url: "/api/chat", payload: { question: "Otra pregunta" } });
	assert.equal(consumptions.length, 0);
	assert.deepEqual(
		resolutions.map((trace) => (trace as { mode: string }).mode),
		["faq", "rag"]
	);
	assert.equal((resolutions[1] as { entryId?: string }).entryId, undefined);
});

test("los turnos FAQ agotan el límite de turnos aunque no consuman tokens", async (t) => {
	const app = await build(t, testDependencies({ pg: fakePg([source]) }));
	for (let turn = 0; turn < chatConfig.sessionBudget.maxTurns; turn++) {
		const response = await app.inject({
			method: "POST",
			url: "/api/chat",
			remoteAddress: `10.0.0.${turn + 1}`,
			headers: { "x-session-id": "turn-limit" },
			payload: { question },
		});
		assert.equal(parseSSE(response.body).at(-1)?.event, "done");
	}
	const blocked = await app.inject({
		method: "POST",
		url: "/api/chat",
		remoteAddress: "10.1.0.1",
		headers: { "x-session-id": "turn-limit" },
		payload: { question },
	});
	assert.match((parseSSE(blocked.body)[0].data as { message: string }).message, /question limit/);
	assert.equal(app.budget.usedTokens("turn-limit"), 0);
});

test("las respuestas FAQ respetan el límite global diario", async (t) => {
	const app = await build(t, testDependencies({ pg: fakePg([source]) }));
	for (let index = 0; index < GLOBAL_MAX; index++) {
		const response = await app.inject({
			method: "POST",
			url: "/api/chat",
			remoteAddress: `10.0.${Math.floor(index / 200)}.${(index % 200) + 1}`,
			payload: { question },
		});
		assert.equal(response.statusCode, 200);
	}
	const blocked = await app.inject({
		method: "POST",
		url: "/api/chat",
		remoteAddress: "10.2.0.1",
		payload: { question },
	});
	assert.equal(blocked.statusCode, 429);
	assert.equal(blocked.json().error.code, "GLOBAL_LIMIT_EXCEEDED");
});

test("desconectar durante la consulta FAQ evita responder y consumir un turno", async (t) => {
	let start!: () => void;
	let release!: () => void;
	let closed!: () => void;
	const started = new Promise<void>((resolve) => {
		start = resolve;
	});
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const disconnected = new Promise<void>((resolve) => {
		closed = resolve;
	});
	t.after(() => release());
	let embeddings = 0;
	const pg = fakePg();
	pg.query = (async () => {
		start();
		await gate;
		return { rows: [source] };
	}) as unknown as typeof pg.query;
	const app = await build(
		t,
		testDependencies({
			pg,
			embedContent: async () => {
				embeddings++;
				throw new Error("Trabajo inesperado");
			},
		})
	);
	await app.listen({ port: 0, host: "127.0.0.1" });
	app.server.once("request", (_request, response) => response.once("close", closed));
	const address = app.server.address() as { port: number };
	const controller = new AbortController();
	const rejected = assert.rejects(
		fetch(`http://127.0.0.1:${address.port}/api/chat`, {
			method: "POST",
			headers: { "Content-Type": "application/json", "x-session-id": "cancelled" },
			body: JSON.stringify({ question }),
			signal: controller.signal,
		}),
		{ name: "AbortError" }
	);
	await started;
	controller.abort();
	await disconnected;
	release();
	await rejected;
	await new Promise<void>((resolve) => setImmediate(resolve));
	assert.equal(embeddings, 0);
	assert.equal(app.budget.usedTurns("cancelled"), 0);
});
