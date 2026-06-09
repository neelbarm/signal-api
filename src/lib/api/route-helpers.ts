import {
  authenticateRequest,
  authErrorResponse,
  type AuthSuccess,
} from "./auth";

/**
 * Wrap a POST route handler with bearer-token auth + JSON body parsing.
 * The inner function receives the parsed body and the authenticated context.
 * Thrown errors become a 400 with the error message.
 */
export async function handlePost<T>(
  req: Request,
  fn: (body: Record<string, unknown>, auth: AuthSuccess) => Promise<T>,
): Promise<Response> {
  const auth = await authenticateRequest(req);
  if (!auth.ok) return authErrorResponse(auth);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const result = await fn(body, auth);
    return Response.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal error";
    // Validation errors thrown by handlers (e.g. "name is required") are the
    // caller's fault → 400. Everything else is logged and surfaced as 500.
    const isValidation = /required|invalid|must be/i.test(message);
    if (!isValidation) console.error("[api/v1] handler error:", err);
    return Response.json(
      { error: message },
      { status: isValidation ? 400 : 500 },
    );
  }
}

/** Wrap a GET route handler with bearer-token auth. */
export async function handleGet<T>(
  req: Request,
  fn: (auth: AuthSuccess) => Promise<T>,
): Promise<Response> {
  const auth = await authenticateRequest(req);
  if (!auth.ok) return authErrorResponse(auth);
  try {
    return Response.json(await fn(auth));
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal error";
    console.error("[api/v1] handler error:", err);
    return Response.json({ error: message }, { status: 500 });
  }
}
