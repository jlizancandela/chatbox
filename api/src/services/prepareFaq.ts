import path from "node:path";
import { computeDocumentVersion, resolveDisplayTitle } from "./documentIdentity";
import type { EmbedTextFn } from "./embedding";
import { embeddingSignature } from "./embedding.config";
import {
	type FaqEntry,
	faqDefinitionVersion,
	type PreparedFaq,
	querySignature,
	validateFaqEntries,
	validateFaqVector,
} from "./faqCatalog";

/** Prepara un candidato para revisión. No accede a una base de datos. */
export const prepareFaqCatalog = async (
	entries: readonly FaqEntry[],
	readSource: (source: string) => Promise<string>,
	embedText: EmbedTextFn
): Promise<PreparedFaq[]> => {
	validateFaqEntries(entries);
	const prepared: PreparedFaq[] = [];
	for (const entry of entries) {
		const sources: PreparedFaq["sources"] = [];
		for (const source of entry.sources) {
			const content = await readSource(source);
			const title = resolveDisplayTitle(source, path.parse(source).name);
			sources.push({
				source,
				version: computeDocumentVersion({ content, title, embeddingSignature }),
			});
		}
		const queryVector = await embedText(entry.question, { purpose: "query" });
		validateFaqVector(queryVector);
		prepared.push({
			id: entry.id,
			definitionVersion: faqDefinitionVersion(entry),
			embeddingSignature,
			querySignature,
			queryVector,
			sources,
		});
	}
	return prepared;
};
