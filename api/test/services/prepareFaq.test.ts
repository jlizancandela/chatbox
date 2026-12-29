import assert from "node:assert/strict";
import { test } from "node:test";
import { embeddingService } from "../../src/services/embedding";
import { QUERY_PROMPT } from "../../src/services/embedding.config";
import { createFaqResolver } from "../../src/services/faq";
import preparedFaq from "../../src/services/faq.prepared.json";
import {
	faqEntries,
	normalizeFaqQuestion,
	validateFaqEntries,
} from "../../src/services/faqCatalog";
import { prepareFaqCatalog } from "../../src/services/prepareFaq";
import { fakePg } from "../helper";
import { vectorOf } from "../vector";

const entry = faqEntries[0];
const read = async () => "Fuente revisada";
const embed = embeddingService(async () => vectorOf()).embedText;

test("el catálogo y sus artefactos contienen exactamente las tres preguntas del widget", () => {
	assert.deepEqual(
		faqEntries.map(({ question }) => question),
		[
			"¿Cómo funciona la arquitectura RAG de este chatbox?",
			"¿Qué experiencia y proyectos tiene Jorge en TypeScript y React?",
			"¿Cuáles son sus competencias en bases de datos y backend?",
		]
	);
	assert.ok(faqEntries.every(({ variants }) => variants.length === 0));
	assert.equal(new Set(faqEntries.map(({ question }) => normalizeFaqQuestion(question))).size, 3);
	assert.doesNotThrow(() => validateFaqEntries(faqEntries));
	assert.deepEqual(
		faqEntries.map(({ sources }) => sources),
		[
			["informe-github-jlizancandela.md"],
			["curriculum-jorge-lizan.md", "informe-github-jlizancandela.md"],
			["curriculum-jorge-lizan.md", "informe-github-jlizancandela.md"],
		]
	);
	assert.deepEqual(
		preparedFaq.map(({ id }) => id),
		faqEntries.map(({ id }) => id)
	);
});

test("la preparación produce un candidato reproducible con el prefijo de consulta", async () => {
	let input = "";
	const embedText = embeddingService(async (text) => {
		input = text;
		return vectorOf();
	}).embedText;
	const [prepared] = await prepareFaqCatalog([entry], read, embedText);
	assert.equal(input, `${QUERY_PROMPT}¿Cómo funciona la arquitectura RAG de este chatbox?`);
	assert.equal(prepared.sources[0].source, "informe-github-jlizancandela.md");
	assert.match(prepared.sources[0].version, /^[a-f0-9]{64}$/);
	assert.equal(JSON.parse(prepared.queryVector).length, 768);
	assert.deepEqual(await prepareFaqCatalog([entry], read, embedText), [prepared]);
});

test("la preparación rechaza colisiones antes de leer fuentes o embeber", async () => {
	const forbidden = async (): Promise<never> => {
		throw new Error("Trabajo externo inesperado");
	};
	await assert.rejects(
		prepareFaqCatalog(
			[
				entry,
				{ ...entry, id: "otra", question: "CÓMO FUNCIONA LA ARQUITECTURA RAG DE ESTE CHATBOX" },
			],
			forbidden,
			forbidden
		),
		/Duplicate/
	);
	await assert.rejects(
		prepareFaqCatalog(
			[entry, { ...entry, id: "otra", question: "Otra pregunta", variants: [entry.question] }],
			forbidden,
			forbidden
		),
		/Duplicate/
	);
	// La construcción que utiliza la ruta también rechaza el catálogo antes de servir tráfico.
	assert.throws(() => createFaqResolver(fakePg(), [entry, entry], []), /Invalid FAQ entry/);
});

for (const queryVector of [
	"[1,0]",
	JSON.stringify(Array(768).fill(0)),
	JSON.stringify(Array(768).fill(1)),
]) {
	test("un artefacto con vector inválido no se puede preparar", async () => {
		await assert.rejects(
			prepareFaqCatalog([entry], read, async () => queryVector),
			/FAQ vector/
		);
	});
}

for (const field of ["embeddingSignature", "querySignature", "definitionVersion"] as const) {
	test(`un artefacto con ${field} obsoleto no resuelve respuestas`, async () => {
		const [artifact] = await prepareFaqCatalog([entry], read, embed);
		const pg = fakePg();
		pg.query = (async () => {
			throw new Error("No se debe consultar un artefacto obsoleto");
		}) as typeof pg.query;
		const resolve = createFaqResolver(pg, [entry], [{ ...artifact, [field]: "old" }]);
		assert.equal(await resolve(entry.question), undefined);
	});
}

test("cambiar la respuesta, pregunta o fuentes exige preparar y revisar otro candidato", async () => {
	const [artifact] = await prepareFaqCatalog([entry], read, embed);
	for (const changed of [
		{ ...entry, answer: "Otra respuesta" },
		{ ...entry, question: "Otra pregunta" },
		{ ...entry, sources: ["otro.md"] },
	]) {
		const resolve = createFaqResolver(fakePg(), [changed], [artifact]);
		assert.equal(await resolve(changed.question), undefined);
	}
	const [updated] = await prepareFaqCatalog([entry], async () => "Fuente modificada", embed);
	assert.notEqual(updated.sources[0].version, artifact.sources[0].version);
	assert.equal(artifact.sources[0].version.length, 64);
});
