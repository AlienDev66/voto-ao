import { prisma } from "@/lib/prisma";

/** Início do dia UTC — agenda parlamentar publicada por data civil. */
export function startOfTodayUtc(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export async function listUpcomingAgenda(take?: number) {
  return prisma.agendaItem.findMany({
    where: { date: { gte: startOfTodayUtc() } },
    orderBy: { date: "asc" },
    ...(take ? { take } : {}),
  });
}
