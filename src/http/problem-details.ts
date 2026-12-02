export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  retryable: boolean;
  traceId?: string;
  error?: string;
}

export interface CreateProblemDetailsOptions {
  status: number;
  title: string;
  type?: string | undefined;
  detail?: string | undefined;
  instance?: string | undefined;
  retryable?: boolean | undefined;
  traceId?: string | undefined;
  error?: string | undefined;
}

export interface CreateProblemResponseOptions extends CreateProblemDetailsOptions {
  retryAfter?: string | number | undefined;
  headers?: ConstructorParameters<typeof Headers>[0] | undefined;
}

const RETRYABLE_STATUS_CODES = new Set([408, 429, 502, 503, 504]);

export function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUS_CODES.has(status);
}

export function createProblemDetails(
  options: CreateProblemDetailsOptions,
): ProblemDetails {
  const problem: ProblemDetails = {
    type: options.type ?? "about:blank",
    title: options.title,
    status: options.status,
    retryable: options.retryable ?? isRetryableStatus(options.status),
  };

  if (options.detail !== undefined) {
    problem.detail = options.detail;
  }
  if (options.instance !== undefined) {
    problem.instance = options.instance;
  }
  if (options.traceId !== undefined) {
    problem.traceId = options.traceId;
  }
  const errorAlias = options.error ?? options.detail ?? options.title;
  if (errorAlias !== undefined) {
    problem.error = errorAlias;
  }

  return problem;
}

export function createProblemResponse(options: CreateProblemResponseOptions): Response {
  const problem = createProblemDetails(options);
  const headers = new Headers(options.headers);
  headers.set("Content-Type", "application/problem+json");

  if (options.traceId !== undefined && options.traceId.length > 0) {
    headers.set("X-Trace-Id", options.traceId);
  }
  if (options.retryAfter !== undefined) {
    headers.set("Retry-After", String(options.retryAfter));
  }

  return new Response(JSON.stringify(problem), {
    status: problem.status,
    headers,
  });
}
