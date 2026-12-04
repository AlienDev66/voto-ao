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

/** Assembleia Nacional: 220 deputados. Totais acima disto são erro de parse. */
const MAX_SEATS = 220;
/** Totais demasiado baixos no Plenário costumam ser comissões / ruído. */
const MIN_PLENARY_TOTAL = 40;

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

    if (!isPlausibleTally(votesFor, votesAgainst, abstentions)) continue;

    const result = inferResult(snippet, votesFor, votesAgainst);
    if (!result) continue;
    if (!resultMatchesTally(result, votesFor, votesAgainst)) continue;

    const extractedTitle =
      preferHeadlineTitle(title, snippet) ||
      inferTitle(snippet, title) ||
      title ||
      "Votação no Plenário";
    const date = inferDate(snippet) || inferDate(normalized);
    const stage = inferStage(snippet);

    let confidence = scoreCandidate({
      votesFor,
      votesAgainst,
      abstentions,
      result,
      date,
      snippet,
      title: extractedTitle,
      stage,
    });

    confidence = Math.max(0.05, Math.min(0.95, confidence));
    if (confidence < 0.5) continue;

    out.push({
      title: cleanProposalTitle(extractedTitle).slice(0, 240),
      plainTitle: simplifyTitle(extractedTitle).slice(0, 140),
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
      const votesFor = Number(alt[1]);
      const votesAgainst = Number(alt[2]);
      if (
        isPlausibleTally(votesFor, votesAgainst, 0) &&
        resultMatchesTally("aprovada", votesFor, votesAgainst)
      ) {
        const cleaned = cleanProposalTitle(title || "Votação no Plenário");
        out.push({
          title: cleaned.slice(0, 240),
          plainTitle: simplifyTitle(cleaned).slice(0, 140),
          date: inferDate(normalized)?.toISOString() ?? null,
          stage: inferStage(normalized),
          votesFor,
          votesAgainst,
          abstentions: 0,
          result: "aprovada",
          confidence: 0.58,
          rawSnippet: alt[0].slice(0, 500),
          sourceUrl: url,
        });
      }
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

/** Título curto e legível para a ficha pública. */
export function simplifyTitle(title: string) {
  return cleanProposalTitle(title)
    .replace(/^Proposta de Lei\s+(que aprova\s+)?/i, "")
    .replace(/^Projecto de Lei\s+(que aprova\s+)?/i, "")
    .replace(/^Lei\s+(que aprova\s+)?/i, "")
    .replace(/^que Aprova\s+/i, "")
    .replace(/^sobre (o|a)\s+/i, "")
    .replace(/^o\s+(?=[A-ZÁÉÍÓÚ])/u, "")
    .replace(/^a\s+(?=Assembleia)/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function cleanProposalTitle(title: string) {
  return String(title)
    .replace(/\s+/g, " ")
    .replace(/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9][A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9\s:/–-]{5,80}:\s*/u, "") // "OGE 2027: …"
    .replace(
      /^(?:A Assembleia Nacional|Em sessão plenária(?: realizada)?(?: nesta [^,]+)?|Os deputados|Nesta (?:segunda|terça|quarta|quinta|sexta)-feira)[\s\S]{0,120}?,\s*/i,
      "",
    )
    .replace(
      /^(?:a Assembleia Nacional\s+)?aprovou(?:,)?\s+(?:na (?:globalidade|generalidade|especialidade),\s*)?(?:a\s+)?/i,
      "",
    )
    .replace(
      /\s*,?\s*com\s+\d{1,3}\s+vot(?:os?)?(?:\s+a\s+favor)?\b[\s\S]*$/i,
      "",
    )
    .replace(/\s*\([^)]{0,40}\bOGE\b[^)]{0,40}\)\s*/gi, " ")
    .replace(/\s+que suscitou[\s\S]*$/i, "")
    .replace(/\s+aprovad[ao] na (generalidade|especialidade|globalidade)\b[\s\S]*$/i, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s,;:.–-]+|[\s,;:.–-]+$/g, "")
    .trim();
}

function parseCountWord(raw: string) {
  const s = String(raw).toLowerCase();
  if (/nenhum|nenhuma/.test(s)) return 0;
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

function isPlausibleTally(votesFor: number, votesAgainst: number, abstentions: number) {
  if (![votesFor, votesAgainst, abstentions].every((n) => Number.isFinite(n) && n >= 0)) {
    return false;
  }
  if (votesFor > MAX_SEATS || votesAgainst > MAX_SEATS || abstentions > MAX_SEATS) {
    return false;
  }
  const total = votesFor + votesAgainst + abstentions;
  if (total === 0 || total > MAX_SEATS) return false;
  return true;
}

function resultMatchesTally(result: string, votesFor: number, votesAgainst: number) {
  if (result === "aprovada") return votesFor >= votesAgainst;
  if (result === "rejeitada") return votesAgainst >= votesFor;
  return false;
}

function inferResult(snippet: string, votesFor: number, votesAgainst: number) {
  // Prefer language immediately around the totals, not distant clauses in the same paragraph.
  const local = snippet.slice(Math.max(0, snippet.length / 2 - 120), snippet.length / 2 + 120);
  if (/aprovad[ao]|aprovou|luz verde/i.test(local) && !/rejeitad[ao]/i.test(local)) {
    return "aprovada";
  }
  if (/rejeitad[ao]|rejeitou|chumb/i.test(local) && !/aprovad[ao]/i.test(local)) {
    return "rejeitada";
  }
  if (/aprovad[ao]|aprovou|luz verde/i.test(snippet) && votesFor >= votesAgainst) {
    return "aprovada";
  }
  if (/rejeitad[ao]|rejeitou|chumb/i.test(snippet) && votesAgainst >= votesFor) {
    return "rejeitada";
  }
  if (votesFor > votesAgainst) return "aprovada";
  if (votesAgainst > votesFor) return "rejeitada";
  return null;
}

function inferStage(snippet: string) {
  // Prefer the stage tied to the approval/rejection clause, not later "segue para especialidade".
  const voteClause =
    snippet.match(
      /(?:aprovad[ao]|aprovou|rejeitad[ao]|rejeitou)[\s\S]{0,160}?(votação final global|na especialidade|na generalidade)/i,
    ) ||
    snippet.match(/(votação final global|na especialidade|na generalidade)/i);
  const hit = voteClause?.[1] || voteClause?.[0] || "";
  if (/votação final global|votacao final global/i.test(hit || snippet)) {
    return "Votação final global";
  }
  if (/na generalidade/i.test(hit)) return "Generalidade";
  if (/na especialidade/i.test(hit)) return "Especialidade";
  if (/na generalidade/i.test(snippet) && !/segue agora para a discussão na especialidade/i.test(snippet)) {
    return "Generalidade";
  }
  if (/na especialidade/i.test(snippet) && !/na generalidade/i.test(snippet)) {
    return "Especialidade";
  }
  if (/na generalidade/i.test(snippet)) return "Generalidade";
  if (/plenár/i.test(snippet)) return "Plenário";
  return "Plenário";
}

function preferHeadlineTitle(fallback: string, snippet: string) {
  const fromSnippet = inferTitle(snippet, "");
  if (fromSnippet && fromSnippet.length >= 18) return fromSnippet;

  const cleaned = cleanProposalTitle(fallback || "");
  if (
    cleaned.length >= 18 &&
    cleaned.length <= 160 &&
    /proposta|projecto|lei|código|orçamento|resolução|relatório|regime|alteração/i.test(cleaned)
  ) {
    return cleaned;
  }
  return fallback || null;
}

function inferTitle(snippet: string, fallback: string) {
  const patterns = [
    /Proposta de Lei[^.]{10,160}/i,
    /Projecto de Lei[^.]{10,160}/i,
    /Código do [^.]{5,120}/i,
    /Orçamento Geral do Estado[^.]{0,100}/i,
    /Relatório[^.]{10,140}/i,
    /Resolução[^.]{10,140}/i,
    /Regime Jurídico[^.]{5,120}/i,
    /Alteração[^.]{10,140}/i,
  ];
  for (const re of patterns) {
    const match = snippet.match(re);
    if (match) return cleanProposalTitle(match[0]);
  }
  return fallback || null;
}

function scoreCandidate(input: {
  votesFor: number;
  votesAgainst: number;
  abstentions: number;
  result: string | null;
  date: Date | null;
  snippet: string;
  title: string;
  stage: string;
}) {
  const total = input.votesFor + input.votesAgainst + input.abstentions;
  let confidence = 0.55;

  if (total > 0) confidence += 0.12;
  if (input.result) confidence += 0.1;
  if (input.date) confidence += 0.08;
  if (/proposta de lei|projecto de lei|código|orçamento|resolução|lei do|relatório|regime jurídico/i.test(input.snippet)) {
    confidence += 0.12;
  }
  if (/proposta|projecto|lei|código|orçamento|resolução|relatório|diploma|regime/i.test(input.title)) {
    confidence += 0.05;
  }

  // Plenário normal: totais altos. Comissões (especialidade com ~30 votos) ficam mais baixas.
  if (total >= MIN_PLENARY_TOTAL) confidence += 0.08;
  if (total < 25 && !/especialidade|comissão/i.test(input.stage + input.snippet)) {
    confidence -= 0.25;
  }

  if (/levantem a mão|quem vota contra|requerimento sobre a alteração da ordem|ordem do dia/i.test(input.snippet)) {
    confidence -= 0.4;
  }
  if (!/proposta|projecto|lei|código|orçamento|resolução|relatório|diploma|regime|alteração/i.test(input.title + input.snippet)) {
    confidence -= 0.25;
  }
  // Títulos ainda cheios de ruído de notícia = menos confiança para auto-publicar.
  if (/com \d+ votos|esta (quinta|segunda|terça|quarta|sexta)-feira|em sessão plenária/i.test(input.title)) {
    confidence -= 0.15;
  }

  return confidence;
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
  // Prefer weekday+date patterns ("esta quinta-feira, 12 de Novembro") over bare OGE year mentions.
  const m = text.match(
    /(?:segunda|terça|quarta|quinta|sexta|sábado|domingo)(?:-feira)?,\s*(\d{1,2})\s+de\s+(janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s+de\s+(\d{4}))?/i,
  ) ||
    text.match(
      /(\d{1,2})\s+de\s+(janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s+de\s+(\d{4}))?/i,
    );
  if (!m) {
    const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
    if (iso) return new Date(`${iso[1]}-${iso[2]}-${iso[3]}T12:00:00Z`);
    return null;
  }
  const day = Number(m[1]);
  const month = months[m[2].toLowerCase()];
  const year = m[3] ? Number(m[3]) : guessEventYear(text, month, day);
  if (month == null || !year) return null;
  return new Date(Date.UTC(year, month, day, 12));
}

function guessEventYear(text: string, month: number, day: number) {
  // Ignore years that clearly label the budget/exercise ("OGE para 2027", "exercício … de 2027").
  const cleaned = text.replace(
    /(?:OGE|orçamento|exercício(?: económico)?|ano|para o(?: exercício)?)[^.]{0,40}\b(20\d{2})\b/gi,
    " ",
  );
  const y = cleaned.match(/\b(20\d{2})\b/);
  if (y) return Number(y[1]);
  const now = new Date();
  // If the calendar date is still ahead this year, keep current year; else previous when needed.
  const candidate = new Date(Date.UTC(now.getUTCFullYear(), month, day));
  if (candidate.getTime() - now.getTime() > 1000 * 60 * 60 * 24 * 40) {
    return now.getUTCFullYear() - 1;
  }
  return now.getUTCFullYear();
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
