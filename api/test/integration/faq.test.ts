import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import type { AppDependencies } from "../../src/dependencies";
import preparedFaq from "../../src/services/faq.prepared.json";
import { build, fakeGroq, parseSSE, type TestContext, testDependencies } from "../helper";

// La atribución utiliza documentos con el nombre real en un esquema exclusivo del test.
// No cambia versiones del corpus que pueda existir en la base de desarrollo.
const isolatedPool = async (t: TestContext): Promise<Pool> => {
	const schema = `faq_${randomUUID().replaceAll("-", "")}`;
	const pool = new Pool({
		connectionString: process.env.DATABASE_URL,
		options: `-c search_path=${schema},public`,
	});
	await pool.query(`CREATE SCHEMA ${schema}`);
	t.after(async () => {
		await pool.query(`DROP SCHEMA ${schema} CASCADE`);
		await pool.end();
	});
	await pool.query(await readFile("database/migrations/001_initial_schema.sql", "utf8"));
	return pool;
};

test("la FAQ atribuye distancias reales y vuelve a RAG al perder vigencia su fuente", async (t) => {
	const pool = await isolatedPool(t);
	const approved = preparedFaq[0];
	const ref = approved.sources[0];
	const vector = approved.queryVector;
	const result = await pool.query<{ id: string }>(
		"INSERT INTO documents (source, version, title, content) VALUES ($1, $2, 'Informe de GitHub', 'Fuente de prueba') RETURNING id",
		[ref.source, ref.version]
	);
	const id = result.rows[0].id;
	// Dos distancias conocidas, 0 y 2, sin depender de inferencia ni calidad semántica.
	const opposite = JSON.stringify((JSON.parse(vector) as number[]).map((value) => -value));
	await pool.query(
		"INSERT INTO document_chunks (document_id, chunk_index, content, embedding) VALUES ($1, 0, 'Fragmento aprobado', $2::vector), ($1, 1, 'Otro fragmento', $3::vector)",
		[id, vector, opposite]
	);
	const pg = pool as unknown as AppDependencies["pg"];
	const app = await build(
		t,
		testDependencies({
			pg,
			embedContent: async () => {
				throw new Error("No debe inferir durante un acierto");
			},
			groqClient: fakeGroq([], { failWith: new Error("No debe generar durante un acierto") })
				.client,
		})
	);
	const ask = () =>
		app.inject({
			method: "POST",
			url: "/api/chat",
			payload: { question: "¿Cómo funciona la arquitectura RAG de este chatbox?" },
		});
	const response = await ask();
	const frames = parseSSE(response.body);
	assert.deepEqual(
		frames.map((frame) => frame.event),
		["sources", "token", "done"]
	);
	const sources = (
		frames[0].data as {
			sources: { documentId: string; chunkIndex: number; content: string; distance: number }[];
		}
	).sources;
	assert.equal(sources.length, 1);
	assert.equal(sources[0].documentId, id);
	assert.equal(sources[0].chunkIndex, 0);
	assert.equal(sources[0].content, "Fragmento aprobado");
	assert.ok(Math.abs(sources[0].distance) < 0.000001);
	// Si deja de ser elegible, se alcanza el proveedor RAG, que aquí falla a propósito.
	for (const mutation of [
		"UPDATE documents SET is_active = FALSE",
		"UPDATE documents SET is_active = TRUE, version = 'changed'",
		"DELETE FROM documents",
	]) {
		await pool.query(mutation);
		const invalid = parseSSE((await ask()).body);
		assert.equal(invalid[0].event, "error");
		assert.ok(!(await ask()).body.includes("Este chat combina"));
	}
});

const multiSourceCases = [
	{
		id: "experiencia-typescript-react",
		question: "¿Qué experiencia y proyectos tiene Jorge en TypeScript y React?",
	},
	{
		id: "competencias-bases-datos-backend",
		question: "¿Cuáles son sus competencias en bases de datos y backend?",
	},
];

for (const { id, question } of multiSourceCases) {
	test(`${id} conserva ambas fuentes y deja de ser elegible si cualquiera cambia`, async (t) => {
		const pool = await isolatedPool(t);
		const artifact = preparedFaq.find((entry) => entry.id === id);
		assert.ok(artifact);
		const refs = artifact.sources;
		assert.deepEqual(
			refs.map((ref) => ref.source),
			["curriculum-jorge-lizan.md", "informe-github-jlizancandela.md"]
		);

		// Vectores de fragmento sintéticos: dos ejes opuestos en la dimensión de
		// mayor magnitud del vector preparado. Sus distancias coseno se conocen
		// analíticamente (1 ± |componente|). No se invoca ningún modelo.
		const query = JSON.parse(artifact.queryVector) as number[];
		const axis = query.reduce(
			(best, component, index) => (Math.abs(component) > Math.abs(query[best]) ? index : best),
			0
		);
		const component = Math.abs(query[axis]);
		const near = query.map((_, index) => (index === axis ? Math.sign(query[axis]) : 0));
		const far = near.map((value) => -value);
		const fixtures = [
			{
				ref: refs[0],
				title: "Currículum",
				content: "Fragmento del currículum",
				embedding: near,
				chunkCount: 6,
				documentId: "",
			},
			{
				ref: refs[1],
				title: "Informe de GitHub",
				content: "Fragmento del informe",
				embedding: far,
				chunkCount: 1,
				documentId: "",
			},
		];
		const insert = async (fixture: (typeof fixtures)[number]): Promise<string> => {
			const { ref, title, content, embedding, chunkCount } = fixture;
			const { rows } = await pool.query<{ id: string }>(
				"INSERT INTO documents (source, version, title, content) VALUES ($1, $2, $3, $4) RETURNING id",
				[ref.source, ref.version, title, content]
			);
			const documentId = rows[0].id;
			// Seis fragmentos más cercanos en la primera fuente bastan para
			// expulsar la segunda si se aplicase un topK global de cinco.
			for (let chunk = 0; chunk < chunkCount; chunk++) {
				await pool.query(
					"INSERT INTO document_chunks (document_id, chunk_index, content, embedding) VALUES ($1, $2, $3, $4::vector)",
					[documentId, chunk, content, JSON.stringify(embedding)]
				);
			}
			return documentId;
		};
		for (const fixture of fixtures) {
			fixture.documentId = await insert(fixture);
		}
		const unrelated = await pool.query<{ id: string }>(
			"INSERT INTO documents (source, version, title, content) VALUES ('ajeno.md', 'other', 'Ajeno', 'Ajeno') RETURNING id"
		);
		await pool.query(
			"INSERT INTO document_chunks (document_id, chunk_index, content, embedding) VALUES ($1, 0, 'Ajeno', $2::vector)",
			[unrelated.rows[0].id, JSON.stringify(near)]
		);

		let embeddingCalls = 0;
		const app = await build(
			t,
			testDependencies({
				pg: pool as unknown as AppDependencies["pg"],
				embedContent: async () => {
					embeddingCalls++;
					return near;
				},
				groqClient: fakeGroq(["Respuesta RAG"]).client,
			})
		);
		const ask = async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/chat",
				payload: { question },
			});
			assert.equal(response.statusCode, 200);
			return parseSSE(response.body);
		};
		const assertDirect = async () => {
			const previousCalls = embeddingCalls;
			const frames = await ask();
			assert.deepEqual(
				frames.map(({ event }) => event),
				["sources", "token", "done"]
			);
			assert.notDeepEqual(frames[1].data, { token: "Respuesta RAG" });
			const { sources } = frames[0].data as {
				sources: {
					documentId: string;
					chunkIndex: number;
					title: string;
					content: string;
					distance: number;
				}[];
			};
			assert.equal(sources.length, 2);
			assert.deepEqual(
				sources.map(({ documentId, chunkIndex, title, content }) => ({
					documentId,
					chunkIndex,
					title,
					content,
				})),
				fixtures.map(({ documentId, title, content }) => ({
					documentId,
					chunkIndex: 0,
					title,
					content,
				}))
			);
			assert.ok(Math.abs(sources[0].distance - (1 - component)) < 0.000001);
			assert.ok(Math.abs(sources[1].distance - (1 + component)) < 0.000001);
			assert.equal(embeddingCalls, previousCalls);
		};
		const assertFallback = async () => {
			const previousCalls = embeddingCalls;
			const frames = await ask();
			assert.deepEqual(
				frames.map(({ event }) => event),
				["sources", "token", "done"]
			);
			assert.deepEqual(frames[1].data, { token: "Respuesta RAG" });
			assert.equal(embeddingCalls, previousCalls + 1);
		};
		await assertDirect();
		for (const fixture of fixtures) {
			await pool.query("UPDATE documents SET version = 'changed' WHERE id = $1", [
				fixture.documentId,
			]);
			await assertFallback();
			await pool.query("UPDATE documents SET version = $2 WHERE id = $1", [
				fixture.documentId,
				fixture.ref.version,
			]);
			await assertDirect();

			await pool.query("UPDATE documents SET is_active = FALSE WHERE id = $1", [
				fixture.documentId,
			]);
			await assertFallback();
			await pool.query("UPDATE documents SET is_active = TRUE WHERE id = $1", [fixture.documentId]);
			await assertDirect();

			await pool.query("DELETE FROM documents WHERE id = $1", [fixture.documentId]);
			await assertFallback();
			fixture.documentId = await insert(fixture);
			await assertDirect();
		}
	});
}
