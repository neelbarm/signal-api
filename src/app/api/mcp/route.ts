import { authenticateRequest } from "@/lib/api/auth";
import { MCP_TOOLS, MCP_TOOLS_BY_NAME } from "@/lib/api/mcp-tools";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Model Context Protocol server over the Streamable HTTP transport.
 *
 * A single endpoint that speaks JSON-RPC 2.0. Clients (Claude Desktop, Cursor,
 * custom agents) connect with:
 *
 *   url:     https://<host>/api/mcp
 *   header:  Authorization: Bearer <api_key>
 *
 * Implemented methods: initialize, notifications/initialized, ping, tools/list,
 * tools/call. Responses are returned as application/json (the transport also
 * permits SSE; plain JSON is the simplest interoperable form for a tools-only
 * server). The tools themselves are defined in src/lib/api/mcp-tools.ts and
 * share their implementation with the /api/v1 REST routes.
 */

const PROTOCOL_VERSION = "2025-06-18";
const SERVER_INFO = { name: "signal-mcp", version: "1.0.0" };

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

function result(id: JsonRpcRequest["id"], value: unknown) {
  return { jsonrpc: "2.0" as const, id, result: value };
}

function rpcError(
  id: JsonRpcRequest["id"],
  code: number,
  message: string,
  data?: unknown,
) {
  return { jsonrpc: "2.0" as const, id, error: { code, message, data } };
}

async function handleMessage(msg: JsonRpcRequest): Promise<unknown | null> {
  const { method, id, params } = msg;

  switch (method) {
    case "initialize":
      return result(id, {
        protocolVersion:
          (params?.protocolVersion as string) || PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
      });

    // Notifications carry no id and expect no response.
    case "notifications/initialized":
    case "notifications/cancelled":
      return null;

    case "ping":
      return result(id, {});

    case "tools/list":
      return result(id, {
        tools: MCP_TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      });

    case "tools/call": {
      const name = params?.name as string | undefined;
      const args = (params?.arguments as Record<string, unknown>) ?? {};
      const tool = name ? MCP_TOOLS_BY_NAME.get(name) : undefined;
      if (!tool) {
        return rpcError(id, -32602, `Unknown tool: ${name ?? "(none)"}`);
      }
      try {
        const output = await tool.handler(args);
        return result(id, {
          content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
          structuredContent: output,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Tool failed";
        // Tool-execution errors are reported inside the result with isError,
        // per MCP, so the model can see and react to them.
        return result(id, {
          content: [{ type: "text", text: `Error: ${message}` }],
          isError: true,
        });
      }
    }

    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

export async function POST(req: Request): Promise<Response> {
  const auth = await authenticateRequest(req);
  if (!auth.ok) {
    return Response.json(rpcError(null, -32001, auth.error), {
      status: auth.status,
      headers:
        auth.status === 401
          ? { "WWW-Authenticate": 'Bearer realm="signal-mcp"' }
          : undefined,
    });
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return Response.json(rpcError(null, -32700, "Parse error"), {
      status: 400,
    });
  }

  // JSON-RPC batch (array) or single message.
  if (Array.isArray(payload)) {
    const responses = (
      await Promise.all(payload.map((m) => handleMessage(m as JsonRpcRequest)))
    ).filter((r): r is object => r !== null);
    if (responses.length === 0) return new Response(null, { status: 202 });
    return Response.json(responses);
  }

  const response = await handleMessage(payload as JsonRpcRequest);
  if (response === null) return new Response(null, { status: 202 });
  return Response.json(response);
}

/** Some clients probe the endpoint with GET; advertise that POST is required. */
export function GET(): Response {
  return Response.json(
    {
      error:
        "This is an MCP Streamable HTTP endpoint. Send JSON-RPC 2.0 over POST with 'Authorization: Bearer <api_key>'.",
      serverInfo: SERVER_INFO,
    },
    { status: 405, headers: { Allow: "POST" } },
  );
}
