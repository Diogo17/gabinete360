import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Gabinete Digital 360° | Mandato Parlamentar de Alta Performance",
    short_name: "Gabinete 360°",
    description: "SaaS de Gestão Integrada de Mandato Parlamentar, CRM do Cidadão, Despacho Legislativo e Transparência Pública.",
    start_url: "/",
    display: "standalone",
    background_color: "#0f1916",
    theme_color: "#176b52",
    orientation: "portrait-primary",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "maskable",
      },
    ],
  };
}
