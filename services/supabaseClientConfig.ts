import supabaseAppletConfig from '../supabase-applet-config.json';

function sanitizeEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim().replace(/^["']|["']$/g, '');
  const eqMatch = val.match(/^[A-Z0-9_]+=(.+)$/i);
  if (eqMatch) {
    val = eqMatch[1].trim().replace(/^["']|["']$/g, '');
  }
  return val;
}

function getSupabaseRestBaseUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/\/rest\/v1\/?$/i, '')
    .replace(/\/+$/, '');
}

export function getSupabaseConfig(): { baseUrl: string; key: string } | null {
  const rawUrl =
    sanitizeEnvValue(import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
    sanitizeEnvValue(supabaseAppletConfig?.supabaseUrl);
  const rawKey =
    sanitizeEnvValue(import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
    sanitizeEnvValue(supabaseAppletConfig?.publishableKey);

  if (!rawUrl || !rawKey) return null;

  const baseUrl = getSupabaseRestBaseUrl(rawUrl);
  if (!/^https?:\/\//i.test(baseUrl)) return null;

  return { baseUrl, key: rawKey };
}

export function getSupabaseHeaders(
  supabaseKey: string,
  extraHeaders: Record<string, string> = {}
): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: supabaseKey,
    ...extraHeaders,
  };
  if (supabaseKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${supabaseKey}`;
  }
  return headers;
}
