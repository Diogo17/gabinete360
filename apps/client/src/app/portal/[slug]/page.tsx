import type { Metadata } from "next";
import { getPublicPortalData } from "@/lib/portal/public-portal";
import { PublicPortalView } from "@/components/public-portal-view";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const data = await getPublicPortalData({ slug });
  const siteUrl = process.env.NEXT_PUBLIC_APP_URL || "https://gabinete360.com.br";
  const canonicalUrl = `${siteUrl}/portal/${slug}`;

  if (!data?.profile) {
    return {
      title: "Portal Parlamentar | Gabinete Digital 360°",
      description: "Portal de transparência parlamentar e atendimento ao cidadão.",
    };
  }

  const legislator = data.profile.legislatorName;
  const chamber = data.profile.chamberName;
  const city = data.profile.municipality || "Município";
  const state = data.profile.state || "";
  const location = state ? `${city} - ${state}` : city;
  const title = `${legislator} | Portal Oficial do Mandato · ${chamber}`;
  const description =
    data.profile.bioHeadline ||
    data.profile.biography?.slice(0, 160) ||
    `Portal de transparência, prestação de contas, proposições de lei e canal de atendimento direto com o gabinete de ${legislator} em ${location}.`;

  const avatarImage = data.profile.avatarUrl || `${siteUrl}/icon.svg`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName: `Gabinete Digital 360° · ${legislator}`,
      images: [
        {
          url: avatarImage,
          width: 800,
          height: 800,
          alt: `Foto oficial de ${legislator} - ${chamber}`,
        },
      ],
      type: "profile",
      locale: "pt_BR",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [avatarImage],
    },
  };
}

export default async function PortalPublicoSlugPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  const data = await getPublicPortalData({
    slug,
    legislativeLimit: 6,
    agendaLimit: 6,
  });

  return <PublicPortalView initialData={data} />;
}
