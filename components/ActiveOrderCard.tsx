import React, { useState } from 'react';
import { MessageSquare, Info, Check, Truck, User, Phone, Trash2, Package, CreditCard } from 'lucide-react';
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

interface ActiveOrderCardProps {
  order: Order;
  onAction: (orderId: string, action: 'next_status' | 'chat' | 'cancel') => void;
}

export const ActiveOrderCard: React.FC<ActiveOrderCardProps> = ({ order, onAction }) => {
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [expandedImage, setExpandedImage] = useState<{ src: string; alt: string } | null>(null);

  const formatCurrency = (amount: number) => {
    const code = order.currency || 'USD';
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).format(amount);
    } catch {
      return `${code} ${amount.toFixed(2)}`;
    }
  };

  const getStepStatus = (step: 'accepted' | 'pending_pickup' | 'in_transit' | 'delivered') => {
    const statusOrder = [
      OrderStatus.ACCEPTED,
      OrderStatus.PENDING_PICKUP,
      OrderStatus.IN_TRANSIT,
      OrderStatus.DELIVERED,
      OrderStatus.COMPLETED,
    ];
    const currentIdx = statusOrder.indexOf(order.status);

    let stepIdx = -1;
    if (step === 'accepted') stepIdx = 0;
    if (step === 'pending_pickup') stepIdx = 1;
    if (step === 'in_transit') stepIdx = 2;
    if (step === 'delivered') stepIdx = 3;

    if (currentIdx > stepIdx) return 'completed';
    if (currentIdx === stepIdx) return 'active';
    return 'pending';
  };

  const renderStep = (
    label: string,
    icon: React.ReactNode,
    step: 'accepted' | 'pending_pickup' | 'in_transit' | 'delivered'
  ) => {
    const status = getStepStatus(step);
    const isActive = status === 'active';
    const isCompleted = status === 'completed';

    return (
      <div className="flex flex-col items-center gap-2">
        <div
          className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors duration-150 ${
            isCompleted
              ? 'bg-success text-onPrimary'
              : isActive
              ? 'bg-primary text-onPrimary ring-4 ring-primary/20'
              : 'bg-surfaceElevated text-textMuted border border-surfaceHighlight'
          }`}
        >
          {isCompleted ? <Check size={18} strokeWidth={2.5} /> : icon}
        </div>
        <span
          className={`text-xs font-medium whitespace-nowrap ${
            isCompleted ? 'text-success' : isActive ? 'text-primary font-semibold' : 'text-textMuted'
          }`}
        >
          {label}
        </span>
      </div>
    );
  };

  const buildWhatsAppHref = () => {
    const phone = (order.customer.phone || '').replace(/\D/g, '');
    const itemsList = order.items
      .map((item) => `${item.quantity}x ${item.name}`)
      .join(', ');
    const paymentInfo = order.paymentMethod ? ` (${order.paymentMethod})` : '';
    const message = [
      `¡Hola ${order.customer.name}! Te contactamos por tu pedido *${order.orderNumber}* de *${order.storeName || 'Merqba'}* para confirmar los datos de entrega:`,
      '',
      `• Productos: ${itemsList || 'Pedido confirmado'}`,
      `• Dirección de entrega: ${order.deliveryAddress}`,
      `• Total: ${formatCurrency(order.orderTotal)}${paymentInfo}`,
      '',
      '¿Nos confirmas si la dirección es correcta y estás disponible para recibirlo?',
    ].join('\n');

    const encodedText = encodeURIComponent(message);
    return phone
      ? `https://wa.me/${phone}?text=${encodedText}`
      : `https://wa.me/?text=${encodedText}`;
  };

  const whatsappHref = buildWhatsAppHref();

  const isExpress = order.shipmentMethod === 'envío express';

  return (
    <article
      className={`min-w-0 w-full overflow-hidden rounded-2xl border p-5 sm:p-6 transition-colors duration-150 flex flex-col justify-between ${
        isExpress
          ? 'bg-gradient-to-br from-[#1C1405] via-[#110D04] to-[#0A0A0B] border-brandAmber/50 shadow-[0_0_24px_rgba(255,176,46,0.12)]'
          : 'bg-surface border-surfaceHighlight'
      }`}
    >
      <div className="min-w-0">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 pb-5 border-b border-surfaceHighlight/80 min-w-0">
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
                isExpress
                  ? 'bg-brandAmber/15 border-brandAmber/35 text-brandAmber'
                  : 'bg-surfaceElevated border-surfaceHighlight text-primary'
              }`}
            >
              <Package size={20} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-mono text-textMuted">{order.orderNumber}</span>
                {isExpress && (
                  <span className="text-[11px] font-bold text-onPrimary bg-gradient-to-r from-primary to-brandAmber px-2 py-0.5 rounded-md uppercase tracking-wide">
                    VIP
                  </span>
                )}
              </div>
              <h3 className="text-base font-bold text-textMain truncate mt-0.5">
                {order.storeName || 'Comercio Merqba'}
              </h3>
            </div>
          </div>

          <div className="text-right shrink-0">
            <p className="text-xs text-textMuted">Ganancia</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-success">
              {formatCurrency(order.earnings)}
            </p>
          </div>
        </div>

        {/* Cancel / Confirm Inline Bar */}
        <div className="flex items-center justify-between py-4 gap-3">
          <span className="text-xs text-textMuted font-medium truncate">
            {order.shippingMethodTitle || order.weight || 'Envío estándar'}
          </span>

          {!confirmingCancel ? (
            <button
              type="button"
              onClick={() => setConfirmingCancel(true)}
              className="min-h-[36px] px-2.5 py-1 rounded-lg flex items-center gap-1.5 text-red-400 hover:text-red-300 hover:bg-red-500/10 text-xs font-semibold transition-colors shrink-0"
            >
              <Trash2 size={14} />
              <span>Cancelar envío</span>
            </button>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-red-300">¿Liberar pedido?</span>
              <button
                type="button"
                onClick={() => onAction(order.id, 'cancel')}
                className="px-2.5 py-1 rounded-lg bg-red-500 hover:bg-red-600 text-white text-xs font-semibold transition-colors"
              >
                Sí, cancelar
              </button>
              <button
                type="button"
                onClick={() => setConfirmingCancel(false)}
                className="px-2.5 py-1 rounded-lg bg-surfaceElevated hover:bg-surfaceHighlight text-textMuted text-xs font-medium transition-colors"
              >
                No
              </button>
            </div>
          )}
        </div>

        {/* Stepper */}
        <div className="flex justify-between items-center relative my-4 px-2">
          <div className="absolute top-5 left-10 right-10 h-[2px] bg-surfaceHighlight z-0">
            <div
              className="h-full bg-primary transition-all duration-300"
              style={{
                width:
                  order.status === OrderStatus.ACCEPTED
                    ? '0%'
                    : order.status === OrderStatus.PENDING_PICKUP
                    ? '33%'
                    : order.status === OrderStatus.IN_TRANSIT
                    ? '66%'
                    : '100%',
              }}
            />
          </div>

          <div className="relative z-10 flex justify-between w-full">
            {renderStep('Aceptado', <Check size={18} />, 'accepted')}
            {renderStep('A recoger', <Package size={18} />, 'pending_pickup')}
            {renderStep('En camino', <Truck size={18} />, 'in_transit')}
            {renderStep('Entregado', <Check size={18} />, 'delivered')}
          </div>
        </div>

        {/* Route Info */}
        <div className="space-y-4 my-6">
          <div className="flex gap-3.5">
            <div className="flex flex-col items-center pt-1">
              <div className="w-2.5 h-2.5 rounded-full bg-blue-500 ring-4 ring-blue-500/15 shrink-0" />
              <div className="w-px flex-1 my-1.5 border-l border-dashed border-surfaceHighlight" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs text-textMuted mb-0.5">Recoger en</p>
              <p className="text-sm text-textMain font-medium leading-snug break-words">{order.pickupAddress}</p>
            </div>
          </div>

          <div className="flex gap-3.5">
            <div className="flex flex-col items-center pt-1">
              <div className="w-2.5 h-2.5 rounded-full bg-primary ring-4 ring-primary/15 shrink-0" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-textMuted mb-0.5">Entregar en</p>
              <p className="text-sm text-textMain font-medium leading-snug break-words">{order.deliveryAddress}</p>
              {order.deliveryNotes && (
                <p className="mt-2 bg-black/20 text-amber-200 text-xs px-3 py-2 rounded-xl border border-amber-500/20 break-words">
                  <span className="font-semibold">Nota de entrega:</span> {order.deliveryNotes}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Customer Info */}
        <div className="flex items-center justify-between py-3.5 border-t border-surfaceHighlight/80">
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

        {/* Products & Summary */}
        <div className="py-3.5 border-t border-surfaceHighlight/80 space-y-2.5">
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

          <div className="pt-2.5 border-t border-surfaceHighlight/60 flex items-center justify-between text-xs gap-3">
            <span className="inline-flex items-center gap-1.5 text-textMuted truncate">
              <CreditCard size={13} className="shrink-0" />
              <span className="truncate">{order.paymentMethod || 'Método no especificado'}</span>
            </span>
            <span className="text-textMain font-mono tabular-nums shrink-0">
              Total: <strong className="font-semibold">{formatCurrency(order.orderTotal)}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Info & Actions */}
      <div className="pt-4 border-t border-surfaceHighlight/80 space-y-3">
        <div className="bg-surfaceElevated/70 border border-surfaceHighlight rounded-xl px-3.5 py-2.5 flex items-start gap-2.5">
          <Info size={16} className="text-blue-400 shrink-0 mt-0.5" />
          <p className="text-xs text-textMuted leading-relaxed">
            El saldo se acreditará automáticamente cuando el cliente confirme la entrega.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onAction(order.id, 'next_status')}
          className="w-full min-h-[46px] bg-gradient-to-r from-primary to-brandAmber hover:brightness-110 text-onPrimary font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-all active:scale-[0.99]"
        >
          {order.status === OrderStatus.ACCEPTED
            ? 'Comenzar viaje (Pendiente a recoger)'
            : order.status === OrderStatus.PENDING_PICKUP
            ? 'Marcar en camino'
            : 'Marcar como Entregado'}
        </button>

        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="w-full min-h-[44px] bg-surfaceElevated hover:bg-surfaceHighlight text-textMain font-medium text-sm rounded-xl flex items-center justify-center gap-2 transition-colors border border-surfaceHighlight"
        >
          <MessageSquare size={16} className="text-textMuted" />
          <span>Contactar cliente por WhatsApp</span>
        </a>
      </div>
      <ProductImageLightbox image={expandedImage} onClose={() => setExpandedImage(null)} />
    </article>
  );
};
