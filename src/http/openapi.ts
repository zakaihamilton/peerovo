export interface OpenApiDocument {
  openapi: "3.1.0";
  info: { title: string; version: string; description: string };
  servers: Array<{ url: string; description: string }>;
  components: {
    securitySchemes: Record<string, Record<string, unknown>>;
    parameters: Record<string, Record<string, unknown>>;
    schemas: Record<string, Record<string, unknown>>;
  };
  paths: Record<string, Record<string, unknown>>;
}

const TRACE_ID_PARAM_REF = { $ref: "#/components/parameters/XTraceId" };
const IDEMPOTENCY_KEY_PARAM_REF = { $ref: "#/components/parameters/IdempotencyKey" };
const ERROR_RESPONSE = {
  description: "Error response",
  content: {
    "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
  },
};

export function buildOpenApiSpec(): OpenApiDocument {
  return {
    openapi: "3.1.0",
    info: {
      title: "Peerovo API",
      version: "0.1.0",
      description:
        "Shared WebRTC signaling, session-bound peer tickets, and TURN/ICE configuration API.",
    },
    servers: [{ url: "/", description: "Current Peerovo host" }],
    components: {
      securitySchemes: {
        ProjectApiKey: {
          type: "http",
          scheme: "bearer",
          description: "Project API key passed as Authorization: Bearer <key>.",
        },
        PeerToken: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description:
            "Session-bound peer token issued by POST /v1/projects/{projectId}/sessions/{sessionId}/peers.",
        },
      },
      parameters: {
        XTraceId: {
          name: "X-Trace-Id",
          in: "header",
          required: false,
          description: "Optional cross-block correlation trace identifier.",
          schema: { type: "string", maxLength: 128 },
        },
        IdempotencyKey: {
          name: "Idempotency-Key",
          in: "header",
          required: false,
          description:
            "Optional caller-supplied key to safely retry mutating requests without duplicating side effects.",
          schema: { type: "string", minLength: 1, maxLength: 255 },
        },
      },
      schemas: {
        ErrorResponse: {
          type: "object",
          required: ["type", "title", "status", "retryable"],
          properties: {
            type: {
              type: "string",
              description: "URI reference identifying the problem type (RFC 9457).",
            },
            title: {
              type: "string",
              description: "Short, human-readable summary of the problem type.",
            },
            status: { type: "integer", description: "HTTP status code." },
            detail: {
              type: "string",
              description: "Human-readable explanation specific to this occurrence.",
            },
            instance: {
              type: "string",
              description: "URI reference identifying the specific occurrence.",
            },
            retryable: {
              type: "boolean",
              description: "Whether the caller may safely retry the request.",
            },
            traceId: {
              type: "string",
              description: "Correlation trace ID (mirrors X-Trace-Id).",
            },
            error: {
              type: "string",
              description: "Legacy/compact error message alias.",
            },
          },
        },
        PeerTicketRequest: {
          type: "object",
          required: ["peerId"],
          properties: {
            peerId: { type: "string" },
            expiresInSeconds: { type: "integer", minimum: 1, maximum: 604800 },
          },
        },
        PeerTicketResponse: {
          type: "object",
          required: ["projectId", "sessionId", "peerId", "peerToken", "expiresAt"],
          properties: {
            projectId: { type: "string" },
            sessionId: { type: "string" },
            peerId: { type: "string" },
            peerToken: { type: "string" },
            expiresAt: { type: "integer" },
          },
        },
        GenericJsonObject: {
          type: "object",
          additionalProperties: true,
        },
      },
    },
    paths: {
      "/api/openapi.json": {
        get: {
          operationId: "getOpenApiSpec",
          summary: "Get OpenAPI 3.1 specification",
          tags: ["System"],
          parameters: [TRACE_ID_PARAM_REF],
          responses: {
            "200": {
              description: "OpenAPI 3.1 document",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/GenericJsonObject" },
                },
              },
            },
          },
        },
      },
      "/healthz": {
        get: {
          operationId: "getHealthz",
          summary: "Health probe",
          tags: ["System"],
          parameters: [TRACE_ID_PARAM_REF],
          responses: {
            "200": {
              description: "Healthy",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/GenericJsonObject" },
                },
              },
            },
          },
        },
      },
      "/readyz": {
        get: {
          operationId: "getReadyz",
          summary: "Readiness probe",
          tags: ["System"],
          parameters: [TRACE_ID_PARAM_REF],
          responses: {
            "200": {
              description: "Ready",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/GenericJsonObject" },
                },
              },
            },
          },
        },
      },
      "/v1/config": {
        get: {
          operationId: "getSignalingConfig",
          summary: "Get public PeerJS signaling configuration",
          tags: ["Signaling"],
          parameters: [TRACE_ID_PARAM_REF],
          responses: {
            "200": {
              description: "Signaling config",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/GenericJsonObject" },
                },
              },
            },
          },
        },
      },
      "/v1/projects/{projectId}/sessions/{sessionId}/peers": {
        post: {
          operationId: "issuePeerTicket",
          summary: "Issue a session-bound WebRTC peer token",
          tags: ["Peers"],
          security: [{ ProjectApiKey: [] }],
          parameters: [
            TRACE_ID_PARAM_REF,
            IDEMPOTENCY_KEY_PARAM_REF,
            {
              name: "projectId",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
            {
              name: "sessionId",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PeerTicketRequest" },
              },
            },
          },
          responses: {
            "201": {
              description: "Peer token issued",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/PeerTicketResponse" },
                },
              },
            },
            "400": ERROR_RESPONSE,
            "403": ERROR_RESPONSE,
            "429": ERROR_RESPONSE,
          },
        },
      },
      "/v1/projects/{projectId}/sessions/{sessionId}/peers/{peerId}/ice-config": {
        get: {
          operationId: "getPeerIceConfig",
          summary: "Fetch TURN/STUN ICE configuration for an authenticated peer",
          tags: ["Peers"],
          security: [{ PeerToken: [] }],
          parameters: [
            TRACE_ID_PARAM_REF,
            {
              name: "projectId",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
            {
              name: "sessionId",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
            { name: "peerId", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: {
            "200": {
              description: "ICE configuration",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/GenericJsonObject" },
                },
              },
            },
            "403": ERROR_RESPONSE,
            "429": ERROR_RESPONSE,
          },
        },
      },
    },
  };
}
