import { NextRequest, NextResponse } from "next/server";
import { syncRecentNoticias } from "@/lib/ingest/sync-noticias";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return false;
  const header = req.headers.get("authorization");
  return header === `Bearer ${cronSecret}`;
}

/**
 * Cron diário (e trigger manual com CRON_SECRET).
 * Descobre notícias recentes do Parlamento e cria extracções em revisão.
 * Não publica votações automaticamente.
 */
export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await syncRecentNoticias({
    pages: 5,
    perPage: 12,
    budgetMs: 45_000,
  });

  return NextResponse.json(
    {
      ...result,
      note:
        "Notícias sincronizadas; extracções com confiança >= 0.72 e gates de qualidade (totais, resultado, título) publicam automaticamente em /votacoes. Posições partido a partido ficam 'desconhecido' quando a fonte não as indica.",
    },
    { status: result.ok ? 200 : 500 },
  );
}

export async function POST(req: NextRequest) {
  return GET(req);
}
