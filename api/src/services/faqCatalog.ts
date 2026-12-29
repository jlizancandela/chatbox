import { createHash } from "node:crypto";
import { EMBEDDING_DIMENSION, embeddingSignature, QUERY_PROMPT } from "./embedding.config";

export type FaqEntry = {
	id: string;
	question: string;
	variants: readonly string[];
	answer: string;
	sources: readonly string[];
};

export type PreparedFaq = {
	id: string;
	definitionVersion: string;
	embeddingSignature: string;
	querySignature: string;
	queryVector: string;
	sources: { source: string; version: string }[];
};

export const faqEntries: readonly FaqEntry[] = [
	{
		id: "arquitectura-rag",
		question: "¿Cómo funciona la arquitectura RAG de este chatbox?",
		variants: [],
		answer: `Este chat combina búsqueda documental y generación de respuestas. Su API utiliza Fastify y TypeScript.

Primero, EmbeddingGemma convierte la pregunta en un vector dentro del propio servidor. Después, PostgreSQL con pgvector busca fragmentos relevantes del currículum y los repositorios de Jorge. Si existe historial, también lo utiliza para contextualizar la búsqueda.

Con los fragmentos recuperados, Groq genera una respuesta que se envía progresivamente al widget mediante SSE. Si no encuentra contexto, el sistema termina sin llamar a Groq.

El widget está desarrollado con Preact y Vite y se integra en el portfolio como paquete reutilizable.`,
		sources: ["informe-github-jlizancandela.md"],
	},
	{
		id: "experiencia-typescript-react",
		question: "¿Qué experiencia y proyectos tiene Jorge en TypeScript y React?",
		variants: [],
		answer: `Jorge es desarrollador web full stack junior, graduado en Desarrollo de Aplicaciones Web. Utiliza TypeScript, React y Preact en proyectos propios.

Entre sus proyectos destacan Chatbox, con API en Fastify y TypeScript y widget en Preact, y su portfolio, construido con Astro y Preact.

Con React y TypeScript ha desarrollado HeroApp y un carrusel. También cuenta con un componente de consentimiento en React y una aplicación de consulta de películas con React Router y pruebas con Vitest y MSW.

Complementa esta práctica con formación especializada en React, hooks y gestión de estado. Sus prácticas FCT se centraron en WordPress.`,
		sources: ["curriculum-jorge-lizan.md", "informe-github-jlizancandela.md"],
	},
	{
		id: "competencias-bases-datos-backend",
		question: "¿Cuáles son sus competencias en bases de datos y backend?",
		variants: [],
		answer: `Jorge desarrolla backend con PHP y con Node.js sobre TypeScript, y trabaja con bases de datos MySQL y PostgreSQL.

En su sistema de reservas utiliza PHP 8.2, MySQL y PDO, con organización por módulos siguiendo DDD. El proyecto incluye pruebas con Pest y Mockery, pagos con Stripe y despliegue con Docker Compose.

En Chatbox utiliza Fastify 5, TypeScript estricto y PostgreSQL con pgvector para recuperación vectorial, con migraciones mediante node-pg-migrate y pruebas con node:test.

Su currículum también recoge conocimientos de Laravel y Express. Estos proyectos muestran práctica en APIs, acceso a datos, integraciones externas, pruebas e integración continua con GitHub Actions.`,
		sources: ["curriculum-jorge-lizan.md", "informe-github-jlizancandela.md"],
	},
];

export const querySignature = `${embeddingSignature}|${QUERY_PROMPT}`;

export const normalizeFaqQuestion = (question: string): string =>
	question.toLowerCase().replace(/[¿?]/g, "").trim().replace(/\s+/g, " ");

export const faqDefinitionVersion = (entry: FaqEntry): string =>
	createHash("sha256").update(JSON.stringify(entry)).digest("hex");

export const validateFaqEntries = (entries: readonly FaqEntry[]): void => {
	const questions = new Map<string, string>();
	const ids = new Set<string>();
	for (const entry of entries) {
		if (
			!entry.id ||
			ids.has(entry.id) ||
			!entry.answer.trim() ||
			entry.sources.length === 0 ||
			new Set(entry.sources).size !== entry.sources.length
		) {
			throw new Error("Invalid FAQ entry");
		}
		ids.add(entry.id);
		for (const question of [entry.question, ...entry.variants]) {
			const normalized = normalizeFaqQuestion(question);
			const owner = questions.get(normalized);
			if (!normalized || (owner !== undefined && owner !== entry.id)) {
				throw new Error("Duplicate or empty normalized FAQ question");
			}
			questions.set(normalized, entry.id);
		}
	}
};

export const validateFaqVector = (sqlVector: string): void => {
	const vector: unknown = JSON.parse(sqlVector);
	if (
		!Array.isArray(vector) ||
		vector.length !== EMBEDDING_DIMENSION ||
		!vector.every((value: unknown) => typeof value === "number" && Number.isFinite(value))
	) {
		throw new Error("Invalid FAQ vector dimension or components");
	}
	const squaredNorm = vector.reduce((sum: number, value: number) => sum + value * value, 0);
	if (Math.abs(squaredNorm - 1) > 0.0001) {
		throw new Error("FAQ vector must be L2 normalized");
	}
};
