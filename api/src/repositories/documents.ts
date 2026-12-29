import type { PoolClient } from "pg";

type TransactionClient = Pick<PoolClient, "query">;
export type QueryClient = { query: TransactionClient["query"] };

export type DocumentChunk = {
	chunkIndex: number;
	text: string;
	embedding: string;
};

type InsertDocumentInput = {
	content: string;
	source: string;
	title: string;
	version: string;
};

function documentRepository(client: TransactionClient) {
	const findIdBySourceAndVersion = async (source: string, version: string) => {
		const result = await client.query<{ id: string }>(
			`SELECT id
			 FROM documents
			 WHERE source = $1 AND version = $2`,
			[source, version]
		);

		return result.rows[0]?.id;
	};

	const deactivateBySource = async (source: string) => {
		await client.query(
			`UPDATE documents
			 SET is_active = FALSE
			 WHERE source = $1 AND is_active = TRUE`,
			[source]
		);
	};

	const activateById = async (id: string) => {
		await client.query("UPDATE documents SET is_active = TRUE WHERE id = $1", [id]);
	};

	const insertDocument = async ({ content, source, title, version }: InsertDocumentInput) => {
		const result = await client.query<{ id: string }>(
			`INSERT INTO documents (source, title, version, content)
			 VALUES ($1, $2, $3, $4)
			 RETURNING id`,
			[source, title, version, content]
		);
		const documentId = result.rows[0]?.id;
		if (!documentId) {
			throw new Error(`No document ID returned for source: ${source}`);
		}

		return documentId;
	};

	const insertChunks = async (documentId: string, chunks: DocumentChunk[]) => {
		for (const chunk of chunks) {
			await client.query(
				`INSERT INTO document_chunks (document_id, chunk_index, content, embedding)
				 VALUES ($1, $2, $3, $4)`,
				[documentId, chunk.chunkIndex, chunk.text, chunk.embedding]
			);
		}
	};

	const findChunksByDocumentId = async (documentId: string) => {
		const result = await client.query<{
			chunk_index: number;
			content: string;
			embedding: string;
		}>(
			`SELECT chunk_index, content, embedding
			 FROM document_chunks
			 WHERE document_id = $1
			 ORDER BY chunk_index`,
			[documentId]
		);

		return result.rows;
	};

	return {
		activateById,
		deactivateBySource,
		findChunksByDocumentId,
		findIdBySourceAndVersion,
		insertChunks,
		insertDocument,
	};
}

export const findChunksByEmbedding = async (
	queryClient: QueryClient,
	embedding: string,
	threshold: number,
	limit = 5
) => {
	const result = await queryClient.query<{
		document_id: string;
		chunk_index: number;
		title: string;
		content: string;
		distance: number;
	}>(
		`SELECT dc.document_id, dc.chunk_index, d.title, dc.content,
		        dc.embedding <=> $1 AS distance
		 FROM document_chunks dc
		 JOIN documents d ON d.id = dc.document_id
		 WHERE d.is_active = TRUE
		   AND dc.embedding <=> $1 < $2
		 ORDER BY distance
		 LIMIT $3`,
		[embedding, threshold, limit]
	);

	return result.rows;
};

export default documentRepository;

/** Atribución FAQ en una sola instantánea, restringida a las versiones aprobadas. */
export const findApprovedFaqSources = async (
	client: QueryClient,
	sources: readonly { source: string; version: string }[],
	queryVector: string
) => {
	const result = await client.query<{
		document_id: string;
		chunk_index: number;
		title: string;
		content: string;
		distance: number;
	}>(
		`SELECT matched.*
   FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS approved(source, version, position)
   CROSS JOIN LATERAL (
    SELECT d.id AS document_id, dc.chunk_index, d.title, dc.content,
           dc.embedding <=> $3::vector AS distance
    FROM documents d JOIN document_chunks dc ON dc.document_id = d.id
    WHERE d.source = approved.source AND d.version = approved.version AND d.is_active = TRUE
    ORDER BY dc.embedding <=> $3::vector, dc.chunk_index
    LIMIT 1
   ) matched
   ORDER BY approved.position`,
		[sources.map((source) => source.source), sources.map((source) => source.version), queryVector]
	);
	return result.rows.length === sources.length ? result.rows : [];
};
