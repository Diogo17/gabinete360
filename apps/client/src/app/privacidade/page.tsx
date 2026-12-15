import Link from "next/link";
import { headers } from "next/headers";
import { getPublicPortalData } from "@/lib/portal/public-portal";

export const dynamic = "force-dynamic";

export default async function PrivacidadePage({
  searchParams,
}: {
  searchParams: Promise<{ org?: string; slug?: string }>;
}) {
  const params = await searchParams;
  const headerList = await headers();
  const tenantSlugHeader = headerList.get("x-tenant-slug");

  const portalData = await getPublicPortalData({
    organizationId: params.org || null,
    slug: params.slug || tenantSlugHeader || null,
    legislativeLimit: 0,
    agendaLimit: 0,
  });

  const profile = portalData.profile;
  const controllerName = profile?.cabinetName || "Gabinete Parlamentar Digital";
  const chamberLine = profile
    ? `${profile.chamberName}${profile.municipality ? ` · ${profile.municipality}${profile.state ? `/${profile.state}` : ""}` : ""}`
    : "Controlador Institucional Multi-Tenant";
  const backHref = profile?.portalSlug ? `/portal/${profile.portalSlug}` : "/portal";

  return (
    <main className="mx-auto max-w-3xl px-6 py-12 text-ink">
      <div className="mb-8 flex items-center justify-between border-b border-line pb-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">
            Governança e Transparência · {chamberLine}
          </p>
          <h1 className="mt-1 font-heading text-2xl font-bold text-ink">
            Política de Privacidade e Proteção de Dados (LGPD)
          </h1>
        </div>
        <Link
          href={backHref}
          className="rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink hover:bg-paper"
        >
          Voltar ao Portal
        </Link>
      </div>

      <div className="space-y-6 text-sm leading-relaxed text-ink/90">
        <section>
          <h2 className="font-heading text-base font-semibold text-ink">
            1. Controlador, Finalidade e Base Legal (Lei nº 13.709/2018)
          </h2>
          <p className="mt-2 text-muted">
            Os dados pessoais coletados pelo <strong>{controllerName}</strong> através do sistema Gabinete
            Digital 360° têm como finalidade exclusiva o atendimento ao cidadão, o registro e acompanhamento de
            demandas comunitárias, a participação popular e o exercício regular das atribuições parlamentares e
            de fiscalização, em conformidade com a Lei Geral de Proteção de Dados (LGPD) e o Marco Civil da
            Internet (Lei nº 12.965/2014).
          </p>
        </section>

        <section>
          <h2 className="font-heading text-base font-semibold text-ink">
            2. Dados Coletados e Minimização
          </h2>
          <p className="mt-2 text-muted">
            São solicitados apenas os dados estritamente necessários para identificação do atendimento e retorno
            ao cidadão (como nome, telefone de contato, bairro e descrição da solicitação). Denúncias anônimas
            não vinculam dados pessoais de identificação ao registro sigiloso.
          </p>
        </section>

        <section>
          <h2 className="font-heading text-base font-semibold text-ink">
            3. Segurança, Isolamento e Retenção
          </h2>
          <p className="mt-2 text-muted">
            As informações são armazenadas em ambiente com isolamento multi-tenant (Row Level Security), controle
            de acesso por perfil e trilha de auditoria. Os dados são mantidos pelo período necessário ao
            cumprimento da finalidade pública e obrigações legais de registro administrativo.
          </p>
        </section>

        <section>
          <h2 className="font-heading text-base font-semibold text-ink">
            4. Direitos do Titular (Art. 18 da LGPD) e Canal Oficial DPO
          </h2>
          <p className="mt-2 text-muted">
            O titular dos dados pode solicitar a confirmação da existência de tratamento, o acesso, a correção
            de dados incompletos ou desatualizados, bem como a anonimização ou eliminação quando aplicável,
            diretamente pelos canais oficiais de atendimento de <strong>{controllerName}</strong>:
          </p>
          <div className="mt-3 rounded-lg border border-line bg-paper p-3 text-xs space-y-1 text-ink">
            <div>
              <strong>Controlador:</strong> {controllerName} ({chamberLine})
            </div>
            {profile?.officialEmail && (
              <div>
                <strong>E-mail Institucional / DPO:</strong> {profile.officialEmail}
              </div>
            )}
            {profile?.officialPhone && (
              <div>
                <strong>Telefone Oficial:</strong> {profile.officialPhone}
              </div>
            )}
            {(profile?.officeAddress || profile?.chamberAddress) && (
              <div>
                <strong>Endereço de Atendimento:</strong>{" "}
                {[profile.officeAddress, profile.chamberAddress, profile.chamberCep ? `CEP ${profile.chamberCep}` : ""]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
