import { findApprovedFaqSources, type QueryClient } from "../repositories/documents";
import type { ChatSource } from "./chat";
import { embeddingSignature } from "./embedding.config";
import preparedFaq from "./faq.prepared.json";
import {
	type FaqEntry,
	faqDefinitionVersion,
	faqEntries,
	normalizeFaqQuestion,
	type PreparedFaq,
	querySignature,
	validateFaqEntries,
	validateFaqVector,
} from "./faqCatalog";

export type FaqAnswer = { id: string; answer: string; sources: ChatSource[] };

/** Se construye antes de admitir tráfico. Los artefactos obsoletos no se activan. */
export const createFaqResolver = (
	pg: QueryClient,
	entries: readonly FaqEntry[] = faqEntries,
	artifacts: readonly PreparedFaq[] = preparedFaq
) => {
	validateFaqEntries(entries);
	const questions = new Map<string, { entry: FaqEntry; artifact: PreparedFaq }>();
	for (const entry of entries) {
		const candidates = artifacts.filter((artifact) => artifact.id === entry.id);
		if (candidates.length > 1) throw new Error("Duplicate prepared FAQ entry");
		const artifact = candidates[0];
		if (
			!artifact ||
			artifact.definitionVersion !== faqDefinitionVersion(entry) ||
			artifact.embeddingSignature !== embeddingSignature ||
			artifact.querySignature !== querySignature ||
			artifact.sources.length !== entry.sources.length ||
			!artifact.sources.every(
				(source, index) =>
					source.source === entry.sources[index] && /^[a-f0-9]{64}$/.test(source.version)
			)
		)
			continue;
		validateFaqVector(artifact.queryVector);
		for (const question of [entry.question, ...entry.variants]) {
			questions.set(normalizeFaqQuestion(question), { entry, artifact });
		}
	}
	return async (question: string): Promise<FaqAnswer | undefined> => {
		const match = questions.get(normalizeFaqQuestion(question));
		if (!match) return undefined;
		const rows = await findApprovedFaqSources(
			pg,
			match.artifact.sources,
			match.artifact.queryVector
		);
		if (rows.length === 0 || rows.some((row) => !Number.isFinite(row.distance))) return undefined;
		return {
			id: match.entry.id,
			answer: match.entry.answer,
			sources: rows.map((row) => ({
				documentId: row.document_id,
				chunkIndex: row.chunk_index,
				title: row.title,
				content: row.content,
				distance: row.distance,
			})),
		};
	};
};
