import React, { useState } from 'react';
import { Box, ChevronDown, ChevronUp, Phone, User, Clock, Scale, Truck, CreditCard, Package } from 'lucide-react';
import { Order, OrderStatus } from '../types';
import { ProductImageLightbox } from './ProductImageLightbox';

const ItemThumbnail: React.FC<{ src?: string; alt: string; onExpand?: () => void }> = ({
  src,
  alt,
  onExpand,
}) => {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className="w-8 h-8 rounded-lg bg-surfaceElevated border border-surfaceHighlight flex items-center justify-center shrink-0 text-textMuted">
        <Package size={14} />
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onExpand?.();
      }}
      title="Ampliar imagen del producto"
      aria-label={`Ampliar imagen de ${alt}`}
      className="rounded-lg overflow-hidden border border-surfaceHighlight hover:border-primary/70 hover:ring-2 hover:ring-primary/30 transition-all shrink-0 cursor-zoom-in focus:outline-none"
    >
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-9 h-9 object-cover block"
      />
    </button>
  );
};

interface OrderCardProps {
  order: Order;
  onAction: (orderId: string, action: 'accept' | 'update_status' | 'view_details') => void;
  actionLabel?: string;
  variant?: 'compact' | 'expanded';
  isDetailedView?: boolean;
}

export const OrderCard: React.FC<OrderCardProps> = ({
  order,
  onAction,
  actionLabel,
  isDetailedView = false,
}) => {
  const [expanded, setExpanded] = useState(isDetailedView);
  const [expandedImage, setExpandedImage] = useState<{ src: string; alt: string } | null>(null);

  const formatCurrency = (amount: number) => {
    const code = order.currency || 'USD';
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).format(amount);
    } catch {
      return `${code} ${amount.toFixed(2)}`;
    }
  };

  const formatTimeAgo = (dateStr: string) => {
    const date = new Date(dateStr);
    const now = new Date();
    const seconds = Math.floor((now.getTime() - date.getTime()) / 1000);

    if (seconds < 60) return 'hace momentos';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `hace ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `hace ${hours} h`;
    const days = Math.floor(hours / 24);
    return `hace ${days} d`;
  };

  const getStatusStyle = (status: OrderStatus) => {
    switch (status) {
      case OrderStatus.PENDING:
        return 'text-blue-400';
      case OrderStatus.ACCEPTED:
        return 'text-primary';
      case OrderStatus.IN_TRANSIT:
        return 'text-amber-400';
      case OrderStatus.DELIVERED:
        return 'text-emerald-400';
      case OrderStatus.COMPLETED:
        return 'text-success';
      case OrderStatus.CANCELLED:
        return 'text-red-400';
      default:
        return 'text-textMuted';
    }
  };

  const getStatusText = (status: OrderStatus) => {
    switch (status) {
      case OrderStatus.PENDING:
        return 'Disponible';
      case OrderStatus.ACCEPTED:
        return 'Aceptado';
      case OrderStatus.IN_TRANSIT:
        return 'En camino';
      case OrderStatus.DELIVERED:
        return 'Entregado · Pendiente pago';
      case OrderStatus.COMPLETED:
        return 'Completado';
      case OrderStatus.CANCELLED:
        return 'Cancelado';
    }
  };

  const itemCount = order.items.reduce((acc, item) => acc + item.quantity, 0);
  const isCancelled = order.status === OrderStatus.CANCELLED;
  const isExpress = !isCancelled && order.shipmentMethod === 'envío express';

  return (
    <article
      className={`min-w-0 w-full overflow-hidden rounded-2xl border p-4 sm:p-5 transition-colors duration-150 flex flex-col justify-between ${
        isCancelled
          ? 'bg-surface/70 border-red-500/35 opacity-90'
          : isExpress
            ? 'bg-gradient-to-br from-[#1C1405] via-[#110D04] to-[#0A0A0B] border-brandAmber/50 shadow-[0_0_24px_rgba(255,176,46,0.12)]'
            : 'bg-surface border-surfaceHighlight hover:border-primary/40'
      }`}
    >
      <div className="min-w-0">
        {/* Header: Earnings, Order Number & Status */}
        <div className="flex justify-between items-start gap-2.5 mb-5 min-w-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3
                className={`text-2xl font-bold font-mono tabular-nums ${
                  isCancelled ? 'text-red-400' : 'text-textMain'
                }`}
              >
                {formatCurrency(isCancelled ? 0 : order.earnings)}
              </h3>
              {isCancelled && (
                <span className="text-[11px] font-semibold text-red-300 bg-red-500/15 border border-red-500/30 px-2 py-0.5 rounded-md shrink-0">
                  Sin ganancia
                </span>
              )}
              {isExpress && (
                <span className="text-[11px] font-bold text-onPrimary bg-gradient-to-r from-primary to-brandAmber px-2 py-0.5 rounded-md uppercase tracking-wide shrink-0">
                  VIP
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-textMuted mt-1 min-w-0">
              <span className="font-mono shrink-0">{order.orderNumber}</span>
              {order.storeName && (
                <>
                  <span aria-hidden="true" className="shrink-0">·</span>
                  <span className="text-textMain/90 font-medium truncate min-w-0">{order.storeName}</span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={isDetailedView}
            onClick={() => !isDetailedView && setExpanded(!expanded)}
            className={`min-h-[38px] max-w-[52%] px-2.5 py-1.5 rounded-xl flex items-center gap-1.5 text-xs font-semibold transition-colors shrink-0 ${
              isExpress
                ? 'bg-black/35 hover:bg-black/50 border border-brandAmber/35'
                : 'bg-surfaceElevated hover:bg-surfaceHighlight border border-surfaceHighlight'
            } ${getStatusStyle(order.status)} ${isDetailedView ? 'cursor-default' : 'cursor-pointer'}`}
          >
            <span className="truncate">{getStatusText(order.status)}</span>
            {!isDetailedView && (
              <span className="shrink-0">
                {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </span>
            )}
          </button>
        </div>

        {/* Route Timeline */}
        <div className="space-y-4 mb-5">
          <div className="flex gap-3.5">
            <div className="flex flex-col items-center pt-1">
              <div className="w-2.5 h-2.5 rounded-full bg-blue-500 ring-4 ring-blue-500/15 shrink-0" />
              <div className={`w-px flex-1 my-1.5 border-l border-dashed ${isExpress ? 'border-yellow-500/40' : 'border-surfaceHighlight'}`} />
            </div>
            <div className="flex-1 min-w-0 pb-1">
              <p className="text-xs text-textMuted mb-0.5">Recoger en</p>
              <p className="text-sm text-textMain font-medium leading-snug break-words">{order.pickupAddress}</p>
              {expanded && order.pickupNotes && (
                <p className="mt-2 bg-black/20 text-blue-200 text-xs px-3 py-2 rounded-xl border border-blue-500/20 break-words">
                  <span className="font-semibold">Nota:</span> {order.pickupNotes}
                </p>
              )}
            </div>
          </div>

          <div className="flex gap-3.5">
            <div className="flex flex-col items-center pt-1">
              <div className="w-2.5 h-2.5 rounded-full bg-primary ring-4 ring-primary/15 shrink-0" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs text-textMuted mb-0.5">Entregar en</p>
              <p className="text-sm text-textMain font-medium leading-snug break-words">{order.deliveryAddress}</p>
              {expanded && order.deliveryNotes && (
                <p className="mt-2 bg-black/20 text-amber-200 text-xs px-3 py-2 rounded-xl border border-amber-500/20 break-words">
                  <span className="font-semibold">Nota de entrega:</span> {order.deliveryNotes}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="min-w-0">
        {/* Clean Unboxed Metadata Bar */}
        <div
          className={`flex items-center justify-between pt-3.5 border-t text-xs text-textMuted tabular-nums ${
            isExpress ? 'border-yellow-500/25 text-yellow-100/80' : 'border-surfaceHighlight'
          }`}
        >
          <div className="flex items-center gap-3 flex-wrap">
            <span className="inline-flex items-center gap-1.5">
              <Box size={13} />
              {itemCount} prod.
            </span>
            <span aria-hidden="true">·</span>
            {order.weight ? (
              <span className="inline-flex items-center gap-1.5">
                <Scale size={13} />
                <span className="text-textMain font-medium">{order.weight}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <Truck size={13} />
                <span className="text-textMain font-medium truncate max-w-[140px]">
                  {order.shippingMethodTitle || 'Envío estándar'}
                </span>
              </span>
            )}
          </div>
          <span className="inline-flex items-center gap-1 shrink-0 ml-2">
            <Clock size={13} />
            {formatTimeAgo(order.createdAt)}
          </span>
        </div>

        {/* Expanded Details */}
        {expanded && (
          <div
            className={`mt-4 pt-4 border-t space-y-4 ${
              isExpress ? 'border-yellow-500/25' : 'border-surfaceHighlight'
            }`}
          >
            {/* Customer Contact */}
            <div className="flex items-center justify-between py-1">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-surfaceElevated border border-surfaceHighlight flex items-center justify-center shrink-0">
                  <User size={16} className="text-textMuted" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-textMain truncate">{order.customer.name}</p>
                  <p className="text-xs text-textMuted truncate">{order.customer.email || 'Cliente'}</p>
                </div>
              </div>
              <a
                href={`tel:${order.customer.phone}`}
                aria-label={`Llamar a ${order.customer.name}`}
                className="w-10 h-10 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center text-primary hover:bg-primary hover:text-onPrimary transition-colors shrink-0"
              >
                <Phone size={16} />
              </a>
            </div>

            {/* Products List */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-textMuted">Productos del pedido</p>
              <div className="space-y-2">
                {order.items.map((item) => (
                  <div key={item.id} className="flex justify-between items-center text-sm gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {item.image && (
                        <ItemThumbnail
                          src={item.image}
                          alt={item.name}
                          onExpand={() => item.image && setExpandedImage({ src: item.image, alt: item.name })}
                        />
                      )}
                      <span className="text-textMain truncate">
                        {item.quantity}x {item.name}
                      </span>
                    </div>
                    <span className="text-textMuted font-mono tabular-nums shrink-0">
                      {formatCurrency(item.price)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Order Totals & Payment Summary */}
            <div
              className={`pt-3 border-t flex items-center justify-between text-xs gap-3 ${
                isExpress ? 'border-yellow-500/25' : 'border-surfaceHighlight/80'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 text-textMuted truncate">
                <CreditCard size={13} className="shrink-0" />
                <span className="truncate">{order.paymentMethod || 'Método no especificado'}</span>
              </span>
              <span className="text-textMain font-mono tabular-nums shrink-0">
                Total: <strong className="font-semibold">{formatCurrency(order.orderTotal)}</strong>
              </span>
            </div>

            {/* Action Buttons */}
            {actionLabel && (
              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAction(order.id, order.status === OrderStatus.PENDING ? 'accept' : 'update_status');
                  }}
                  className="flex-1 min-h-[44px] px-4 bg-gradient-to-r from-primary to-brandAmber hover:brightness-110 text-onPrimary font-semibold text-sm rounded-xl transition-all flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  {actionLabel}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      <ProductImageLightbox image={expandedImage} onClose={() => setExpandedImage(null)} />
    </article>
  );
};