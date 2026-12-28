export class ApiError extends Error {
  status: number;
  code?: string;
  isNetwork: boolean;
  data?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code?: string,
    isNetwork = false,
    data?: Record<string, unknown>
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.isNetwork = isNetwork;
    this.data = data;
  }
}

type AuthListener = (code: 'UNAUTHENTICATED' | 'UNAUTHORIZED_EMAIL') => void;
let authListener: AuthListener | null = null;
let connectionListener: ((offline: boolean) => void) | null = null;

export function setAuthListener(fn: AuthListener | null): void {
  authListener = fn;
}

export function setConnectionListener(fn: ((offline: boolean) => void) | null): void {
  connectionListener = fn;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const UPLOAD_TIMEOUT_MS = 45_000;
const DOWNLOAD_TIMEOUT_MS = 30_000;

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

export async function apiRequest<T>(
  url: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const {timeoutMs, signal: externalSignal, ...fetchOptions} = options;
  const headers = new Headers(fetchOptions.headers || {});
  headers.set('X-Requested-With', 'bodega-pwa');
  const isFormData = fetchOptions.body instanceof FormData;
  if (fetchOptions.body && !isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const effectiveTimeout = timeoutMs ?? (isFormData ? UPLOAD_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, effectiveTimeout);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, {once: true});
    }
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...fetchOptions,
      credentials: 'include',
      headers,
      signal: controller.signal,
    });
  } catch {
    connectionListener?.(true);
    if (timedOut) {
      throw new ApiError(
        'La solicitud tardó demasiado por conexión lenta o inestable. Intenta nuevamente.',
        0,
        'TIMEOUT',
        true
      );
    }
    if (externalSignal?.aborted) {
      throw new ApiError('Solicitud cancelada.', 0, 'ABORTED', true);
    }
    throw new ApiError(
      'Sin conexión con el servidor. Verifica tu red e intenta nuevamente.',
      0,
      'NETWORK',
      true
    );
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }

  connectionListener?.(false);

  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    const code = data?.code as string | undefined;
    const msg = (data?.error as string) || `Error del servidor (${res.status}).`;
    if (res.status === 401 && code === 'UNAUTHENTICATED') {
      authListener?.('UNAUTHENTICATED');
    } else if (res.status === 403 && code === 'UNAUTHORIZED_EMAIL') {
      authListener?.('UNAUTHORIZED_EMAIL');
    }
    throw new ApiError(
      msg,
      res.status,
      code,
      false,
      data && typeof data === 'object' ? (data as Record<string, unknown>) : undefined
    );
  }

  return data as T;
}

export async function apiRequestWithEtag<T>(
  url: string,
  options: {etag?: string | null; signal?: AbortSignal; timeoutMs?: number} = {}
): Promise<{notModified: true} | {notModified: false; data: T; etag: string | null}> {
  const {etag, signal: externalSignal, timeoutMs = DEFAULT_TIMEOUT_MS} = options;
  const headers = new Headers();
  headers.set('X-Requested-With', 'bodega-pwa');
  if (etag) {
    headers.set('If-None-Match', etag);
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, {once: true});
    }
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-cache',
      headers,
      signal: controller.signal,
    });
  } catch {
    connectionListener?.(true);
    if (timedOut) {
      throw new ApiError(
        'La solicitud tardó demasiado por conexión lenta o inestable. Intenta nuevamente.',
        0,
        'TIMEOUT',
        true
      );
    }
    if (externalSignal?.aborted) {
      throw new ApiError('Solicitud cancelada.', 0, 'ABORTED', true);
    }
    throw new ApiError(
      'Sin conexión con el servidor. Verifica tu red e intenta nuevamente.',
      0,
      'NETWORK',
      true
    );
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }

  connectionListener?.(false);

  if (res.status === 304) {
    return {notModified: true};
  }

  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    const code = data?.code as string | undefined;
    const msg = (data?.error as string) || `Error del servidor (${res.status}).`;
    if (res.status === 401 && code === 'UNAUTHENTICATED') {
      authListener?.('UNAUTHENTICATED');
    } else if (res.status === 403 && code === 'UNAUTHORIZED_EMAIL') {
      authListener?.('UNAUTHORIZED_EMAIL');
    }
    throw new ApiError(
      msg,
      res.status,
      code,
      false,
      data && typeof data === 'object' ? (data as Record<string, unknown>) : undefined
    );
  }

  return {
    notModified: false,
    data: data as T,
    etag: res.headers.get('ETag'),
  };
}

export async function downloadAuthenticatedFile(
  url: string,
  fallbackFilename: string,
  timeoutMs = DOWNLOAD_TIMEOUT_MS
): Promise<void> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: {'X-Requested-With': 'bodega-pwa'},
      signal: controller.signal,
    });
  } catch {
    connectionListener?.(true);
    if (timedOut) {
      throw new ApiError(
        'La descarga tardó demasiado por conexión lenta. Intenta nuevamente.',
        0,
        'TIMEOUT',
        true
      );
    }
    throw new ApiError('Sin conexión con el servidor.', 0, 'NETWORK', true);
  } finally {
    clearTimeout(timer);
  }
  connectionListener?.(false);
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    if (res.status === 401 && data?.code === 'UNAUTHENTICATED') {
      authListener?.('UNAUTHENTICATED');
    } else if (res.status === 403 && data?.code === 'UNAUTHORIZED_EMAIL') {
      authListener?.('UNAUTHORIZED_EMAIL');
    }
    throw new ApiError(data?.error || 'No se pudo descargar el archivo.', res.status, data?.code);
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  const cd = res.headers.get('content-disposition');
  const match = cd ? /filename="([^"]+)"/i.exec(cd) : null;
  a.download = match ? match[1] : fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
}
