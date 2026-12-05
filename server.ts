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

interface AuthenticatedRequest extends Request {
  driverUser?: {
    id: string;
    email?: string;
    username?: string;
  };
}

async function requireAuthenticatedDriver(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();

  if (!token) {
    res.status(401).json({ error: 'Sesión requerida para actualizar pedidos en WooCommerce.' });
    return;
  }

  const supabaseConfig = loadSupabasePublicConfig();
  if (!supabaseConfig) {
    res.status(503).json({ error: 'Configuración de autenticación Supabase no disponible.' });
    return;
  }

  try {
    const userResponse = await fetch(`${supabaseConfig.url}/auth/v1/user`, {
      headers: {
        apikey: supabaseConfig.key,
        Authorization: `Bearer ${token}`,
      },
    });

    if (!userResponse.ok) {
      res.status(401).json({ error: 'Sesión inválida o expirada. Inicia sesión nuevamente.' });
      return;
    }

    const userData = (await userResponse.json()) as {
      id?: string;
      email?: string;
      user_metadata?: { username?: string };
    };

    if (!userData?.id) {
      res.status(401).json({ error: 'No se pudo verificar la identidad del repartidor.' });
      return;
    }

    req.driverUser = {
      id: userData.id,
      email: userData.email,
      username: userData.user_metadata?.username,
    };
    next();
  } catch {
    res.status(502).json({ error: 'No se pudo validar la sesión con Supabase.' });
  }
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
