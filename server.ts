import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_APP_STATUSES = new Set([
  'pending',
  'accepted',
  'in_transit',
  'delivered',
  'completed',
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
  in_transit: {
    wooStatus: 'processing',
    note: 'El repartidor inició el recorrido hacia el cliente.',
  },
  delivered: {
    wooStatus: 'completed',
    note: 'Pedido entregado al cliente por el repartidor.',
  },
  completed: {
    wooStatus: 'completed',
    note: 'Entrega confirmada y completada en Merqba Delivery.',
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

const COOKIE_ACCESS_TOKEN = 'merqba_at';
const COOKIE_REFRESH_TOKEN = 'merqba_rt';
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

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

function clearSessionCookies(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  res.setHeader('Set-Cookie', [
    serializeCookie(COOKIE_ACCESS_TOKEN, '', 0, https),
    serializeCookie(COOKIE_REFRESH_TOKEN, '', 0, https),
  ]);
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
  fallbackUsername?: string
): Promise<Record<string, unknown>> {
  const meta = user.user_metadata || {};
  let tableData: {
    username?: string;
    full_name?: string;
    phone?: string;
    vehicle_type?: string;
    license_plate?: string;
  } = {};
  let affiliatedBusinesses: Array<{
    id: string;
    name: string;
    email?: string;
    status: 'active' | 'pending';
  }> = [];

  try {
    const [repRes, bizRes] = await Promise.all([
      fetch(
        `${supabaseConfig.url}/rest/v1/Repartidores?id=eq.${encodeURIComponent(user.id)}&select=username,full_name,phone,vehicle_type,license_plate&limit=1`,
        {
          headers: {
            apikey: supabaseConfig.key,
            Authorization: `Bearer ${accessToken}`,
          },
        }
      ),
      fetch(
        `${supabaseConfig.url}/rest/v1/NegociosAfiliados?repartidor_id=eq.${encodeURIComponent(user.id)}&select=id,business_name,business_email,status&order=created_at.desc`,
        {
          headers: {
            apikey: supabaseConfig.key,
            Authorization: `Bearer ${accessToken}`,
          },
        }
      ),
    ]);

    if (repRes.ok) {
      const repRows = (await repRes.json()) as Array<typeof tableData>;
      if (repRows?.[0]) tableData = repRows[0];
    }
    if (bizRes.ok) {
      const bizRows = (await bizRes.json()) as Array<{
        id: string;
        business_name: string;
        business_email?: string | null;
        status: string;
      }>;
      affiliatedBusinesses = bizRows.map((b) => ({
        id: b.id,
        name: b.business_name,
        email: b.business_email || undefined,
        status: b.status === 'pending' ? 'pending' : 'active',
      }));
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
  const bearerToken = match?.[1]?.trim();
  const cookies = parseCookies(req);
  const cookieToken = cookies[COOKIE_ACCESS_TOKEN];
  const cookieRefresh = cookies[COOKIE_REFRESH_TOKEN];

  const isCookieAuth = !bearerToken && Boolean(cookieToken || cookieRefresh);
  if (isCookieAuth && !verifyCsrfProtection(req)) {
    res.status(403).json({ error: 'Solicitud rechazada por verificación de origen.' });
    return;
  }

  const supabaseConfig = loadSupabasePublicConfig();
  if (!supabaseConfig) {
    res.status(503).json({ error: 'Configuración de autenticación Supabase no disponible.' });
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
  const port = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const wooConfigured = Boolean(
      sanitizeEnvValue(process.env.WOOCOMMERCE_URL) &&
        sanitizeEnvValue(process.env.WOOCOMMERCE_CONSUMER_KEY) &&
        sanitizeEnvValue(process.env.WOOCOMMERCE_CONSUMER_SECRET)
    );
    res.json({ ok: true, wooConfigured });
  });

  app.get('/api/auth/session', async (req: Request, res: Response) => {
    const supabaseConfig = loadSupabasePublicConfig();
    if (!supabaseConfig) {
      res.json({ authenticated: false });
      return;
    }

    const cookies = parseCookies(req);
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

    const profilePatch = await buildDriverProfilePatch(supabaseConfig, user, accessToken);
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
      res.status(503).json({ error: 'La configuración de Supabase no está disponible.' });
      return;
    }

    const identifier = String(req.body?.identifier || '').trim();
    const password = String(req.body?.password || '');

    if (!identifier || !password) {
      res.status(400).json({ error: 'Ingresa tu nombre de usuario (o correo) y contraseña.' });
      return;
    }

    let emailToUse = identifier;
    if (!identifier.includes('@')) {
      const resolvedEmail = await resolveUsernameToEmail(supabaseConfig, identifier);
      if (!resolvedEmail) {
        res.status(401).json({
          error:
            'No encontramos ese nombre de usuario en Supabase. Verifica tus datos o ingresa tu correo.',
        });
        return;
      }
      emailToUse = resolvedEmail;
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
        const rawMsg = (data.error_description || data.msg || data.message || '').toLowerCase();
        if (rawMsg.includes('email not confirmed')) {
          res.status(401).json({
            error:
              'Tu cuenta aún requiere confirmación de correo. Revisa tu bandeja de entrada antes de iniciar sesión.',
          });
          return;
        }
        res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
        return;
      }

      setSessionCookies(req, res, data.access_token, data.refresh_token);
      const fallbackUsername = !identifier.includes('@') ? identifier : undefined;
      const profilePatch = await buildDriverProfilePatch(
        supabaseConfig,
        data.user,
        data.access_token,
        fallbackUsername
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
      res.status(502).json({ error: 'No se pudo conectar con Supabase Auth.' });
    }
  });

  app.post('/api/auth/register', async (req: Request, res: Response) => {
    if (!verifyCsrfProtection(req)) {
      res.status(403).json({ error: 'Solicitud rechazada por verificación de origen.' });
      return;
    }

    const supabaseConfig = loadSupabasePublicConfig();
    if (!supabaseConfig) {
      res.status(503).json({ error: 'La configuración de Supabase no está disponible.' });
      return;
    }

    const username = String(req.body?.username || '').trim();
    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const password = String(req.body?.password || '');
    const vehicleType = String(req.body?.vehicleType || '').trim();
    const licensePlate = String(req.body?.licensePlate || '').trim();

    if (!username || !fullName || !email || !password) {
      res.status(400).json({ error: 'Completa todos los campos obligatorios del registro.' });
      return;
    }

    try {
      const signupRes = await fetch(`${supabaseConfig.url}/auth/v1/signup`, {
        method: 'POST',
        headers: {
          apikey: supabaseConfig.key,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email,
          password,
          data: {
            username,
            full_name: fullName,
            phone,
            vehicle_type: vehicleType,
            license_plate: licensePlate,
          },
        }),
      });

      const data = (await signupRes.json()) as SupabaseTokenPayload & { id?: string };

      if (!signupRes.ok) {
        const rawMsg = (data.error_description || data.msg || data.message || '').toLowerCase();
        if (rawMsg.includes('already registered') || rawMsg.includes('user already exists')) {
          res.status(409).json({ error: 'Ese correo electrónico ya está registrado en Supabase.' });
          return;
        }
        if (rawMsg.includes('password')) {
          res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
          return;
        }
        res
          .status(signupRes.status)
          .json({ error: data.msg || data.message || 'No se pudo completar el registro en Supabase.' });
        return;
      }

      const userId = data.user?.id || data.id || '';
      const accessToken = data.access_token || '';
      const refreshToken = data.refresh_token || '';

      if (userId && accessToken) {
        fetch(`${supabaseConfig.url}/rest/v1/Repartidores`, {
          method: 'POST',
          headers: {
            apikey: supabaseConfig.key,
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({
            id: userId,
            username,
            full_name: fullName,
            email,
            phone,
            vehicle_type: vehicleType || null,
            license_plate: licensePlate || null,
          }),
        }).catch(() => {});
      }

      const profilePatch = {
        id: userId || 'driver-registered',
        username,
        name: fullName,
        email,
        phone,
        vehicleType,
        licensePlate,
        affiliatedBusinesses: [],
      };

      if (accessToken && userId) {
        setSessionCookies(req, res, accessToken, refreshToken);
        res.json({
          session: {
            accessToken,
            userId,
            username,
            email,
          },
          requiresEmailConfirmation: false,
          profilePatch,
        });
        return;
      }

      res.json({
        session: null,
        requiresEmailConfirmation: true,
        profilePatch,
      });
    } catch {
      res.status(502).json({ error: 'No se pudo conectar con Supabase Auth.' });
    }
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
      const accessToken = req.driverUser?.accessToken;
      const userId = req.driverUser?.id;
      if (!supabaseConfig || !accessToken || !userId) {
        res.status(401).json({ error: 'Sesión requerida.' });
        return;
      }

      const fullName =
        typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : undefined;
      const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : undefined;

      try {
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
        res.status(502).json({ error: 'No se pudo actualizar el perfil en Supabase.' });
      }
    }
  );

  app.post('/api/auth/logout', async (req: Request, res: Response) => {
    if (!verifyCsrfProtection(req)) {
      res.status(403).json({ error: 'Solicitud rechazada por verificación de origen.' });
      return;
    }

    const cookies = parseCookies(req);
    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const accessToken = match?.[1]?.trim() || cookies[COOKIE_ACCESS_TOKEN];
    const supabaseConfig = loadSupabasePublicConfig();

    if (supabaseConfig && accessToken) {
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
      if (!ALLOWED_APP_STATUSES.has(appStatus)) {
        res.status(400).json({ error: 'Estado de pedido no permitido.' });
        return;
      }

      const rawWooUrl = sanitizeEnvValue(process.env.WOOCOMMERCE_URL);
      const consumerKey = sanitizeEnvValue(process.env.WOOCOMMERCE_CONSUMER_KEY);
      const consumerSecret = sanitizeEnvValue(process.env.WOOCOMMERCE_CONSUMER_SECRET);

      if (!rawWooUrl || !consumerKey || !consumerSecret) {
        res.status(503).json({
          configured: false,
          synced: false,
          error:
            'Faltan credenciales de WooCommerce en el servidor (WOOCOMMERCE_URL, WOOCOMMERCE_CONSUMER_KEY, WOOCOMMERCE_CONSUMER_SECRET).',
        });
        return;
      }

      const wooBaseUrl = parseSafeHttpUrl(rawWooUrl.replace(/\/wp-json.*$/i, ''));
      if (!wooBaseUrl) {
        res.status(400).json({ error: 'La URL configurada de WooCommerce no es válida.' });
        return;
      }

      const mapping = APP_TO_WOO_STATUS[appStatus];
      const basicAuth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');

      try {
        const wooResponse = await fetch(`${wooBaseUrl}/wp-json/wc/v3/orders/${orderId}`, {
          method: 'PUT',
          headers: {
            Authorization: `Basic ${basicAuth}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            status: mapping.wooStatus,
            meta_data: [
              { key: '_merqba_delivery_status', value: appStatus },
              {
                key: '_merqba_driver',
                value: req.driverUser?.username || req.driverUser?.email || req.driverUser?.id || '',
              },
            ],
          }),
        });

        if (!wooResponse.ok) {
          res.status(502).json({
            configured: true,
            synced: false,
            error: `WooCommerce respondió con estado ${wooResponse.status}.`,
          });
          return;
        }

        // Best-effort internal order note for Dokan / WooCommerce store admin visibility
        fetch(`${wooBaseUrl}/wp-json/wc/v3/orders/${orderId}/notes`, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basicAuth}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            note: `${mapping.note}${req.driverUser?.username ? ` (Repartidor: ${req.driverUser.username})` : ''}`,
            customer_note: false,
          }),
        }).catch(() => {});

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
    (process.env.npm_lifecycle_event === 'start' && fs.existsSync(distIndex));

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
