import Link from "next/link";

export const metadata = { title: "Metodologia" };

export default function MetodologiaPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 py-10">
      <div>
        <h1 className="text-4xl font-semibold tracking-tight">Metodologia</h1>
        <p className="mt-3 text-lg text-muted">
          Como o VotoAO obtém, verifica e apresenta a composição e as votações da Assembleia
          Nacional — e o que ainda não consegue fazer.
        </p>
      </div>

      <section className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4">
        <h2 className="text-lg font-semibold text-amber-950">Estado honesto (v1)</h2>
        <ul className="list-disc space-y-2 pl-5 text-amber-950/90">
          <li>
            <strong>Composição dos 220 deputados:</strong> completa, a partir de listas oficiais.
          </li>
          <li>
            <strong>Votações:</strong> começam curadas e em expansão. Não cobrimos ainda «todas» as
            votações do plenário.
          </li>
          <li>
            <strong>Posição partido a partido:</strong> só quando a fonte oficial a indica; caso
            contrário fica «desconhecido» — não inventamos.
          </li>
          <li>
            <strong>Actualização:</strong> sync diário automático das notícias oficiais. Quando a
            extracção encontra totais de votação com confiança suficiente, a votação entra no site
            sozinha. Posições partido a partido só aparecem se a fonte as indicar.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-2xl font-semibold">De onde vêm os dados</h2>
        <ul className="list-disc space-y-2 pl-5 text-muted">
          <li>Listas nominais e composição: Assembleia Nacional (PDFs e páginas oficiais).</li>
          <li>Resultados eleitorais 2022: CNE.</li>
          <li>
            Votações: notícias do plenário e Diário da Assembleia Nacional (I/II Série). Em Angola
            ainda não há um ficheiro aberto equivalente ao da Assembleia da República portuguesa.
            Ver{" "}
            <Link href="/arquivo" className="text-accent hover:underline">
              arquivo oficial
            </Link>
            .
          </li>
          <li>Governo: páginas oficiais do Executivo, quando citáveis.</li>
          <li>
            Remunerações e regalias (página{" "}
            <Link href="/transparencia" className="text-accent hover:underline">
              Transparência
            </Link>
            ): Diário da República / resoluções da AN e outras fontes citáveis; lacunas oficiais
            ficam explícitas.
          </li>
          <li>
            OGE «na vida» e execução: fontes oficiais (SIGFE, INE, REOGE) com limites descritos em
            cada página e em{" "}
            <Link href="/lacunas" className="text-accent hover:underline">
              Lacunas
            </Link>
            .
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-2xl font-semibold">Como actualizamos</h2>
        <p className="leading-relaxed text-muted">
          Todos os dias o VotoAO lê a API pública de notícias da Assembleia Nacional, arquiva o
          texto e extrai totais de votação («X a favor / Y contra / Z abstenções»). Extracções com
          confiança ≥ 0,68 publicam-se automaticamente em{" "}
          <Link href="/votacoes" className="text-accent hover:underline">
            Votações
          </Link>
          . Extracções ambíguas ficam no{" "}
          <Link href="/arquivo" className="text-accent hover:underline">
            arquivo
          </Link>{" "}
          sem entrar no site. PDFs/Diários pesados usam também o pipeline{" "}
          <code className="text-black">pnpm ingest</code>.
        </p>
        <p className="leading-relaxed text-muted">
          Limite honesto: isto não é um feed perfeito. Erros de extracção podem acontecer; a fonte
          oficial fica sempre ligada em cada ficha.
        </p>
        <p className="leading-relaxed text-muted">
          Inspiração estrutural:{" "}
          <a
            href="https://votoavoto.pt"
            target="_blank"
            rel="noreferrer"
            className="text-accent hover:underline"
          >
            Voto a Voto
          </a>{" "}
          (Portugal). O crédito é deles; o VotoAO adapta a ideia ao contexto e às fontes angolanas.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-2xl font-semibold">Neutralidade</h2>
        <p className="leading-relaxed text-muted">
          Independente e apartidário. Cores e logótipos servem só para identificar partidos. Não faz
          recomendações de voto.
        </p>
      </section>

      <p className="text-sm text-muted">
        Ver também o{" "}
        <Link href="/glossario" className="text-accent hover:underline">
          glossário
        </Link>{" "}
        e o{" "}
        <Link href="/contacto" className="text-accent hover:underline">
          contacto
        </Link>
        .
      </p>
    </div>
  );
}
