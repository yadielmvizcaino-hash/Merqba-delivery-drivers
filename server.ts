import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_APP_STATUSES = new Set([
  'pending',
  'accepted',
  'pending_pickup',
  'in_transit',
  'delivered',
  'cancelled',
]);

const APP_TO_WOO_STATUS: Record<string, { wooStatus: string; note: string }> = {
  pending: {
    wooStatus: 'processing',
    note: 'Pedido liberado por el repartidor en Merqba Delivery.',
  },
  accepted: {
    wooStatus: 'processing',
    note: 'Pedido aceptado por el repartidor en Merqba Delivery.',
  },
  pending_pickup: {
    wooStatus: 'pending-pickup',
    note: 'Pedido marcado como pendiente a recoger por el repartidor.',
  },
  in_transit: {
    wooStatus: 'processing',
    note: 'El repartidor inició el recorrido hacia el cliente.',
  },
  delivered: {
    wooStatus: 'delivered',
    note: 'Pedido entregado al cliente por el repartidor.',
  },
  cancelled: {
    wooStatus: 'cancelled',
    note: 'Pedido marcado como cancelado desde Merqba Delivery.',
  },
};

function sanitizeEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim().replace(/^["']|["']$/g, '');
  const eqMatch = val.match(/^[A-Z0-9_]+=(.+)$/i);
  if (eqMatch) {
    val = eqMatch[1].trim().replace(/^["']|["']$/g, '');
  }
  return val;
}

function isBlockedPrivateHost(hostname: string): boolean {
  const lower = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '::' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.startsWith('fe80:') ||
    lower.startsWith('fc') ||
    lower.startsWith('fd')
  ) {
    return true;
  }
  const ipv4Candidate = lower.startsWith('::ffff:') ? lower.slice(7) : lower;
  if (ipv4Candidate === '127.0.0.1' || ipv4Candidate === '0.0.0.0') return true;
  if (/^127\./.test(ipv4Candidate)) return true;
  if (/^10\./.test(ipv4Candidate)) return true;
  if (/^192\.168\./.test(ipv4Candidate)) return true;
  if (/^169\.254\./.test(ipv4Candidate)) return true;
  const match172 = ipv4Candidate.match(/^172\.(\d+)\./);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function parseSafeHttpUrl(rawUrl: string): string | null {
  try {
    const cleaned = rawUrl.trim().replace(/\/+$/, '');
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (isBlockedPrivateHost(parsed.hostname)) return null;
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function loadSupabasePublicConfig(): { url: string; key: string } | null {
  let fileConfig: { supabaseUrl?: string; publishableKey?: string } = {};
  try {
    const configPath = path.resolve(__dirname, 'supabase-applet-config.json');
    if (fs.existsSync(configPath)) {
      fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    }
  } catch {
    fileConfig = {};
  }

  const rawUrl = sanitizeEnvValue(process.env.VITE_SUPABASE_URL) || sanitizeEnvValue(fileConfig.supabaseUrl);
  const rawKey = sanitizeEnvValue(process.env.VITE_SUPABASE_ANON_KEY) || sanitizeEnvValue(fileConfig.publishableKey);

  const safeUrl = parseSafeHttpUrl(rawUrl.replace(/\/rest\/v1\/?$/i, ''));
  if (!safeUrl || !rawKey) return null;
  return { url: safeUrl, key: rawKey };
}

const COOKIE_APP_SESSION = 'merqba_session';
const COOKIE_ACCESS_TOKEN = 'merqba_at';
const COOKIE_REFRESH_TOKEN = 'merqba_rt';
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days
const SESSION_SECRET =
  sanitizeEnvValue(process.env.SESSION_SECRET) || crypto.randomBytes(32).toString('hex');

interface SupabaseUserPayload {
  id: string;
  email?: string;
  user_metadata?: {
    username?: string;
    full_name?: string;
    phone?: string;
    vehicle_type?: string;
    license_plate?: string;
    avatar_url?: string;
  };
}

interface SupabaseTokenPayload {
  access_token?: string;
  refresh_token?: string;
  user?: SupabaseUserPayload;
  error_description?: string;
  msg?: string;
  message?: string;
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const cookies: Record<string, string> = {};
  for (const part of header.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    try {
      cookies[key] = decodeURIComponent(rawValue);
    } catch {
      cookies[key] = rawValue;
    }
  }
  return cookies;
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return Boolean(req.secure || forwardedProto === 'https');
}

function serializeCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  isHttps: boolean
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function setSessionCookies(
  req: Request,
  res: Response,
  accessToken: string,
  refreshToken?: string
): void {
  const https = isHttpsRequest(req);
  const cookiesToSet = [
    serializeCookie(COOKIE_ACCESS_TOKEN, accessToken, COOKIE_MAX_AGE_SECONDS, https),
  ];
  if (refreshToken) {
    cookiesToSet.push(
      serializeCookie(COOKIE_REFRESH_TOKEN, refreshToken, COOKIE_MAX_AGE_SECONDS, https)
    );
  }
  res.setHeader('Set-Cookie', cookiesToSet);
}

interface AppSessionPayload {
  userId: string;
  username: string;
  authToken: string;
  exp: number;
}

function signAppSession(payload: Omit<AppSessionPayload, 'exp'>): string {
  const fullPayload: AppSessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + COOKIE_MAX_AGE_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyAppSession(token: string | undefined): AppSessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const dotIdx = token.indexOf('.');
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<AppSessionPayload>;
    if (
      !parsed.userId ||
      !parsed.username ||
      !parsed.authToken ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed as AppSessionPayload;
  } catch {
    return null;
  }
}

function setAppSessionCookie(
  req: Request,
  res: Response,
  payload: Omit<AppSessionPayload, 'exp'>
): void {
  const https = isHttpsRequest(req);
  const signed = signAppSession(payload);
  res.setHeader('Set-Cookie', [
    serializeCookie(COOKIE_APP_SESSION, signed, COOKIE_MAX_AGE_SECONDS, https),
    serializeCookie(COOKIE_ACCESS_TOKEN, '', 0, https),
    serializeCookie(COOKIE_REFRESH_TOKEN, '', 0, https),
  ]);
}

function clearSessionCookies(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  res.setHeader('Set-Cookie', [
    serializeCookie(COOKIE_APP_SESSION, '', 0, https),
    serializeCookie(COOKIE_ACCESS_TOKEN, '', 0, https),
    serializeCookie(COOKIE_REFRESH_TOKEN, '', 0, https),
  ]);
}

interface RpcDriverRow {
  id: string;
  username: string;
  full_name?: string | null;
  phone?: string | null;
  vehicle_type?: string | null;
  license_plate?: string | null;
  auth_token?: string | null;
  Asociado?: unknown;
  asociado?: unknown;
  affiliatedBusinesses?: unknown;
}

interface NormalizedAffiliatedBusiness {
  id: string;
  name: string;
  email?: string;
  status: 'active' | 'pending';
}

function extractBusinessNameFromObj(obj: Record<string, unknown>): string {
  const directKeys = [
    'name',
    'business_name',
    'store_name',
    'shop_name',
    'storeName',
    'nombre',
    'nombre_tienda',
    'nombre_negocio',
    'tienda',
    'negocio',
    'comercio',
    'store',
    'shop',
    'vendor',
    'vendor_name',
    'empresa',
    'razon_social',
    'title',
    'label',
    'value',
  ];

  for (const key of directKeys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const nested = extractBusinessNameFromObj(val as Record<string, unknown>);
      if (nested) return nested;
    }
  }
  return '';
}

function normalizeAffiliatedBusinesses(raw: unknown): NormalizedAffiliatedBusiness[] {
  let value = raw;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      value = JSON.parse(trimmed);
    } catch {
      value = trimmed
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    const wrapperList =
      obj.negocios ??
      obj.tiendas ??
      obj.asociados ??
      obj.Asociado ??
      obj.asociado ??
      obj.stores ??
      obj.businesses ??
      obj.affiliatedBusinesses ??
      obj.items ??
      obj.data;

    if (Array.isArray(wrapperList)) {
      value = wrapperList;
    } else if (extractBusinessNameFromObj(obj)) {
      value = [obj];
    } else {
      const entries = Object.entries(obj);
      const mapped: unknown[] = [];
      for (const [k, v] of entries) {
        if (typeof v === 'boolean') {
          if (v) mapped.push({ id: k, name: k, status: 'active' });
        } else if (typeof v === 'string') {
          mapped.push({ id: k, name: v, status: 'active' });
        } else if (v && typeof v === 'object' && !Array.isArray(v)) {
          mapped.push({ id: k, ...(v as Record<string, unknown>) });
        }
      }
      value = mapped;
    }
  }

  if (!Array.isArray(value)) return [];

  const result: NormalizedAffiliatedBusiness[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item === 'string' || typeof item === 'number') {
      const text = String(item).trim();
      if (!text) continue;
      const isNumericId = /^\d+$/.test(text);
      const dedupeKey = text.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      result.push({
        id: isNumericId ? text : `asoc-${i + 1}`,
        name: isNumericId ? `Comercio #${text}` : text,
        status: 'active',
      });
      continue;
    }

    if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const rawId = obj.id ?? obj.vendor_id ?? obj.dokan_vendor_id ?? obj.store_id ?? obj.shop_id;
      const id =
        rawId !== undefined && rawId !== null && String(rawId).trim() !== ''
          ? String(rawId).trim()
          : `asoc-${i + 1}`;

      const extractedName = extractBusinessNameFromObj(obj);
      const effectiveId =
        /^\d+$/.test(extractedName) && !/^\d+$/.test(id) ? extractedName : id;
      const name =
        extractedName && !/^\d+$/.test(extractedName)
          ? extractedName
          : /^\d+$/.test(effectiveId)
            ? `Comercio #${effectiveId}`
            : extractedName;
      if (!name) continue;

      const dedupeKey = `${name.toLowerCase()}::${effectiveId}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const rawEmail = obj.email ?? obj.business_email ?? obj.store_email ?? obj.correo;
      const email = typeof rawEmail === 'string' && rawEmail.trim() ? rawEmail.trim() : undefined;

      const rawStatus =
        typeof (obj.status ?? obj.estado) === 'string'
          ? String(obj.status ?? obj.estado).trim().toLowerCase()
          : '';
      const isInactive =
        rawStatus === 'pending' ||
        rawStatus === 'pendiente' ||
        rawStatus === 'inactive' ||
        rawStatus === 'inactivo' ||
        obj.activo === false ||
        obj.active === false;

      result.push({
        id: effectiveId,
        name,
        ...(email ? { email } : {}),
        status: isInactive ? 'pending' : 'active',
      });
    }
  }

  return result;
}

const dokanStoreCache = new Map<string, { name: string; expiresAt: number }>();
const DOKAN_CACHE_TTL_MS = 10 * 60 * 1000;

async function resolveDokanStoreName(wooBaseUrl: string, vendorId: string): Promise<string | null> {
  if (!/^\d+$/.test(vendorId)) return null;
  const cacheKey = `${wooBaseUrl}::${vendorId}`;
  const cached = dokanStoreCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.name;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${wooBaseUrl}/wp-json/dokan/v1/stores/${vendorId}`, {
      headers: {
        'User-Agent': 'MerqbaDelivery/1.0',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      store_name?: string;
      shop_name?: string;
      first_name?: string;
    };
    const storeName =
      (typeof data?.store_name === 'string' && data.store_name.trim()) ||
      (typeof data?.shop_name === 'string' && data.shop_name.trim()) ||
      (typeof data?.first_name === 'string' && data.first_name.trim()) ||
      '';
    if (!storeName) return null;
    dokanStoreCache.set(cacheKey, {
      name: storeName,
      expiresAt: Date.now() + DOKAN_CACHE_TTL_MS,
    });
    return storeName;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function enrichAffiliatedBusinessesWithDokan(
  businesses: NormalizedAffiliatedBusiness[],
  wooBaseUrl: string | null
): Promise<NormalizedAffiliatedBusiness[]> {
  if (businesses.length === 0) return businesses;
  const baseUrl = wooBaseUrl || 'https://merqba.com';
  return Promise.all(
    businesses.map(async (biz) => {
      const needsLookup =
        /^\d+$/.test(biz.id) &&
        (/^\d+$/.test(biz.name) || /^Comercio #\d+$/i.test(biz.name));
      if (!needsLookup) return biz;
      const storeName = await resolveDokanStoreName(baseUrl, biz.id);
      return storeName ? { ...biz, name: storeName } : biz;
    })
  );
}

interface RpcCallResult<T> {
  ok: boolean;
  data?: T;
  status?: number;
  missingRpc?: boolean;
  message?: string;
  code?: string;
}

async function callSupabaseRpc<T>(
  supabaseConfig: { url: string; key: string },
  fnName: string,
  params: Record<string, unknown>
): Promise<RpcCallResult<T>> {
  try {
    const res = await fetch(`${supabaseConfig.url}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: {
        apikey: supabaseConfig.key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });

    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    if (!res.ok) {
      const errObj =
        parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
      const code = typeof errObj.code === 'string' ? errObj.code : undefined;
      const message =
        typeof errObj.message === 'string'
          ? errObj.message
          : typeof errObj.hint === 'string'
            ? errObj.hint
            : 'No se pudo completar la operación en la base de datos.';
      const missingRpc =
        res.status === 404 ||
        code === 'PGRST202' ||
        message.toLowerCase().includes('could not find the function');

      return { ok: false, status: res.status, missingRpc, message, code };
    }

    return { ok: true, data: parsed as T };
  } catch {
    return {
      ok: false,
      status: 502,
      missingRpc: false,
      message: 'No se pudo conectar con la base de datos.',
    };
  }
}

async function buildProfilePatchFromRpcRow(
  row: RpcDriverRow,
  wooBaseUrl: string | null = null
): Promise<Record<string, unknown>> {
  const rawBusinesses = normalizeAffiliatedBusinesses(
    row.Asociado ?? row.asociado ?? row.affiliatedBusinesses
  );
  const affiliatedBusinesses = await enrichAffiliatedBusinessesWithDokan(
    rawBusinesses,
    wooBaseUrl
  );

  return {
    id: row.id,
    username: row.username,
    name: row.full_name || row.username || 'Repartidor',
    email: '',
    phone: row.phone || '',
    ...(row.vehicle_type ? { vehicleType: row.vehicle_type } : {}),
    ...(row.license_plate ? { licensePlate: row.license_plate } : {}),
    affiliatedBusinesses,
  };
}

function verifyCsrfProtection(req: Request): boolean {
  const originHeader = req.headers.origin;
  const candidateHosts = [
    ...String(req.headers['x-forwarded-host'] || '').split(','),
    ...String(req.headers.host || '').split(','),
  ]
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  if (originHeader) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      if (!candidateHosts.includes(originHost)) {
        return false;
      }
    } catch {
      return false;
    }
  }

  const customHeader = String(req.headers['x-requested-with'] || '').trim();
  return Boolean(originHeader || customHeader);
}

async function fetchSupabaseUser(
  supabaseConfig: { url: string; key: string },
  accessToken: string
): Promise<SupabaseUserPayload | null> {
  try {
    const res = await fetch(`${supabaseConfig.url}/auth/v1/user`, {
      headers: {
        apikey: supabaseConfig.key,
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as SupabaseUserPayload;
    return data?.id ? data : null;
  } catch {
    return null;
  }
}

async function refreshSupabaseSession(
  supabaseConfig: { url: string; key: string },
  refreshToken: string
): Promise<SupabaseTokenPayload | null> {
  try {
    const res = await fetch(`${supabaseConfig.url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: supabaseConfig.key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as SupabaseTokenPayload;
    return data?.access_token && data?.user?.id ? data : null;
  } catch {
    return null;
  }
}

async function resolveUsernameToEmail(
  supabaseConfig: { url: string; key: string },
  username: string
): Promise<string | null> {
  try {
    const res = await fetch(
      `${supabaseConfig.url}/rest/v1/Repartidores?username=ilike.${encodeURIComponent(username.trim())}&select=email&limit=1`,
      {
        headers: {
          apikey: supabaseConfig.key,
        },
      }
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ email?: string }>;
    return rows?.[0]?.email || null;
  } catch {
    return null;
  }
}

async function buildDriverProfilePatch(
  supabaseConfig: { url: string; key: string },
  user: SupabaseUserPayload,
  accessToken: string,
  fallbackUsername?: string,
  wooBaseUrl: string | null = null
): Promise<Record<string, unknown>> {
  const meta = user.user_metadata || {};
  let tableData: {
    username?: string;
    full_name?: string;
    phone?: string;
    vehicle_type?: string;
    license_plate?: string;
    Asociado?: unknown;
    asociado?: unknown;
  } = {};
  let affiliatedBusinesses: NormalizedAffiliatedBusiness[] = [];

  try {
    const repRes = await fetch(
      `${supabaseConfig.url}/rest/v1/Repartidores?id=eq.${encodeURIComponent(user.id)}&select=username,full_name,phone,vehicle_type,license_plate,%22Asociado%22&limit=1`,
      {
        headers: {
          apikey: supabaseConfig.key,
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );

    if (repRes.ok) {
      const repRows = (await repRes.json()) as Array<typeof tableData>;
      if (repRows?.[0]) {
        tableData = repRows[0];
        const normalized = normalizeAffiliatedBusinesses(
          tableData.Asociado ?? tableData.asociado
        );
        affiliatedBusinesses = await enrichAffiliatedBusinessesWithDokan(
          normalized,
          wooBaseUrl
        );
      }
    }
  } catch {
    // Non-blocking profile enrichment
  }

  const username =
    tableData.username ||
    meta.username ||
    fallbackUsername ||
    user.email?.split('@')[0] ||
    'repartidor';

  return {
    id: user.id,
    username,
    name: tableData.full_name || meta.full_name || username || 'Repartidor',
    email: user.email || '',
    phone: tableData.phone || meta.phone || '',
    vehicleType: tableData.vehicle_type || meta.vehicle_type,
    licensePlate: tableData.license_plate || meta.license_plate,
    ...(meta.avatar_url ? { avatar: meta.avatar_url } : {}),
    affiliatedBusinesses,
  };
}

interface AuthenticatedRequest extends Request {
  driverUser?: {
    id: string;
    email?: string;
    username?: string;
    authToken?: string;
    accessToken: string;
  };
}

async function requireAuthenticatedDriver(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const rawBearer = match?.[1]?.trim();
  const bearerToken = rawBearer && rawBearer !== 'cookie-session' ? rawBearer : undefined;
  const cookies = parseCookies(req);
  const appSession = verifyAppSession(cookies[COOKIE_APP_SESSION]);
  const cookieToken = cookies[COOKIE_ACCESS_TOKEN];
  const cookieRefresh = cookies[COOKIE_REFRESH_TOKEN];

  const isCookieAuth =
    !bearerToken && Boolean(appSession || cookieToken || cookieRefresh);
  if (isCookieAuth && !verifyCsrfProtection(req)) {
    res.status(403).json({ error: 'Solicitud rechazada por verificación de origen.' });
    return;
  }

  if (!bearerToken && appSession) {
    req.driverUser = {
      id: appSession.userId,
      username: appSession.username,
      authToken: appSession.authToken,
      accessToken: '',
    };
    next();
    return;
  }

  const supabaseConfig = loadSupabasePublicConfig();
  if (!supabaseConfig) {
    res.status(503).json({ error: 'Configuración de autenticación no disponible.' });
    return;
  }

  let activeToken = bearerToken || cookieToken || '';
  let userData = activeToken ? await fetchSupabaseUser(supabaseConfig, activeToken) : null;

  if (!userData && cookieRefresh) {
    const refreshed = await refreshSupabaseSession(supabaseConfig, cookieRefresh);
    if (refreshed?.access_token && refreshed.user) {
      activeToken = refreshed.access_token;
      userData = refreshed.user;
      setSessionCookies(req, res, refreshed.access_token, refreshed.refresh_token || cookieRefresh);
    }
  }

  if (!userData?.id || !activeToken) {
    res.status(401).json({ error: 'Sesión inválida o expirada. Inicia sesión nuevamente.' });
    return;
  }

  req.driverUser = {
    id: userData.id,
    email: userData.email,
    username: userData.user_metadata?.username,
    accessToken: activeToken,
  };
  next();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const port = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '100kb' }));

  function normalizeCandidateWooUrl(raw: string): string | null {
    if (!raw || /^c[ks]_/i.test(raw)) return null;
    const candidate = !/^https?:\/\//i.test(raw) && raw.includes('.') ? `https://${raw}` : raw;
    const parsed = parseSafeHttpUrl(candidate.replace(/\/wp-json.*$/i, ''));
    if (!parsed) return null;
    try {
      const host = new URL(parsed).hostname;
      if (!host.includes('.')) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function resolveWooCommerceConfig(): {
    wooBaseUrl: string | null;
    consumerKey: string;
    consumerSecret: string;
    issue: 'missing_all' | 'invalid_url' | 'missing_keys' | null;
  } {
    const rawUrl = sanitizeEnvValue(process.env.WOOCOMMERCE_URL);
    const rawKey = sanitizeEnvValue(process.env.WOOCOMMERCE_CONSUMER_KEY);
    const rawSecret = sanitizeEnvValue(process.env.WOOCOMMERCE_CONSUMER_SECRET);
    const allValues = [rawUrl, rawKey, rawSecret].filter(Boolean);

    if (allValues.length === 0) {
      return { wooBaseUrl: null, consumerKey: '', consumerSecret: '', issue: 'missing_all' };
    }

    const wooBaseUrl =
      normalizeCandidateWooUrl(rawUrl) ||
      normalizeCandidateWooUrl(rawKey) ||
      normalizeCandidateWooUrl(rawSecret) ||
      'https://merqba.com';

    const consumerKey =
      (rawKey && !normalizeCandidateWooUrl(rawKey) && /^ck_/i.test(rawKey) ? rawKey : '') ||
      allValues.find((v) => /^ck_/i.test(v)) ||
      (rawKey && !normalizeCandidateWooUrl(rawKey) ? rawKey : '');

    const consumerSecret =
      (rawSecret && !normalizeCandidateWooUrl(rawSecret) && /^cs_/i.test(rawSecret) ? rawSecret : '') ||
      allValues.find((v) => /^cs_/i.test(v)) ||
      (rawSecret && !normalizeCandidateWooUrl(rawSecret) ? rawSecret : '');

    if (!consumerKey || !consumerSecret) {
      return { wooBaseUrl, consumerKey, consumerSecret, issue: 'missing_keys' };
    }

    return { wooBaseUrl, consumerKey, consumerSecret, issue: null };
  }

  app.get('/api/health', (_req: Request, res: Response) => {
    const woo = resolveWooCommerceConfig();
    res.json({
      ok: true,
      wooConfigured: woo.issue === null,
      ...(woo.issue ? { wooIssue: woo.issue } : {}),
    });
  });

  app.get('/api/auth/session', async (req: Request, res: Response) => {
    const cookies = parseCookies(req);
    const appSession = verifyAppSession(cookies[COOKIE_APP_SESSION]);
    const supabaseConfig = loadSupabasePublicConfig();

    if (appSession) {
      if (supabaseConfig) {
        const rpc = await callSupabaseRpc<RpcDriverRow | null>(
          supabaseConfig,
          'get_repartidor_session_data',
          {
            p_repartidor_id: appSession.userId,
            p_auth_token: appSession.authToken,
          }
        );

        if (rpc.ok) {
          if (!rpc.data || !rpc.data.id) {
            clearSessionCookies(req, res);
            res.json({ authenticated: false });
            return;
          }

          const { wooBaseUrl } = resolveWooCommerceConfig();
          const profilePatch = await buildProfilePatchFromRpcRow(rpc.data, wooBaseUrl);
          res.json({
            authenticated: true,
            session: {
              accessToken: 'cookie-session',
              userId: rpc.data.id,
              username: rpc.data.username,
              email: '',
            },
            profilePatch,
          });
          return;
        }
      }

      res.json({
        authenticated: true,
        session: {
          accessToken: 'cookie-session',
          userId: appSession.userId,
          username: appSession.username,
          email: '',
        },
        profilePatch: {
          id: appSession.userId,
          username: appSession.username,
          name: appSession.username,
          email: '',
          phone: '',
          affiliatedBusinesses: [],
        },
      });
      return;
    }

    if (!supabaseConfig) {
      res.json({ authenticated: false });
      return;
    }

    let accessToken = cookies[COOKIE_ACCESS_TOKEN] || '';
    const refreshToken = cookies[COOKIE_REFRESH_TOKEN] || '';

    if (!accessToken && !refreshToken) {
      res.json({ authenticated: false });
      return;
    }

    let user = accessToken ? await fetchSupabaseUser(supabaseConfig, accessToken) : null;

    if (!user && refreshToken) {
      const refreshed = await refreshSupabaseSession(supabaseConfig, refreshToken);
      if (refreshed?.access_token && refreshed.user) {
        accessToken = refreshed.access_token;
        user = refreshed.user;
        setSessionCookies(req, res, refreshed.access_token, refreshed.refresh_token || refreshToken);
      }
    }

    if (!user || !accessToken) {
      clearSessionCookies(req, res);
      res.json({ authenticated: false });
      return;
    }

    const { wooBaseUrl } = resolveWooCommerceConfig();
    const profilePatch = await buildDriverProfilePatch(
      supabaseConfig,
      user,
      accessToken,
      undefined,
      wooBaseUrl
    );
    res.json({
      authenticated: true,
      session: {
        accessToken,
        userId: user.id,
        username: String(profilePatch.username || 'repartidor'),
        email: user.email || '',
      },
      profilePatch,
    });
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    if (!verifyCsrfProtection(req)) {
      res.status(403).json({ error: 'Solicitud rechazada por verificación de origen.' });
      return;
    }

    const supabaseConfig = loadSupabasePublicConfig();
    if (!supabaseConfig) {
      res.status(503).json({ error: 'La configuración de base de datos no está disponible.' });
      return;
    }

    const identifier = String(req.body?.identifier || '').trim();
    const password = String(req.body?.password || '');

    if (!identifier || !password) {
      res.status(400).json({ error: 'Ingresa tu nombre de usuario y contraseña.' });
      return;
    }

    const rpc = await callSupabaseRpc<RpcDriverRow | null>(supabaseConfig, 'login_repartidor', {
      p_username: identifier,
      p_password: password,
    });

    if (rpc.ok && rpc.data && rpc.data.id && rpc.data.auth_token) {
      setAppSessionCookie(req, res, {
        userId: rpc.data.id,
        username: rpc.data.username,
        authToken: rpc.data.auth_token,
      });
      const { wooBaseUrl } = resolveWooCommerceConfig();
      const profilePatch = await buildProfilePatchFromRpcRow(rpc.data, wooBaseUrl);
      res.json({
        session: {
          accessToken: 'cookie-session',
          userId: rpc.data.id,
          username: rpc.data.username,
          email: '',
        },
        profilePatch,
      });
      return;
    }

    if (!rpc.ok && rpc.message && rpc.message.toLowerCase().includes('desactivada')) {
      res.status(403).json({ error: rpc.message });
      return;
    }

    // Legacy fallback only if an account has an email or pre-migration Supabase Auth entry
    let emailToUse: string | null = identifier.includes('@')
      ? identifier
      : await resolveUsernameToEmail(supabaseConfig, identifier);

    if (!emailToUse) {
      if (!rpc.ok && rpc.missingRpc) {
        res.status(503).json({
          error:
            'Falta actualizar las funciones SQL en Supabase (ejecuta supabase-schema.sql en el SQL Editor).',
        });
        return;
      }
      res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
      return;
    }

    try {
      const authRes = await fetch(`${supabaseConfig.url}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: {
          apikey: supabaseConfig.key,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: emailToUse,
          password,
        }),
      });

      const data = (await authRes.json()) as SupabaseTokenPayload;

      if (!authRes.ok || !data.access_token || !data.user) {
        res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
        return;
      }

      setSessionCookies(req, res, data.access_token, data.refresh_token);
      const fallbackUsername = !identifier.includes('@') ? identifier : undefined;
      const { wooBaseUrl } = resolveWooCommerceConfig();
      const profilePatch = await buildDriverProfilePatch(
        supabaseConfig,
        data.user,
        data.access_token,
        fallbackUsername,
        wooBaseUrl
      );

      res.json({
        session: {
          accessToken: data.access_token,
          userId: data.user.id,
          username: String(profilePatch.username || fallbackUsername || 'repartidor'),
          email: data.user.email || emailToUse,
        },
        profilePatch,
      });
    } catch {
      res.status(502).json({ error: 'No se pudo conectar con el servidor de autenticación.' });
    }
  });

  app.post('/api/auth/register', async (req: Request, res: Response) => {
    if (!verifyCsrfProtection(req)) {
      res.status(403).json({ error: 'Solicitud rechazada por verificación de origen.' });
      return;
    }

    const supabaseConfig = loadSupabasePublicConfig();
    if (!supabaseConfig) {
      res.status(503).json({ error: 'La configuración de base de datos no está disponible.' });
      return;
    }

    const username = String(req.body?.username || '').trim();
    const phone = String(req.body?.phone || '').trim();
    const password = String(req.body?.password || '');

    if (!username || !phone || !password) {
      res.status(400).json({ error: 'Completa nombre de usuario, teléfono y contraseña.' });
      return;
    }

    if (username.includes('@')) {
      res.status(400).json({ error: 'Usa un nombre de usuario, no un correo electrónico.' });
      return;
    }

    if (/\s/.test(username)) {
      res.status(400).json({ error: 'El nombre de usuario no puede contener espacios.' });
      return;
    }

    const safeUserSlug = username.toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (safeUserSlug.length < 3) {
      res.status(400).json({
        error: 'El nombre de usuario debe tener al menos 3 letras o números válidos.',
      });
      return;
    }

    if (password.length < 6) {
      res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
      return;
    }

    const rpc = await callSupabaseRpc<RpcDriverRow>(supabaseConfig, 'register_repartidor', {
      p_username: username,
      p_phone: phone,
      p_password: password,
    });

    if (!rpc.ok) {
      if (rpc.missingRpc) {
        res.status(503).json({
          error:
            'Falta actualizar las funciones SQL en Supabase (ejecuta supabase-schema.sql en el SQL Editor).',
        });
        return;
      }

      const lowerMsg = (rpc.message || '').toLowerCase();
      if (lowerMsg.includes('ya está registrado') || rpc.code === '23505') {
        res.status(409).json({ error: 'Ese nombre de usuario ya está registrado.' });
        return;
      }

      res.status(400).json({ error: rpc.message || 'No se pudo completar el registro.' });
      return;
    }

    const row = rpc.data;
    if (!row?.id || !row?.auth_token) {
      res.status(502).json({ error: 'Respuesta inesperada al crear la cuenta.' });
      return;
    }

    setAppSessionCookie(req, res, {
      userId: row.id,
      username: row.username,
      authToken: row.auth_token,
    });

    const { wooBaseUrl } = resolveWooCommerceConfig();
    const profilePatch = await buildProfilePatchFromRpcRow(row, wooBaseUrl);
    res.json({
      session: {
        accessToken: 'cookie-session',
        userId: row.id,
        username: row.username,
        email: '',
      },
      requiresEmailConfirmation: false,
      profilePatch,
    });
  });

  app.put(
    '/api/auth/profile',
    requireAuthenticatedDriver,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyCsrfProtection(req)) {
        res.status(403).json({ error: 'Solicitud rechazada por verificación de origen.' });
        return;
      }

      const supabaseConfig = loadSupabasePublicConfig();
      const userId = req.driverUser?.id;
      const authToken = req.driverUser?.authToken;
      const accessToken = req.driverUser?.accessToken;

      if (!supabaseConfig || !userId || (!authToken && !accessToken)) {
        res.status(401).json({ error: 'Sesión requerida.' });
        return;
      }

      const fullName =
        typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : undefined;
      const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : undefined;

      try {
        if (authToken) {
          const rpc = await callSupabaseRpc<boolean>(
            supabaseConfig,
            'update_repartidor_profile',
            {
              p_repartidor_id: userId,
              p_auth_token: authToken,
              p_full_name: fullName ?? null,
              p_phone: phone ?? null,
            }
          );

          if (!rpc.ok || !rpc.data) {
            res.status(502).json({ error: 'No se pudo actualizar el perfil.' });
            return;
          }
          res.json({ ok: true });
          return;
        }

        await fetch(`${supabaseConfig.url}/auth/v1/user`, {
          method: 'PUT',
          headers: {
            apikey: supabaseConfig.key,
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            data: {
              ...(fullName !== undefined ? { full_name: fullName } : {}),
              ...(phone !== undefined ? { phone } : {}),
            },
          }),
        });

        await fetch(`${supabaseConfig.url}/rest/v1/Repartidores?id=eq.${encodeURIComponent(userId)}`, {
          method: 'PATCH',
          headers: {
            apikey: supabaseConfig.key,
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({
            ...(fullName !== undefined ? { full_name: fullName } : {}),
            ...(phone !== undefined ? { phone } : {}),
            updated_at: new Date().toISOString(),
          }),
        });

        res.json({ ok: true });
      } catch {
        res.status(502).json({ error: 'No se pudo actualizar el perfil.' });
      }
    }
  );

  const handleDeactivateAccount = async (req: AuthenticatedRequest, res: Response) => {
    if (!verifyCsrfProtection(req)) {
      res.status(403).json({ error: 'Solicitud rechazada por verificación de origen.' });
      return;
    }

    const supabaseConfig = loadSupabasePublicConfig();
    const userId = req.driverUser?.id;
    const authToken = req.driverUser?.authToken;
    const accessToken = req.driverUser?.accessToken;

    if (!supabaseConfig || !userId || (!authToken && !accessToken)) {
      res.status(401).json({ error: 'Sesión requerida.' });
      return;
    }

    try {
      if (authToken) {
        const rpc = await callSupabaseRpc<boolean>(
          supabaseConfig,
          'deactivate_repartidor_account',
          {
            p_repartidor_id: userId,
            p_auth_token: authToken,
          }
        );

        if (!rpc.ok) {
          if (rpc.missingRpc) {
            res.status(503).json({
              error:
                'Falta crear la función deactivate_repartidor_account en Supabase (ejecuta supabase-schema.sql en el SQL Editor).',
            });
            return;
          }
          res.status(502).json({ error: rpc.message || 'No se pudo desactivar la cuenta.' });
          return;
        }

        if (!rpc.data) {
          clearSessionCookies(req, res);
          res.status(404).json({ error: 'No se encontró la cuenta o ya estaba desactivada.' });
          return;
        }

        clearSessionCookies(req, res);
        res.json({ ok: true });
        return;
      }

      const patchRes = await fetch(
        `${supabaseConfig.url}/rest/v1/Repartidores?id=eq.${encodeURIComponent(userId)}`,
        {
          method: 'PATCH',
          headers: {
            apikey: supabaseConfig.key,
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({
            deleted_at: new Date().toISOString(),
            is_available: false,
            updated_at: new Date().toISOString(),
          }),
        }
      );

      if (!patchRes.ok) {
        res.status(502).json({ error: 'No se pudo desactivar el perfil del repartidor en Supabase.' });
        return;
      }

      clearSessionCookies(req, res);
      res.json({ ok: true });
    } catch {
      res.status(502).json({ error: 'No se pudo conectar con Supabase para desactivar la cuenta.' });
    }
  };

  app.post('/api/auth/account/deactivate', requireAuthenticatedDriver, handleDeactivateAccount);
  app.delete('/api/auth/account', requireAuthenticatedDriver, handleDeactivateAccount);

  app.post('/api/auth/logout', async (req: Request, res: Response) => {
    if (!verifyCsrfProtection(req)) {
      res.status(403).json({ error: 'Solicitud rechazada por verificación de origen.' });
      return;
    }

    const cookies = parseCookies(req);
    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const rawBearer = match?.[1]?.trim();
    const accessToken =
      (rawBearer && rawBearer !== 'cookie-session' ? rawBearer : undefined) ||
      cookies[COOKIE_ACCESS_TOKEN];
    const supabaseConfig = loadSupabasePublicConfig();

    if (supabaseConfig && accessToken && accessToken.split('.').length === 3) {
      await fetch(`${supabaseConfig.url}/auth/v1/logout`, {
        method: 'POST',
        headers: {
          apikey: supabaseConfig.key,
          Authorization: `Bearer ${accessToken}`,
        },
      }).catch(() => {});
    }

    clearSessionCookies(req, res);
    res.json({ ok: true });
  });

  app.post(
    '/api/woocommerce/orders/:orderId/status',
    requireAuthenticatedDriver,
    async (req: AuthenticatedRequest, res: Response) => {
      const orderId = String(req.params.orderId || '').trim();
      if (!/^\d+$/.test(orderId) || Number(orderId) <= 0) {
        res.status(400).json({ error: 'ID de pedido inválido.' });
        return;
      }

      const appStatus = String(req.body?.status || '').trim().toLowerCase();
      if (appStatus === 'completed') {
        res.status(403).json({
          configured: true,
          synced: false,
          error: 'El repartidor no puede completar el pedido; solo puede marcarlo como entregado.',
        });
        return;
      }
      if (!ALLOWED_APP_STATUSES.has(appStatus)) {
        res.status(400).json({ error: 'Estado de pedido no permitido.' });
        return;
      }

      const { wooBaseUrl, consumerKey, consumerSecret, issue } = resolveWooCommerceConfig();

      if (issue === 'missing_all' || issue === 'missing_keys') {
        res.status(503).json({
          configured: false,
          synced: false,
          error:
            'Faltan credenciales de WooCommerce en el servidor (WOOCOMMERCE_URL, WOOCOMMERCE_CONSUMER_KEY, WOOCOMMERCE_CONSUMER_SECRET).',
        });
        return;
      }

      if (!wooBaseUrl || issue === 'invalid_url') {
        res.status(400).json({
          configured: true,
          synced: false,
          error:
            'Falta la dirección web de tu tienda en WOOCOMMERCE_URL (ejemplo: https://merqba.com).',
        });
        return;
      }

      const mapping = APP_TO_WOO_STATUS[appStatus];
      const basicAuth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
      const driverName =
        req.driverUser?.username || req.driverUser?.email || req.driverUser?.id || '';
      const metaData = [
        { key: '_merqba_delivery_status', value: appStatus },
        { key: '_merqba_driver', value: driverName },
      ];
      const payloadBody = JSON.stringify({
        status: mapping.wooStatus,
        meta_data: metaData,
      });

      const sendWooOrderUpdate = async (
        method: 'PUT' | 'POST',
        useQueryAuth: boolean,
        body: string
      ) => {
        const endpoint = useQueryAuth
          ? `${wooBaseUrl}/wp-json/wc/v3/orders/${orderId}?consumer_key=${encodeURIComponent(consumerKey)}&consumer_secret=${encodeURIComponent(consumerSecret)}`
          : `${wooBaseUrl}/wp-json/wc/v3/orders/${orderId}`;
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'User-Agent': 'MerqbaDelivery/1.0',
          ...(useQueryAuth ? {} : { Authorization: `Basic ${basicAuth}` }),
        };
        return fetch(endpoint, { method, headers, body });
      };

      const addOrderNote = () =>
        fetch(
          `${wooBaseUrl}/wp-json/wc/v3/orders/${orderId}/notes?consumer_key=${encodeURIComponent(consumerKey)}&consumer_secret=${encodeURIComponent(consumerSecret)}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': 'MerqbaDelivery/1.0',
            },
            body: JSON.stringify({
              note: `${mapping.note}${req.driverUser?.username ? ` (Repartidor: ${req.driverUser.username})` : ''}`,
              customer_note: false,
            }),
          }
        ).catch(() => {});

      try {
        let wooResponse = await sendWooOrderUpdate('PUT', false, payloadBody);

        if (wooResponse.status === 401 || wooResponse.status === 403 || wooResponse.status === 405) {
          wooResponse = await sendWooOrderUpdate(
            'POST',
            wooResponse.status === 401 || wooResponse.status === 403,
            payloadBody
          );
        }

        if (!wooResponse.ok) {
          let detail = '';
          let errCode = '';
          try {
            const errJson = (await wooResponse.json()) as { code?: string; message?: string };
            if (errJson?.code) errCode = errJson.code;
            if (errJson?.message) detail = ` (${errJson.message})`;
          } catch {
            // ignore non-JSON body
          }

          // If 'delivered' custom status is not yet registered in WordPress/WooCommerce,
          // save delivery metadata and internal note without prematurely marking the order as completed.
          if (
            wooResponse.status === 400 &&
            mapping.wooStatus === 'delivered' &&
            (errCode === 'rest_invalid_param' || detail.toLowerCase().includes('status'))
          ) {
            await sendWooOrderUpdate(
              'POST',
              true,
              JSON.stringify({ meta_data: metaData })
            ).catch(() => {});
            addOrderNote();
            res.status(422).json({
              configured: true,
              synced: false,
              error:
                'WooCommerce aún no tiene creado el estado "delivered". Se guardó la nota de entrega sin marcarlo como completado.',
            });
            return;
          }

          res.status(502).json({
            configured: true,
            synced: false,
            error: `WooCommerce respondió con estado ${wooResponse.status}${detail}.`,
          });
          return;
        }

        // Best-effort internal order note for Dokan / WooCommerce store admin visibility
        addOrderNote();

        res.json({
          configured: true,
          synced: true,
          orderId: Number(orderId),
          wooStatus: mapping.wooStatus,
        });
      } catch {
        res.status(502).json({
          configured: true,
          synced: false,
          error: 'No se pudo conectar con el servidor de WooCommerce.',
        });
      }
    }
  );

  const distDir = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (process.env.npm_lifecycle_event !== 'dev' && fs.existsSync(distIndex));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(distIndex);
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Merqba Delivery server listening on port ${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
