/** Extrai blocos de votação a partir de texto livre (notícias / actas). */

export type VoteExtractionCandidate = {
  title: string;
  plainTitle: string;
  date: string | null;
  stage: string;
  votesFor: number;
  votesAgainst: number;
  abstentions: number;
  result: string | null;
  confidence: number;
  rawSnippet: string;
  sourceUrl: string;
};

export function extractVotesFromText(
  text: string,
  { url = "", title = "" }: { url?: string; title?: string } = {},
): VoteExtractionCandidate[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  const out: VoteExtractionCandidate[] = [];

  const voteRe =
    /(?:com\s+)?(\d{1,3})\s+votos?\s+a\s+favor\s*,?\s*(nenhum(?:\s+voto)?|\d{1,3})\s+contra(?:\s+e\s+((?:nenhuma|uma|um|dois|duas|três|tres|quatro|cinco|seis|sete|oito|nove|dez|\d+)\s+absten(?:ção|ções)))?/gi;

  let m: RegExpExecArray | null;
  while ((m = voteRe.exec(normalized))) {
    const start = Math.max(0, m.index - 280);
    const end = Math.min(normalized.length, m.index + m[0].length + 180);
    const snippet = normalized.slice(start, end);
    const votesFor = Number(m[1]);
    const votesAgainst = /nenhum/i.test(m[2]) ? 0 : Number(m[2]);
    const abstentions = m[3] ? parseCountWord(m[3]) : 0;

    const result = inferResult(snippet, votesFor, votesAgainst);
    const extractedTitle = inferTitle(snippet, title) || title || "Votação no Plenário";
    const date = inferDate(snippet) || inferDate(normalized);
    const stage = inferStage(snippet);

    let confidence = 0.55;
    if (votesFor + votesAgainst + abstentions > 0) confidence += 0.15;
    if (result) confidence += 0.1;
    if (date) confidence += 0.1;
    if (/proposta de lei|projecto de lei|código|orçamento|resolução|lei do|relatório/i.test(snippet)) {
      confidence += 0.1;
    }
    if (/levantem a mão|quem vota contra|requerimento sobre a alteração da ordem/i.test(snippet)) {
      confidence -= 0.35;
    }
    if (!/proposta|projecto|lei|código|orçamento|resolução|relatório|diploma/i.test(extractedTitle + snippet)) {
      confidence -= 0.2;
    }
    confidence = Math.max(0.05, Math.min(0.95, confidence));
    if (confidence < 0.45) continue;

    out.push({
      title: extractedTitle.slice(0, 240),
      plainTitle: simplifyTitle(extractedTitle).slice(0, 160),
      date: date ? date.toISOString() : null,
      stage,
      votesFor,
      votesAgainst,
      abstentions,
      result,
      confidence,
      rawSnippet: snippet.slice(0, 500),
      sourceUrl: url,
    });
  }

  if (out.length === 0) {
    const alt =
      /aprovad[ao]s?[^.?]{0,120}?(\d{1,3})\s+votos?\s+a\s+favor[^.]{0,80}?(\d{1,3})\s+contra/i.exec(
        normalized,
      );
    if (alt) {
      out.push({
        title: (title || "Votação no Plenário").slice(0, 240),
        plainTitle: simplifyTitle(title || "Votação no Plenário").slice(0, 160),
        date: inferDate(normalized)?.toISOString() ?? null,
        stage: inferStage(normalized),
        votesFor: Number(alt[1]),
        votesAgainst: Number(alt[2]),
        abstentions: 0,
        result: "aprovada",
        confidence: 0.6,
        rawSnippet: alt[0].slice(0, 500),
        sourceUrl: url,
      });
    }
  }

  return dedupeExtractions(out);
}

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractTitleFromHtml(html: string): string | null {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  if (og?.[1]) return og[1].trim();
  const title = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (title?.[1]) return title[1].replace(/\s*[|·].*$/, "").trim();
  const h1 = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
  return h1?.[1]?.trim() || null;
}

function parseCountWord(raw: string) {
  const s = String(raw).toLowerCase();
  if (/nenhum/.test(s)) return 0;
  if (/^uma\b|^um\b/.test(s)) return 1;
  if (/^dois\b|^duas\b/.test(s)) return 2;
  if (/^tr[eê]s\b/.test(s)) return 3;
  if (/^quatro\b/.test(s)) return 4;
  if (/^cinco\b/.test(s)) return 5;
  if (/^seis\b/.test(s)) return 6;
  if (/^sete\b/.test(s)) return 7;
  if (/^oito\b/.test(s)) return 8;
  if (/^nove\b/.test(s)) return 9;
  if (/^dez\b/.test(s)) return 10;
  const n = s.match(/(\d+)/);
  return n ? Number(n[1]) : 0;
}

function inferResult(snippet: string, votesFor: number, votesAgainst: number) {
  // Prefer language immediately around the totals, not distant clauses in the same paragraph.
  const local = snippet.slice(Math.max(0, snippet.length / 2 - 120), snippet.length / 2 + 120);
  if (/aprovad[ao]|aprovou|luz verde/i.test(local) && !/rejeitad[ao]/i.test(local)) return "aprovada";
  if (/rejeitad[ao]|rejeitou|chumb/i.test(local) && !/aprovad[ao]/i.test(local)) return "rejeitada";
  if (/aprovad[ao]|aprovou|luz verde/i.test(snippet) && votesFor >= votesAgainst) return "aprovada";
  if (/rejeitad[ao]|rejeitou|chumb/i.test(snippet) && votesAgainst >= votesFor) return "rejeitada";
  if (votesFor > votesAgainst) return "aprovada";
  if (votesAgainst > votesFor) return "rejeitada";
  return null;
}

function inferStage(snippet: string) {
  if (/votação final global|votacao final global/i.test(snippet)) return "Votação final global";
  if (/na especialidade/i.test(snippet)) return "Especialidade";
  if (/na generalidade/i.test(snippet)) return "Generalidade";
  if (/plenár/i.test(snippet)) return "Plenário";
  return "Plenário";
}

function inferTitle(snippet: string, fallback: string) {
  const patterns = [
    /Proposta de Lei[^.]{10,160}/i,
    /Projecto de Lei[^.]{10,160}/i,
    /Código do [^.]{5,120}/i,
    /Orçamento Geral do Estado[^.]{0,80}/i,
    /Relatório[^.]{10,140}/i,
    /Resolução[^.]{10,140}/i,
  ];
  for (const re of patterns) {
    const match = snippet.match(re);
    if (match) return match[0].replace(/\s+/g, " ").trim();
  }
  return fallback || null;
}

function simplifyTitle(title: string) {
  return title
    .replace(/^Proposta de Lei (do|da|de)\s+/i, "")
    .replace(/^Projecto de Lei (do|da|de)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function inferDate(text: string) {
  const months: Record<string, number> = {
    janeiro: 0,
    fevereiro: 1,
    marco: 2,
    março: 2,
    abril: 3,
    maio: 4,
    junho: 5,
    julho: 6,
    agosto: 7,
    setembro: 8,
    outubro: 9,
    novembro: 10,
    dezembro: 11,
  };
  const m = text.match(
    /(\d{1,2})\s+de\s+(janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s+de\s+(\d{4}))?/i,
  );
  if (!m) {
    const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
    if (iso) return new Date(`${iso[1]}-${iso[2]}-${iso[3]}T12:00:00Z`);
    return null;
  }
  const day = Number(m[1]);
  const month = months[m[2].toLowerCase()];
  const year = m[3] ? Number(m[3]) : guessYearNear(text);
  if (month == null || !year) return null;
  return new Date(Date.UTC(year, month, day, 12));
}

function guessYearNear(text: string) {
  const y = text.match(/\b(20\d{2})\b/);
  return y ? Number(y[1]) : new Date().getUTCFullYear();
}

function slugify(input: string) {
  return String(input)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

function dedupeExtractions(items: VoteExtractionCandidate[]) {
  const seen = new Set<string>();
  const out: VoteExtractionCandidate[] = [];
  for (const item of items) {
    const key = `${item.votesFor}|${item.votesAgainst}|${item.abstentions}|${slugify(item.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
