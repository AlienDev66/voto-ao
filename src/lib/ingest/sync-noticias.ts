import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { extractAgendaFromText } from "@/lib/ingest/extract-agenda";
import { extractVotesFromText, stripHtml } from "@/lib/ingest/extract-votes";
import { publishPendingExtractions } from "@/lib/ingest/publish-extractions";

const API =
  "https://parlamento.ao/api/core/v1/publics/noticias";
const PUBLIC_BASE = "https://parlamento.ao/Noticia_";

export type SyncNoticiasResult = {
  ok: boolean;
  probed: number;
  fetched: number;
  failed: number;
  extractions: number;
  published: number;
  agendaItems: number;
  maxId: number;
  sampleUrls: string[];
  publishedSlugs: string[];
  error?: string;
};

type ApiNewsItem = {
  id: number;
  p?: string;
  context?: string;
  destaque?: string;
  dataEvento?: string | null;
  updated_at?: string;
  created_at?: string;
};

/**
 * Sincroniza notícias recentes via API pública da Assembleia Nacional
 * e publica automaticamente extracções com confiança >= limiar.
 *
 * Fonte: GET /api/core/v1/publics/noticias (JSON). As páginas HTML do portal
 * são SPA e não servem o artigo sem JavaScript.
 */
export async function syncRecentNoticias(options?: {
  pages?: number;
  perPage?: number;
  budgetMs?: number;
  autoPublish?: boolean;
  minConfidence?: number;
}): Promise<SyncNoticiasResult> {
  const pages = options?.pages ?? 3;
  const perPage = options?.perPage ?? 10;
  const budgetMs = options?.budgetMs ?? 50_000;
  const autoPublish = options?.autoPublish ?? true;
  const minConfidence = options?.minConfidence ?? 0.72;
  const startedAt = Date.now();

  const run = await prisma.ingestRun.create({ data: {} });
  const sampleUrls: string[] = [];
  let probed = 0;
  let fetched = 0;
  let failed = 0;
  let extractions = 0;
  let published = 0;
  let agendaItems = 0;
  let publishedSlugs: string[] = [];
  let maxId = 0;

  try {
    for (let page = 1; page <= pages; page++) {
      if (Date.now() - startedAt > budgetMs) break;

      const items = await fetchNewsPage(page, perPage);
      if (!items.length) break;

      for (const item of items) {
        if (Date.now() - startedAt > budgetMs) break;
        probed++;
        try {
          const result = await upsertNewsItem(item);
          if (result) {
            fetched++;
            extractions += result.extractions;
            agendaItems += result.agendaItems;
            sampleUrls.push(result.url);
            if (item.id > maxId) maxId = item.id;
          } else {
            failed++;
          }
        } catch {
          failed++;
        }
      }
    }

    if (autoPublish) {
      const pub = await publishPendingExtractions({ minConfidence });
      published = pub.published;
      publishedSlugs = pub.slugs;
    }

    const stats = {
      kind: "sync-noticias-api",
      source: API,
      probed,
      fetched,
      failed,
      extractions,
      published,
      agendaItems,
      maxId,
      publish: autoPublish ? "auto" : "manual",
      minConfidence,
    };

    await prisma.ingestRun.update({
      where: { id: run.id },
      data: {
        finishedAt: new Date(),
        ok: true,
        statsJson: JSON.stringify(stats),
      },
    });

    return {
      ok: true,
      probed,
      fetched,
      failed,
      extractions,
      published,
      agendaItems,
      maxId,
      sampleUrls: sampleUrls.slice(0, 8),
      publishedSlugs,
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await prisma.ingestRun.update({
      where: { id: run.id },
      data: {
        finishedAt: new Date(),
        ok: false,
        error: message,
        statsJson: JSON.stringify({
          probed,
          fetched,
          failed,
          extractions,
          published,
          agendaItems,
          maxId,
        }),
      },
    });
    return {
      ok: false,
      probed,
      fetched,
      failed,
      extractions,
      published,
      agendaItems,
      maxId,
      sampleUrls,
      publishedSlugs,
      error: message,
    };
  }
}

async function fetchNewsPage(page: number, perPage: number): Promise<ApiNewsItem[]> {
  const params = new URLSearchParams({
    locale: "pt",
    sort: "id",
    direction: "desc",
    page: String(page),
    per_page: String(perPage),
  });
  const res = await fetch(`${API}?${params}`, {
    headers: { Accept: "application/json", "user-agent": "VotoAO/1.0 (+https://www.votoao.com)" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`API noticias HTTP ${res.status}`);
  const json = (await res.json()) as { data?: ApiNewsItem[] };
  return Array.isArray(json.data) ? json.data : [];
}

async function upsertNewsItem(item: ApiNewsItem) {
  const url = `${PUBLIC_BASE}${item.id}`;
  const headline =
    cleanTitle(item.context) ||
    cleanTitle(item.destaque) ||
    `Notícia ${item.id}`;
  const html = item.p || "";
  const text = stripHtml(html).slice(0, 200_000);
  if (text.length < 80) return null;
  // Prefer short headline (context) over long lead paragraph (destaque).
  const title =
    headline.length <= 160
      ? headline
      : cleanTitle(item.context) || headline.slice(0, 160);

  const hash = createHash("sha256").update(html || text).digest("hex");
  const eventDate = item.dataEvento ? new Date(item.dataEvento) : null;

  const doc = await prisma.sourceDocument.upsert({
    where: { url },
    create: {
      url,
      title: title.slice(0, 240),
      kind: "noticia",
      publishedAt: eventDate && !Number.isNaN(eventDate.getTime()) ? eventDate : null,
      fetchedAt: new Date(),
      contentHash: hash,
      mimeType: "text/html",
      textExtract: text,
      status: "fetched",
    },
    update: {
      title: title.slice(0, 240),
      publishedAt: eventDate && !Number.isNaN(eventDate.getTime()) ? eventDate : undefined,
      fetchedAt: new Date(),
      contentHash: hash,
      mimeType: "text/html",
      textExtract: text,
      status: "fetched",
      parseError: null,
    },
  });

  const candidates = extractVotesFromText(text, { url, title });
  await prisma.voteExtraction.deleteMany({
    where: { documentId: doc.id, status: "needs_review", voteId: null },
  });

  const preferredDate =
    eventDate && !Number.isNaN(eventDate.getTime()) ? eventDate : null;

  let created = 0;
  for (const ex of candidates) {
    // Prefer API event date over regex dates (which confuse "entra em vigor em 2027").
    const date = preferredDate || (ex.date ? new Date(ex.date) : null);
    await prisma.voteExtraction.create({
      data: {
        documentId: doc.id,
        title: ex.title,
        plainTitle: ex.plainTitle,
        date,
        stage: ex.stage,
        votesFor: ex.votesFor,
        votesAgainst: ex.votesAgainst,
        abstentions: ex.abstentions,
        result: ex.result,
        confidence: ex.confidence,
        status: "needs_review",
        rawSnippet: ex.rawSnippet,
      },
    });
    created++;
  }

  // Agenda: replace items previously derived from this same notícia.
  const agenda = extractAgendaFromText(text, {
    url,
    title,
    eventDate: preferredDate,
  });
  if (agenda.length) {
    await prisma.agendaItem.deleteMany({ where: { sourceUrl: url } });
    await prisma.agendaItem.createMany({
      data: agenda.map((a) => ({
        date: new Date(a.date),
        title: a.title.slice(0, 200),
        description: a.description.slice(0, 500),
        sourceUrl: a.sourceUrl,
        sourceLabel: a.sourceLabel,
      })),
    });
  }

  await prisma.sourceDocument.update({
    where: { id: doc.id },
    data: { status: "parsed" },
  });

  return { url, extractions: created, agendaItems: agenda.length };
}

function cleanTitle(raw?: string | null) {
  if (!raw) return "";
  return stripHtml(raw).replace(/\s+/g, " ").trim();
}
