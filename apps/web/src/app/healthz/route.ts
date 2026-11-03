// Liveness check for the Worker. No secrets, no database.
export function GET() {
  return Response.json({ ok: true, service: "raanny-web" });
}
