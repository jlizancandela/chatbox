import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { embeddingService } from "../services/embedding";
import { faqEntries } from "../services/faqCatalog";
import { prepareFaqCatalog } from "../services/prepareFaq";

async function main() {
	const output = process.argv[2];
	if (!output || process.argv.length !== 3) {
		throw new Error("Usage: pnpm faq:prepare <new-output.json>");
	}
	const { embedText } = embeddingService();
	const prepared = await prepareFaqCatalog(
		faqEntries,
		(source) => readFile(join(process.cwd(), "ingest", source), "utf8"),
		embedText
	);
	// Nunca sobrescribe una aprobación existente. El candidato se revisa antes de copiarlo.
	await writeFile(resolve(output), `${JSON.stringify(prepared, null, 2)}\n`, { flag: "wx" });
	console.log(`Prepared ${prepared.length} FAQ candidate(s). Review before activation.`);
}

main().catch(() => {
	console.error("FAQ preparation failed. Check the output path, corpus and local model.");
	process.exitCode = 1;
});
