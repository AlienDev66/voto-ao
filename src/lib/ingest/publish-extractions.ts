import { prisma } from "@/lib/prisma";
import { cleanProposalTitle, simplifyTitle } from "@/lib/ingest/extract-votes";

export type PublishResult = {
  scanned: number;
  published: number;
  skipped: number;
  slugs: string[];
};

const MAX_SEATS = 220;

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

function qualityGate(input: {
  votesFor: number;
  votesAgainst: number;
  abstentions: number;
  result: string;
  title: string;
  stage: string | null;
}) {
  const total = input.votesFor + input.votesAgainst + input.abstentions;
  if (total <= 0 || total > MAX_SEATS) return "tally_out_of_range";
  if (
    input.votesFor > MAX_SEATS ||
    input.votesAgainst > MAX_SEATS ||
    input.abstentions > MAX_SEATS
  ) {
    return "tally_out_of_range";
  }
  if (input.result === "aprovada" && input.votesFor < input.votesAgainst) {
    return "result_mismatch";
  }
  if (input.result === "rejeitada" && input.votesAgainst < input.votesFor) {
    return "result_mismatch";
  }
  const title = input.title.trim();
  if (title.length < 12) return "title_too_short";
  if (/com \d+ votos a favor|em sessão plenária realizada|levantem a mão/i.test(title)) {
    return "title_noisy";
  }
  // Plenário com quórum minúsculo costuma ser parse errado (excepto especialidade/comissão).
  if (
    total < 25 &&
    !/especialidade|comissão/i.test(`${input.stage || ""} ${title}`)
  ) {
    return "plenary_too_small";
  }
  return null;
}

/**
 * Publica extracções em revisão que passam o limiar de qualidade.
 * Posições partido a partido ficam "desconhecido" quando a fonte não as indica.
 */
export async function publishPendingExtractions(options?: {
  minConfidence?: number;
  ids?: string[];
}): Promise<PublishResult> {
  const minConfidence = options?.minConfidence ?? 0.72;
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
    const plainTitle = simplifyTitle(ex.plainTitle || ex.title).slice(0, 140);
    const officialTitle = cleanProposalTitle(ex.title || plainTitle).slice(0, 240);
    const gate = qualityGate({
      votesFor: ex.votesFor,
      votesAgainst: ex.votesAgainst,
      abstentions,
      result,
      title: plainTitle,
      stage: ex.stage,
    });
    if (gate) {
      skipped++;
      continue;
    }

    const date = ex.date || ex.document.publishedAt || new Date();
    const baseSlug = slugify(plainTitle) || `votacao-${ex.id.slice(0, 8)}`;

    const duplicateByUrl = await prisma.proposal.findFirst({
      where: { sourceUrl: ex.document.url },
      include: { votes: true },
    });
    if (duplicateByUrl) {
      const sameTally = duplicateByUrl.votes.some(
        (v) =>
          v.votesFor === ex.votesFor &&
          v.votesAgainst === ex.votesAgainst &&
          (v.abstentions ?? 0) === abstentions,
      );
      if (sameTally || duplicateByUrl.votes.length === 1) {
        await prisma.voteExtraction.update({
          where: { id: ex.id },
          data: { status: "rejected", proposalId: duplicateByUrl.id },
        });
        skipped++;
        continue;
      }
    }

    const duplicateTitle = await prisma.proposal.findFirst({
      where: {
        OR: [{ plainTitle }, { officialTitle }],
      },
    });
    if (duplicateTitle && duplicateTitle.sourceUrl === ex.document.url) {
      await prisma.voteExtraction.update({
        where: { id: ex.id },
        data: { status: "rejected", proposalId: duplicateTitle.id },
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
        officialTitle,
        plainTitle,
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
        title: officialTitle,
        plainTitle,
        result,
      },
    });

    published++;
    slugs.push(slug);
  }

  return { scanned: candidates.length, published, skipped, slugs };
}
