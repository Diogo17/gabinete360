import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      service: "gabinete360-client",
      domain: "gabinete360.br",
      timestamp: new Date().toISOString(),
    },
    { status: 200 }
  );
}
