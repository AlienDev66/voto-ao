/** Extrai próximas sessões / pontos de agenda a partir de notícias oficiais. */

export type AgendaCandidate = {
  date: string; // ISO
  title: string;
  description: string;
  sourceUrl: string;
  sourceLabel: string;
};

const MONTHS: Record<string, number> = {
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

const MONTH_RE =
  "janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro";

/**
 * Procura linguagem de convocatória futura (não resultados de votações já feitas).
 */
export function extractAgendaFromText(
  text: string,
  {
    url = "",
    title = "",
    eventDate = null,
  }: { url?: string; title?: string; eventDate?: Date | null } = {},
): AgendaCandidate[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length < 40) return [];

  const out: AgendaCandidate[] = [];
  const refYear = eventDate?.getUTCFullYear() ?? new Date().getUTCFullYear();
  const todayStart = startOfUtcDay(new Date());

  // "no próximo dia 15 de Dezembro, à votação final global da …"
  const nextDayRe = new RegExp(
    `(?:no\\s+próximo\\s+dia|no\\s+dia|para\\s+o\\s+dia)\\s+(\\d{1,2})\\s+de\\s+(${MONTH_RE})(?:\\s+de\\s+(\\d{4}))?[,:]?\\s*(?:à|a|para)?\\s*([^.]{15,220})`,
    "gi",
  );
  let m: RegExpExecArray | null;
  while ((m = nextDayRe.exec(normalized))) {
    const date = buildDate(Number(m[1]), m[2], m[3] ? Number(m[3]) : refYear);
    if (!date || date < todayStart) continue;
    const clause = m[4].trim();
    if (!looksLikeAgenda(clause) && !/reunião plenária|votação|ordem do dia/i.test(normalized.slice(m.index, m.index + 280))) {
      continue;
    }
    out.push({
      date: date.toISOString(),
      title: titleFromClause(clause, title),
      description: clause.slice(0, 320),
      sourceUrl: url,
      sourceLabel: "Assembleia Nacional — Notícia",
    });
  }

  // "Reunião Plenária agendada para essa data" / "primeira Reunião Plenária agendada para 15 de …"
  const scheduledRe = new RegExp(
    `(?:(\\d)(?:\\.?ª|\\.?º)?\\s+)?Reunião Plenária(?:\\s+\\w+){0,3}\\s+agendada para(?:\\s+essa data|\\s+(\\d{1,2})\\s+de\\s+(${MONTH_RE})(?:\\s+de\\s+(\\d{4}))?)?`,
    "gi",
  );
  while ((m = scheduledRe.exec(normalized))) {
    let date: Date | null = null;
    if (m[2] && m[3]) {
      date = buildDate(Number(m[2]), m[3], m[4] ? Number(m[4]) : refYear);
    } else {
      // "essa data" → last future date already found, or nearest previous date mention
      date =
        out.length > 0
          ? new Date(out[out.length - 1].date)
          : nearestDateBefore(normalized, m.index, refYear);
    }
    if (!date || date < todayStart) continue;
    const ordinal = m[1] ? `${m[1]}.ª ` : "";
    const window = normalized.slice(Math.max(0, m.index - 180), m.index + m[0].length + 40);
    const about =
      window.match(
        /(?:à|a)\s+(votação final global[^.]{10,160}|Proposta de Lei[^.]{10,160}|ordem do dia[^.]{10,120})/i,
      )?.[1] || title || "Reunião Plenária";
    out.push({
      date: date.toISOString(),
      title: cleanTitle(`${ordinal}Reunião Plenária — ${shorten(about, 90)}`),
      description: shorten(window.replace(/\s+/g, " ").trim(), 320),
      sourceUrl: url,
      sourceLabel: "Assembleia Nacional — Notícia",
    });
  }

  // "prevê ainda uma segunda Reunião Plenária, no mesmo dia, para …"
  const sameDayRe =
    /(?:segunda|2\.?ª)\s+Reunião Plenária,\s+no mesmo dia,\s+para\s+([^.]{20,240})/gi;
  while ((m = sameDayRe.exec(normalized))) {
    const date =
      out.length > 0
        ? new Date(out[0].date)
        : nearestDateBefore(normalized, m.index, refYear);
    if (!date || date < todayStart) continue;
    out.push({
      date: date.toISOString(),
      title: cleanTitle(`2.ª Reunião Plenária — ${shorten(m[1], 90)}`),
      description: m[1].trim().slice(0, 320),
      sourceUrl: url,
      sourceLabel: "Assembleia Nacional — Notícia",
    });
  }

  // "reserva ainda para 16 de Dezembro a cerimónia…"
  const reserveRe = new RegExp(
    `(?:reserva(?:\\s+ainda)?\\s+para|agendada?\\s+para|marcada?\\s+para)\\s+(\\d{1,2})\\s+de\\s+(${MONTH_RE})(?:\\s+de\\s+(\\d{4}))?\\s+(?:a|à|o|os)?\\s*([^.]{12,180})`,
    "gi",
  );
  while ((m = reserveRe.exec(normalized))) {
    const date = buildDate(Number(m[1]), m[2], m[3] ? Number(m[3]) : refYear);
    if (!date || date < todayStart) continue;
    const clause = m[4].trim();
    if (!looksLikeAgenda(clause) && !/cerimónia|reunião|votação|cumprimentos/i.test(clause)) {
      continue;
    }
    out.push({
      date: date.toISOString(),
      title: titleFromClause(clause, title),
      description: clause.slice(0, 320),
      sourceUrl: url,
      sourceLabel: "Assembleia Nacional — Notícia",
    });
  }

  return dedupeAgenda(out).filter((item) => new Date(item.date) >= todayStart);
}

function looksLikeAgenda(clause: string) {
  return /reunião|plenár|votação|ordem do dia|proposta|projecto|lei|orçamento|oge|cerimónia|posse|comiss/i.test(
    clause,
  );
}

function titleFromClause(clause: string, fallback: string) {
  let t = clause
    .replace(/^votação final global da\s+/i, "Votação final global — ")
    .replace(/^apreciar matérias relacionadas com\s+/i, "")
    .replace(/^cerimónia\b/i, "Cerimónia")
    .replace(/\s+/g, " ")
    .trim();
  t = cleanTitle(t);
  if (t.length < 12) t = cleanTitle(fallback) || "Sessão do Plenário";
  return shorten(t, 110);
}

function cleanTitle(title: string) {
  return String(title)
    .replace(/\s+/g, " ")
    .replace(/\binscrito como ponto único da ordem do dia\b[\s\S]*$/i, "")
    .replace(/,\s*$/g, "")
    .replace(/^[\s,;:.–-]+|[\s,;:.–-]+$/g, "")
    .trim();
}

function shorten(s: string, n: number) {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= n) return t;
  return t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…";
}

function buildDate(day: number, monthLabel: string, year: number) {
  const month = MONTHS[monthLabel.toLowerCase()];
  if (month == null || !day || !year) return null;
  return new Date(Date.UTC(year, month, day, 12));
}

function nearestDateBefore(text: string, index: number, refYear: number) {
  const window = text.slice(Math.max(0, index - 220), index);
  const re = new RegExp(`(\\d{1,2})\\s+de\\s+(${MONTH_RE})(?:\\s+de\\s+(\\d{4}))?`, "gi");
  let last: Date | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(window))) {
    last = buildDate(Number(m[1]), m[2], m[3] ? Number(m[3]) : refYear);
  }
  return last;
}

function startOfUtcDay(d: Date) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function topicKey(title: string) {
  const t = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (/2\.?\s*a|segunda/.test(t) && /reuniao plenaria/.test(t)) return "plenario-2";
  if (/votacao final|orcamento geral|oge/.test(t)) return "oge-final";
  if (/cerimonia|cumprimentos/.test(t)) return "cerimonia";
  if (/reuniao plenaria/.test(t)) return "plenario-1";
  return t.slice(0, 48);
}

function scoreAgenda(item: AgendaCandidate) {
  let s = 0;
  if (/^Votação final|^2\.ª|^Cerimónia|^1\.ª/i.test(item.title)) s += 3;
  if (/OGE|Orçamento/i.test(item.title)) s += 2;
  if (item.title.length < 100) s += 1;
  return s;
}

function dedupeAgenda(items: AgendaCandidate[]) {
  const byKey = new Map<string, AgendaCandidate>();
  for (const item of items) {
    const key = `${item.date.slice(0, 10)}|${topicKey(item.title)}`;
    const prev = byKey.get(key);
    if (!prev || scoreAgenda(item) > scoreAgenda(prev)) byKey.set(key, item);
  }
  return [...byKey.values()].sort((a, b) => {
    const byDate = a.date.localeCompare(b.date);
    if (byDate) return byDate;
    return scoreAgenda(b) - scoreAgenda(a);
  });
}
