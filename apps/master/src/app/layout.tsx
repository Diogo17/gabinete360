import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";
import { MasterAdminProvider, type MasterShellStats } from "../lib/auth/context";
import { getMasterAdminSession } from "../lib/auth/actions";
import { createAdminClient } from "../lib/supabase/server";
import { cpQuery } from "../lib/supabase/control-plane";

const siteUrl = process.env.NEXT_PUBLIC_APP_URL || "https://gabinete360.com.br";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Gabinete 360° | Painel Master (Control Plane)",
    template: "%s | Painel Master 360°",
  },
  description: "Plataforma de Gestão Multi-Tenant e Control Plane por DM IA Studio",
  icons: {
    icon: "/master/icon.svg",
    shortcut: "/master/icon.svg",
    apple: "/master/icon.svg",
  },
  manifest: "/master/manifest.webmanifest",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let initialAdmin = null;
  let initialMfaVerified = false;
  let initialShellStats: MasterShellStats | null = null;

  try {
    const session = await getMasterAdminSession();
    initialAdmin = session.admin;
    initialMfaVerified = session.mfaVerified;

    if (session.admin && session.mfaVerified && process.env.SUPABASE_SERVICE_ROLE_KEY) {
      const adminClient = await createAdminClient();
      const [tenantsRes, orgsRes, adminsRes, jobsRes, incidentsRes, jitRes] = await Promise.all([
        cpQuery<any[]>(adminClient, "platform_tenants", (t) =>
          t.select("id", { count: "exact", head: true })
        ),
        adminClient.from("organizations").select("id", { count: "exact", head: true }),
        cpQuery<any[]>(adminClient, "platform_admins", (t) =>
          t.select("id", { count: "exact", head: true }).eq("status", "active")
        ),
        cpQuery<any[]>(adminClient, "tenant_provisioning_jobs", (t) =>
          t.select("id", { count: "exact", head: true }).in("status", ["queued", "running"])
        ),
        cpQuery<any[]>(adminClient, "platform_incidents", (t) =>
          t.select("id", { count: "exact", head: true }).in("status", ["open", "investigating", "mitigating"])
        ),
        cpQuery<any[]>(adminClient, "support_access_requests", (t) =>
          t.select("id", { count: "exact", head: true }).eq("status", "pending")
        ),
      ]);

      initialShellStats = {
        tenantsCount: tenantsRes.count ?? 0,
        orgsCount: orgsRes.count ?? 0,
        activeAdminsCount: adminsRes.count ?? 0,
        activeJobsCount: jobsRes.count ?? 0,
        openIncidentsCount: incidentsRes.count ?? 0,
        pendingJitCount: jitRes.count ?? 0,
      };
    }
  } catch {
    // Renderização segura em páginas públicas (/login, /mfa)
  }

  return (
    <html lang="pt-BR">
      <head>
        <meta name="theme-color" content="#0f172a" />
      </head>
      <body className="antialiased min-h-screen bg-paper text-ink font-body">
        <MasterAdminProvider
          initialAdmin={initialAdmin}
          initialMfaVerified={initialMfaVerified}
          initialShellStats={initialShellStats}
        >
          {children}
        </MasterAdminProvider>
        {process.env.VERCEL === "1" && <Analytics />}
      </body>
    </html>
  );
}
