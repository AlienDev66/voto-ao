import { prisma } from "@/lib/prisma";

export type PublishResult = {
  scanned: number;
  published: number;
  skipped: number;
  slugs: string[];
};

function slugify(input: string) {
  return String(input)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

function labelFor(kind: string) {
  if (kind === "noticia") return "Assembleia Nacional — Notícia";
  if (kind === "dan_i") return "Diário da Assembleia Nacional — I Série";
  if (kind === "dan_ii") return "Diário da Assembleia Nacional — II Série";
  if (kind === "pdf") return "Assembleia Nacional — PDF";
  return "Assembleia Nacional";
}

/**
 * Publica extracções em revisão que passam o limiar de qualidade.
 * Posições partido a partido ficam "desconhecido" quando a fonte não as indica.
 */
export async function publishPendingExtractions(options?: {
  minConfidence?: number;
  ids?: string[];
}): Promise<PublishResult> {
  const minConfidence = options?.minConfidence ?? 0.68;
  const where: {
    status: string;
    voteId: null;
    confidence: { gte: number };
    votesFor: { not: null };
    votesAgainst: { not: null };
    id?: { in: string[] };
  } = {
    status: "needs_review",
    voteId: null,
    confidence: { gte: minConfidence },
    votesFor: { not: null },
    votesAgainst: { not: null },
  };
  if (options?.ids?.length) where.id = { in: options.ids };

  const candidates = await prisma.voteExtraction.findMany({
    where,
    include: { document: true },
    orderBy: [{ confidence: "desc" }, { date: "desc" }],
  });

  const parties = await prisma.party.findMany();
  let published = 0;
  let skipped = 0;
  const slugs: string[] = [];

  for (const ex of candidates) {
    if (ex.votesFor == null || ex.votesAgainst == null) {
      skipped++;
      continue;
    }

    const abstentions = ex.abstentions ?? 0;
    const result =
      ex.result || (ex.votesFor >= ex.votesAgainst ? "aprovada" : "rejeitada");
    const date = ex.date || ex.document.publishedAt || new Date();
    const baseSlug = slugify(ex.plainTitle || ex.title) || `votacao-${ex.id.slice(0, 8)}`;

    const duplicate = await prisma.proposal.findFirst({
      where: {
        sourceUrl: ex.document.url,
        OR: [
          { plainTitle: ex.plainTitle || ex.title },
          { officialTitle: ex.title },
        ],
      },
    });
    if (duplicate) {
      await prisma.voteExtraction.update({
        where: { id: ex.id },
        data: { status: "rejected", proposalId: duplicate.id },
      });
      skipped++;
      continue;
    }

    let slug = baseSlug;
    let n = 2;
    while (await prisma.proposal.findUnique({ where: { slug } })) {
      slug = `${baseSlug}-${n++}`;
    }

    const proposal = await prisma.proposal.create({
      data: {
        slug,
        officialTitle: ex.title,
        plainTitle: ex.plainTitle || ex.title,
        plainSummary: ex.rawSnippet
          ? `Extraído automaticamente de fonte oficial. ${ex.rawSnippet}`
          : "Extraído automaticamente de fonte oficial da Assembleia Nacional.",
        status: result,
        authorLabel: "Assembleia Nacional (fonte oficial)",
        sourceUrl: ex.document.url,
        sourceLabel: labelFor(ex.document.kind),
      },
    });

    const vote = await prisma.vote.create({
      data: {
        proposalId: proposal.id,
        date,
        stage: ex.stage || "Plenário",
        votesFor: ex.votesFor,
        votesAgainst: ex.votesAgainst,
        abstentions,
        result,
        sourceUrl: ex.document.url,
        sourceLabel: labelFor(ex.document.kind),
        positions: {
          create: parties.map((p) => ({
            partyId: p.id,
            stance: "desconhecido",
          })),
        },
      },
    });

    await prisma.voteExtraction.update({
      where: { id: ex.id },
      data: {
        status: "published",
        proposalId: proposal.id,
        voteId: vote.id,
      },
    });

    published++;
    slugs.push(slug);
  }

  return { scanned: candidates.length, published, skipped, slugs };
}
