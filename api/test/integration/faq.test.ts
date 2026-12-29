import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import type { AppDependencies } from "../../src/dependencies";
import preparedFaq from "../../src/services/faq.prepared.json";
import { build, fakeGroq, parseSSE, testDependencies } from "../helper";

// La atribución utiliza documentos con el nombre real en un esquema exclusivo del test.
// No cambia versiones del corpus que pueda existir en la base de desarrollo.
test("la FAQ atribuye distancias reales y vuelve a RAG al perder vigencia su fuente", async (t) => {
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
