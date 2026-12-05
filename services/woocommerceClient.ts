import { OrderStatus } from '../types';

export interface WooSyncResult {
  configured: boolean;
  synced: boolean;
  wooStatus?: string;
  error?: string;
}

export async function updateWooCommerceOrderStatus(
  orderId: string,
  status: OrderStatus,
  accessToken?: string
): Promise<WooSyncResult> {
  if (!accessToken) {
    return {
      configured: false,
      synced: false,
      error: 'Inicia sesión para sincronizar con WooCommerce.',
    };
  }

  try {
    const response = await fetch(
      `/api/woocommerce/orders/${encodeURIComponent(orderId)}/status`,
      {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ status }),
      }
    );

    const data = (await response.json()) as WooSyncResult;
    return {
      configured: data.configured !== undefined ? Boolean(data.configured) : response.status !== 503,
      synced: Boolean(data.synced && response.ok),
      wooStatus: data.wooStatus,
      error: data.error,
    };
  } catch {
    return {
      configured: false,
      synced: false,
      error: 'No se pudo contactar al servidor para actualizar WooCommerce.',
    };
  }
}
