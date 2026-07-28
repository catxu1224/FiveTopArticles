export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    status: "ok",
    service: "greenlens-recognition-api",
    mode: "mock",
    timestamp: new Date().toISOString(),
  });
}

