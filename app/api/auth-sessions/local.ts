import { isLocalSameOrigin } from "@/lib/http-security";
import {
  cancelSupplierLogin,
  getSupplierLoginStates,
  startSupplierLogin,
  startSupplierSessionValidation,
} from "@/lib/suppliers/login-manager";
import type { SupplierId } from "@/lib/suppliers/types";
import { LOCAL_SUPPLIERS } from "@/lib/providers/capabilities";

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function DELETE(request: Request): Promise<Response> {
  if (!isLocalSameOrigin(request)) {
    return json({ error: "Gestione accessi disponibile soltanto in locale." }, 403);
  }
  const cancelled = await cancelSupplierLogin();
  if (!cancelled.cancelled) return json({ error: cancelled.message }, 409);
  return json({ suppliers: await getSupplierLoginStates() });
}

export async function GET(request: Request): Promise<Response> {
  if (!isLocalSameOrigin(request)) {
    return json({ error: "Gestione accessi disponibile soltanto in locale." }, 403);
  }
  return json({ suppliers: await getSupplierLoginStates() });
}

export async function POST(request: Request): Promise<Response> {
  if (!isLocalSameOrigin(request)) {
    return json({ error: "Gestione accessi disponibile soltanto in locale." }, 403);
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ error: "È richiesto un corpo JSON." }, 415);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "JSON non valido." }, 400);
  }
  const supplier = (body as { supplier?: unknown }).supplier;
  if (typeof supplier !== "string" || !LOCAL_SUPPLIERS.includes(supplier as SupplierId)) {
    return json({ error: "Fornitore non supportato." }, 400);
  }

  const started = startSupplierLogin(supplier as SupplierId);
  if (!started.started) return json({ error: started.message }, 409);
  return json({ suppliers: await getSupplierLoginStates() }, 202);
}

export async function PUT(request: Request): Promise<Response> {
  if (!isLocalSameOrigin(request)) {
    return json({ error: "Gestione accessi disponibile soltanto in locale." }, 403);
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ error: "È richiesto un corpo JSON." }, 415);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "JSON non valido." }, 400);
  }
  const supplier = (body as { supplier?: unknown }).supplier;
  if (typeof supplier !== "string" || !LOCAL_SUPPLIERS.includes(supplier as SupplierId)) {
    return json({ error: "Fornitore non supportato." }, 400);
  }
  const started = startSupplierSessionValidation(supplier as SupplierId);
  if (!started.started) return json({ error: started.message }, 409);
  return json({ suppliers: await getSupplierLoginStates() }, 202);
}
