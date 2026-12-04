import React, { useState, useMemo, useEffect } from 'react';
import { HashRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import { BottomNav } from './components/BottomNav';
import { Sidebar } from './components/Sidebar';
import { OrderCard } from './components/OrderCard';
import { ActiveOrderCard } from './components/ActiveOrderCard';
import { MOCK_DRIVER, MOCK_ORDERS, MOCK_TRANSACTIONS } from './services/mockData';
import { fetchPedidosFromSupabase, isSupabaseConfigured, updatePedidoStatusInSupabase } from './services/pedidosMapper';
import { DriverProfile, Order, OrderStatus, Transaction } from './types';
import {
  Filter,
  RefreshCw,
  Star,
  LogOut,
  ChevronRight,
  Trash2,
  Map,
  DollarSign,
  ArrowUpRight,
  TrendingUp,
  TrendingDown,
  Wallet,
  Clock,
  Box,
  Package,
  X,
  Search,
  Menu,
  MapPin,
  Navigation,
  Eye,
  EyeOff,
  Mail,
  Lock,
  Smartphone,
  User,
  RotateCcw,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Bike,
  Building2,
  CreditCard,
  AlertCircle,
} from 'lucide-react';
import { getUnifiedRouteUrl } from './utils/maps';
import { CUBA_GEOGRAPHY } from './constants/cuba';

// --- State Management Hook ---
const useAppStore = () => {
  const supabaseEnabled = isSupabaseConfigured();
  const [driver, setDriver] = useState<DriverProfile>(MOCK_DRIVER);
  const [orders, setOrders] = useState<Order[]>(() => (supabaseEnabled ? [] : MOCK_ORDERS));
  const [transactions, setTransactions] = useState<Transaction[]>(MOCK_TRANSACTIONS);
  const [loading, setLoading] = useState(supabaseEnabled);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'info' | 'error' } | null>(null);

  const showToast = (message: string, type: 'success' | 'info' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 3200);
  };

  // Derive active, available, and history orders
  const activeOrders = orders.filter((o) =>
    [OrderStatus.ACCEPTED, OrderStatus.IN_TRANSIT].includes(o.status)
  );

  const availableOrders = orders.filter((o) => o.status === OrderStatus.PENDING);
  const historyOrders = orders.filter((o) =>
    [OrderStatus.DELIVERED, OrderStatus.COMPLETED, OrderStatus.CANCELLED].includes(o.status)
  );

  useEffect(() => {
    let active = true;
    const syncPedidos = (isInitial = false) => {
      fetchPedidosFromSupabase()
        .then((liveOrders) => {
          if (active && liveOrders !== null) {
            setOrders(liveOrders);
          }
        })
        .catch(() => {
          if (active && isInitial) {
            showToast('No se pudieron cargar los pedidos desde Supabase.', 'error');
          }
        })
        .finally(() => {
          if (active && isInitial) {
            setLoading(false);
          }
        });
    };

    syncPedidos(true);
    const interval = supabaseEnabled ? setInterval(() => syncPedidos(false), 30000) : null;

    return () => {
      active = false;
      if (interval) clearInterval(interval);
    };
  }, [supabaseEnabled]);

  const refreshOrders = async () => {
    setLoading(true);
    try {
      const liveOrders = await fetchPedidosFromSupabase();
      if (liveOrders !== null) {
        setOrders(liveOrders);
      }
      showToast('Lista de pedidos actualizada.', 'info');
    } catch {
      showToast('No se pudo leer la tabla Pedidos en Supabase (revisa URL, clave o políticas RLS).', 'error');
    } finally {
      setLoading(false);
    }
  };

  const acceptOrder = (orderId: string) => {
    const target = orders.find((o) => o.id === orderId);
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, status: OrderStatus.ACCEPTED } : o))
    );
    updatePedidoStatusInSupabase(orderId, OrderStatus.ACCEPTED).catch(() => {
      showToast('Cambio guardado localmente; no se pudo actualizar en Supabase (revisa RLS).', 'error');
    });
    if (target) {
      showToast(`Pedido ${target.orderNumber} aceptado.`);
    }
  };

  const cancelOrder = (orderId: string) => {
    const target = orders.find((o) => o.id === orderId);
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, status: OrderStatus.PENDING } : o))
    );
    updatePedidoStatusInSupabase(orderId, OrderStatus.PENDING).catch(() => {
      showToast('Cambio guardado localmente; no se pudo actualizar en Supabase (revisa RLS).', 'error');
    });
    if (target) {
      showToast(`Pedido ${target.orderNumber} liberado y devuelto a disponibles.`, 'info');
    }
  };

  const updateOrderStatus = (orderId: string, newStatus: OrderStatus) => {
    updatePedidoStatusInSupabase(orderId, newStatus).catch(() => {
      showToast('Estado actualizado localmente; no se pudo guardar en Supabase (revisa RLS).', 'error');
    });
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id === orderId) {
          if (newStatus === OrderStatus.COMPLETED && o.status !== OrderStatus.COMPLETED) {
            const newTx: Transaction = {
              id: `t-${Date.now()}`,
              type: 'earning',
              amount: o.earnings,
              status: 'completed',
              date: new Date().toISOString(),
              orderId: o.orderNumber,
            };
            setTransactions((curr) => [newTx, ...curr]);
            setDriver((d) => ({
              ...d,
              balance: d.balance + o.earnings,
              totalEarned: d.totalEarned + o.earnings,
              totalDeliveries: d.totalDeliveries + 1,
            }));
            showToast(`+${o.earnings.toFixed(2)} ${o.currency || 'USD'} acreditados por pedido ${o.orderNumber}.`);
          } else if (newStatus === OrderStatus.DELIVERED) {
            showToast(`Pedido ${o.orderNumber} entregado y movido al historial.`);
          } else if (newStatus === OrderStatus.IN_TRANSIT) {
            showToast(`Pedido ${o.orderNumber} en camino.`);
          }
          return { ...o, status: newStatus };
        }
        return o;
      })
    );
  };

  const requestWithdrawal = () => {
    if (driver.balance < 10) return;

    const amount = driver.balance;
    const newTx: Transaction = {
      id: `wd-${Date.now()}`,
      type: 'withdrawal',
      amount,
      status: 'pending',
      date: new Date().toISOString(),
    };

    setTransactions((curr) => [newTx, ...curr]);
    setDriver((d) => ({ ...d, balance: 0 }));
    showToast(`Solicitud de retiro por $${amount.toFixed(2)} enviada.`);
  };

  return {
    driver,
    orders,
    activeOrders,
    availableOrders,
    historyOrders,
    transactions,
    loading,
    toast,
    showToast,
    clearToast: () => setToast(null),
    refreshOrders,
    acceptOrder,
    cancelOrder,
    updateOrderStatus,
    requestWithdrawal,
    setDriver,
    updateDriver: (data: Partial<DriverProfile>) => setDriver((prev) => ({ ...prev, ...data })),
  };
};

// --- Shared UI Primitives ---

const PageShell = ({ children }: { children: React.ReactNode }) => (
  <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 pb-24 md:pb-10">
    {children}
  </div>
);

const PageHeader = ({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) => (
  <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
    <div>
      <h1 className="text-2xl sm:text-3xl font-bold text-textMain tracking-tight">{title}</h1>
      {subtitle && <p className="text-sm text-textMuted mt-1">{subtitle}</p>}
    </div>
    {actions && <div className="flex items-center gap-3 shrink-0">{actions}</div>}
  </header>
);

const DriverAvatar = ({ src, name, sizeClass = 'w-10 h-10' }: { src?: string; name: string; sizeClass?: string }) => {
  const [imgError, setImgError] = useState(false);
  const initials = name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div
      className={`${sizeClass} rounded-full bg-surfaceElevated border border-surfaceHighlight overflow-hidden flex items-center justify-center shrink-0`}
    >
      {src && !imgError ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span className="text-xs font-bold text-primary">{initials}</span>
      )}
    </div>
  );
};

const ConfirmModal = ({
  isOpen,
  title,
  message,
  confirmLabel = 'Confirmar',
  confirmVariant = 'primary',
  onConfirm,
  onCancel,
}: {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  confirmVariant?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="bg-surface border border-surfaceHighlight w-full max-w-md rounded-2xl p-6 shadow-2xl">
        <h2 className="text-lg font-bold text-textMain mb-2">{title}</h2>
        <p className="text-sm text-textMuted leading-relaxed mb-6">{message}</p>
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[42px] px-5 py-2 rounded-xl text-sm font-medium text-textMuted hover:text-textMain hover:bg-surfaceElevated transition-colors"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`min-h-[42px] px-5 py-2 rounded-xl text-sm font-semibold text-white transition-colors ${
              confirmVariant === 'danger'
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-primary hover:bg-primaryHover'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

// --- Pages ---

// 1. Dashboard (Available Orders)
const Dashboard = ({ store }: { store: ReturnType<typeof useAppStore> }) => {
  const [showFilters, setShowFilters] = useState(false);
  const [pendingAcceptOrder, setPendingAcceptOrder] = useState<Order | null>(null);

  // Advanced Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [minEarnings, setMinEarnings] = useState('');
  const [maxEarnings, setMaxEarnings] = useState('');
  const [shippingFilter, setShippingFilter] = useState<'all' | 'standard' | 'express'>('all');
  const [selectedZones, setSelectedZones] = useState<string[]>([]);

  const uniqueZones = useMemo(() => {
    const zones = new Set<string>();
    store.availableOrders.forEach((o) => {
      if (o.zone) zones.add(o.zone);
    });
    return Array.from(zones).sort();
  }, [store.availableOrders]);

  const toggleZone = (zone: string) => {
    setSelectedZones((prev) =>
      prev.includes(zone) ? prev.filter((z) => z !== zone) : [...prev, zone]
    );
  };

  const clearFilters = () => {
    setSearchQuery('');
    setMinEarnings('');
    setMaxEarnings('');
    setShippingFilter('all');
    setSelectedZones([]);
  };

  const filteredOrders = useMemo(() => {
    return store.availableOrders.filter((order) => {
      if (store.driver.operatingZones) {
        const { pickupMunicipalities, deliveryMunicipalities } = store.driver.operatingZones;

        const matchesPickup =
          pickupMunicipalities.length === 0 ||
          (order.pickupMunicipality && pickupMunicipalities.includes(order.pickupMunicipality));

        const matchesDelivery =
          deliveryMunicipalities.length === 0 ||
          (order.deliveryMunicipality && deliveryMunicipalities.includes(order.deliveryMunicipality));

        if (!matchesPickup || !matchesDelivery) return false;
      }

      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchesText =
          order.orderNumber.toLowerCase().includes(q) ||
          order.pickupAddress.toLowerCase().includes(q) ||
          order.deliveryAddress.toLowerCase().includes(q) ||
          order.customer.name.toLowerCase().includes(q) ||
          (order.storeName && order.storeName.toLowerCase().includes(q)) ||
          (order.zone && order.zone.toLowerCase().includes(q)) ||
          (order.paymentMethod && order.paymentMethod.toLowerCase().includes(q)) ||
          (order.shippingMethodTitle && order.shippingMethodTitle.toLowerCase().includes(q)) ||
          order.items.some((item) => item.name.toLowerCase().includes(q));

        if (!matchesText) return false;
      }

      if (selectedZones.length > 0 && (!order.zone || !selectedZones.includes(order.zone))) {
        return false;
      }

      if (minEarnings && order.earnings < parseFloat(minEarnings)) return false;
      if (maxEarnings && order.earnings > parseFloat(maxEarnings)) return false;

      if (shippingFilter === 'express' && order.shipmentMethod !== 'envío express') return false;
      if (shippingFilter === 'standard' && order.shipmentMethod === 'envío express') return false;

      return true;
    });
  }, [
    store.availableOrders,
    store.driver.operatingZones,
    searchQuery,
    selectedZones,
    minEarnings,
    maxEarnings,
    shippingFilter,
  ]);

  const hasActiveFilters = Boolean(
    searchQuery || minEarnings || maxEarnings || shippingFilter !== 'all' || selectedZones.length > 0
  );

  const weeklyProgress = Math.min(100, Math.round((store.driver.balance / 500) * 100));

  const zoneSummary = useMemo(() => {
    const pCount = store.driver.operatingZones?.pickupMunicipalities.length || 0;
    const dCount = store.driver.operatingZones?.deliveryMunicipalities.length || 0;
    if (pCount === 0 && dCount === 0) return 'Todo el país';
    return `${pCount || 'Todos'} recogida · ${dCount || 'Todas'} entrega`;
  }, [store.driver.operatingZones]);

  return (
    <PageShell>
      <PageHeader
        title="Pedidos Disponibles"
        subtitle={`Hola, ${store.driver.name.split(' ')[0]} · Zona activa: ${zoneSummary}`}
        actions={
          <button
            type="button"
            onClick={() => (window.location.hash = '#/profile')}
            aria-label="Ir a tu perfil"
            className="md:hidden rounded-full"
          >
            <DriverAvatar src={store.driver.avatar} name={store.driver.name} sizeClass="w-10 h-10" />
          </button>
        }
      />

      {/* Unified KPI Strip */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        <div className="bg-surface border border-surfaceHighlight rounded-2xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-medium text-textMuted">Balance disponible</span>
            <span className="text-xs font-medium text-success">En línea</span>
          </div>
          <p className="text-3xl font-bold font-mono tabular-nums text-textMain mb-3">
            ${store.driver.balance.toFixed(2)} <span className="text-xs font-sans font-medium text-textMuted">USD</span>
          </p>
          <div>
            <div className="w-full bg-surfaceElevated rounded-full h-1.5 mb-1.5 overflow-hidden">
              <div
                className="bg-primary h-full rounded-full transition-all duration-300"
                style={{ width: `${Math.max(4, weeklyProgress)}%` }}
              />
            </div>
            <div className="flex justify-between text-xs text-textMuted tabular-nums">
              <span>Progreso semanal</span>
              <span>Meta: $500</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => (window.location.hash = '#/my-orders')}
          className="bg-surface hover:bg-surfaceElevated/70 border border-surfaceHighlight rounded-2xl p-5 text-left transition-colors duration-150 flex flex-col justify-between"
        >
          <div className="flex items-center justify-between w-full mb-3">
            <span className="text-xs font-medium text-textMuted">Entregas en curso</span>
            <ChevronRight size={16} className="text-textMuted" />
          </div>
          <div>
            <p className="text-3xl font-bold font-mono tabular-nums text-primary">
              {store.activeOrders.length}
            </p>
            <p className="text-xs text-textMuted mt-1">
              {store.activeOrders.length === 1 ? 'Pedido activo ahora' : 'Pedidos activos ahora'}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => (window.location.hash = '#/profile')}
          className="bg-surface hover:bg-surfaceElevated/70 border border-surfaceHighlight rounded-2xl p-5 text-left transition-colors duration-150 flex flex-col justify-between"
        >
          <div className="flex items-center justify-between w-full mb-3">
            <span className="text-xs font-medium text-textMuted">Cobertura operativa</span>
            <MapPin size={16} className="text-primary" />
          </div>
          <div>
            <p className="text-lg font-semibold text-textMain truncate">{zoneSummary}</p>
            <p className="text-xs text-primary font-medium mt-1">Configurar municipios</p>
          </div>
        </button>
      </section>

      {/* Search & Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div className="relative flex-1 max-w-lg">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
          <input
            type="text"
            placeholder="Buscar por orden, comercio, producto, pago o cliente..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full min-h-[44px] bg-surface border border-surfaceHighlight rounded-xl pl-10 pr-4 py-2.5 text-sm text-textMain placeholder:text-textMuted/70 focus:outline-none focus:border-primary transition-colors"
          />
        </div>

        <div className="flex items-center justify-between md:justify-end gap-3">
          <span className="text-sm font-medium text-textMuted font-mono tabular-nums whitespace-nowrap">
            {filteredOrders.length} disponibles
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowFilters(!showFilters)}
              className={`min-h-[44px] px-4 rounded-xl transition-colors flex items-center gap-2 text-sm font-medium whitespace-nowrap ${
                showFilters || hasActiveFilters
                  ? 'bg-primary text-white'
                  : 'bg-surface border border-surfaceHighlight text-textMuted hover:text-textMain hover:bg-surfaceElevated'
              }`}
            >
              <Filter size={16} />
              <span>Filtros</span>
            </button>
            <button
              type="button"
              onClick={store.refreshOrders}
              aria-label="Actualizar pedidos"
              className="min-h-[44px] min-w-[44px] bg-surface border border-surfaceHighlight rounded-xl text-textMuted hover:text-textMain hover:bg-surfaceElevated transition-colors flex items-center justify-center"
            >
              <RefreshCw size={16} className={store.loading ? 'animate-spin text-primary' : ''} />
            </button>
          </div>
        </div>
      </div>

      {/* Filter Panel */}
      {showFilters && (
        <div className="mb-6 bg-surface border border-surfaceHighlight rounded-2xl p-5">
          <div className="flex justify-between items-center mb-5 pb-3 border-b border-surfaceHighlight">
            <h3 className="text-sm font-semibold text-textMain flex items-center gap-2">
              <Filter size={16} className="text-primary" />
              <span>Filtros avanzados</span>
            </h3>
            <button
              type="button"
              onClick={clearFilters}
              className="text-xs font-semibold text-primary hover:underline"
            >
              Limpiar todo
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div>
              <label className="text-xs text-textMuted mb-2 block font-medium">Rango de ganancia (USD)</label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-textMuted text-xs font-mono">$</span>
                  <input
                    type="number"
                    placeholder="Mín"
                    value={minEarnings}
                    onChange={(e) => setMinEarnings(e.target.value)}
                    className="w-full min-h-[40px] bg-surfaceElevated border border-surfaceHighlight rounded-xl py-2 pl-7 pr-3 text-sm font-mono tabular-nums text-textMain focus:border-primary focus:outline-none"
                  />
                </div>
                <span className="text-textMuted">-</span>
                <div className="relative flex-1">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-textMuted text-xs font-mono">$</span>
                  <input
                    type="number"
                    placeholder="Máx"
                    value={maxEarnings}
                    onChange={(e) => setMaxEarnings(e.target.value)}
                    className="w-full min-h-[40px] bg-surfaceElevated border border-surfaceHighlight rounded-xl py-2 pl-7 pr-3 text-sm font-mono tabular-nums text-textMain focus:border-primary focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs text-textMuted mb-2 block font-medium">Tipo de envío</label>
              <div className="flex items-center gap-2">
                {[
                  { id: 'all' as const, label: 'Todos' },
                  { id: 'standard' as const, label: 'Estándar' },
                  { id: 'express' as const, label: 'VIP Express' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setShippingFilter(opt.id)}
                    className={`flex-1 min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap ${
                      shippingFilter === opt.id
                        ? 'bg-primary/15 border-primary text-primary'
                        : 'bg-surfaceElevated border-surfaceHighlight text-textMuted hover:text-textMain'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs text-textMuted mb-2 block font-medium">Zonas de entrega</label>
              <div className="flex flex-wrap gap-2">
                {uniqueZones.map((zone) => (
                  <button
                    key={zone}
                    type="button"
                    onClick={() => toggleZone(zone)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap ${
                      selectedZones.includes(zone)
                        ? 'bg-primary/15 border-primary text-primary'
                        : 'bg-surfaceElevated border-surfaceHighlight text-textMuted hover:text-textMain'
                    }`}
                  >
                    {zone}
                  </button>
                ))}
                {uniqueZones.length === 0 && (
                  <span className="text-xs text-textMuted">Sin zonas disponibles</span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Order Grid */}
      {store.loading && store.orders.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-64 rounded-2xl border border-surfaceHighlight bg-surface p-5 animate-pulse flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="h-7 w-28 bg-surfaceElevated rounded-lg" />
                <div className="h-4 w-44 bg-surfaceElevated rounded-lg" />
              </div>
              <div className="space-y-2">
                <div className="h-4 w-full bg-surfaceElevated rounded-lg" />
                <div className="h-4 w-3/4 bg-surfaceElevated rounded-lg" />
              </div>
              <div className="h-4 w-1/2 bg-surfaceElevated rounded-lg" />
            </div>
          ))}
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="text-center py-16 px-4 bg-surface/60 rounded-2xl border border-dashed border-surfaceHighlight">
          <div className="w-12 h-12 rounded-2xl bg-surfaceElevated border border-surfaceHighlight flex items-center justify-center mx-auto mb-4 text-textMuted">
            <Package size={24} />
          </div>
          <p className="text-base font-semibold text-textMain mb-1">No hay pedidos disponibles</p>
          <p className="text-sm text-textMuted mb-5">
            {hasActiveFilters
              ? 'Ningún pedido coincide con tus filtros actuales.'
              : 'No hay solicitudes pendientes en tus zonas operativas en este momento.'}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="min-h-[42px] px-5 py-2 bg-primary hover:bg-primaryHover text-white text-sm font-semibold rounded-xl transition-colors"
            >
              Limpiar filtros
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredOrders.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              onAction={() => setPendingAcceptOrder(order)}
              actionLabel="Aceptar pedido"
            />
          ))}
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(pendingAcceptOrder)}
        title={`Aceptar pedido ${pendingAcceptOrder?.orderNumber || ''}`}
        message={`Recogerás en ${pendingAcceptOrder?.pickupAddress} y entregarás en ${pendingAcceptOrder?.deliveryAddress} por una ganancia de ${pendingAcceptOrder ? `${pendingAcceptOrder.earnings.toFixed(2)} ${pendingAcceptOrder.currency || 'USD'}` : ''}.`}
        confirmLabel="Confirmar y aceptar"
        onConfirm={() => {
          if (pendingAcceptOrder) {
            store.acceptOrder(pendingAcceptOrder.id);
            setPendingAcceptOrder(null);
          }
        }}
        onCancel={() => setPendingAcceptOrder(null)}
      />
    </PageShell>
  );
};

// 2. My Orders (Active)
const MyOrders = ({ store }: { store: ReturnType<typeof useAppStore> }) => {
  const handleNextStatus = (order: Order) => {
    let nextStatus: OrderStatus | null = null;
    if (order.status === OrderStatus.ACCEPTED) nextStatus = OrderStatus.IN_TRANSIT;
    else if (order.status === OrderStatus.IN_TRANSIT) nextStatus = OrderStatus.DELIVERED;

    if (nextStatus) {
      store.updateOrderStatus(order.id, nextStatus);
    }
  };

  const handleUnifyRoute = () => {
    const launchMaps = (origin: { lat: number; lng: number }) => {
      const waypoints = store.activeOrders.flatMap((o) => [
        { coords: o.pickupCoords, type: 'pickup' as const },
        { coords: o.deliveryCoords, type: 'delivery' as const },
      ]);
      const url = getUnifiedRouteUrl(origin, waypoints);
      if (url) window.open(url, '_blank');
    };

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          launchMaps({ lat: position.coords.latitude, lng: position.coords.longitude });
        },
        () => {
          launchMaps({ lat: 23.1136, lng: -82.3666 });
        }
      );
    } else {
      launchMaps({ lat: 23.1136, lng: -82.3666 });
    }
  };

  return (
    <PageShell>
      <PageHeader
        title="Mis Pedidos Activos"
        subtitle={`${store.activeOrders.length} ${
          store.activeOrders.length === 1 ? 'entrega en curso' : 'entregas en curso'
        }`}
        actions={
          store.activeOrders.length > 0 && (
            <button
              type="button"
              onClick={handleUnifyRoute}
              className="min-h-[44px] px-5 py-2.5 bg-primary hover:bg-primaryHover text-white rounded-xl flex items-center justify-center gap-2 text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <Map size={18} />
              <span>Unificar recorrido</span>
            </button>
          )
        }
      />

      {store.activeOrders.length === 0 ? (
        <div className="text-center py-16 px-4 bg-surface/60 rounded-2xl border border-dashed border-surfaceHighlight">
          <div className="w-12 h-12 rounded-2xl bg-surfaceElevated border border-surfaceHighlight flex items-center justify-center mx-auto mb-4 text-textMuted">
            <Package size={24} />
          </div>
          <p className="text-base font-semibold text-textMain mb-1">No tienes entregas activas</p>
          <p className="text-sm text-textMuted mb-6">
            Acepta un pedido desde la pantalla principal para iniciar tu recorrido.
          </p>
          <button
            type="button"
            onClick={() => (window.location.hash = '#/')}
            className="min-h-[44px] px-6 py-2.5 bg-primary hover:bg-primaryHover text-white text-sm font-semibold rounded-xl transition-colors"
          >
            Explorar pedidos disponibles
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {store.activeOrders.map((order) => (
            <ActiveOrderCard
              key={order.id}
              order={order}
              onAction={(_, action) => {
                if (action === 'next_status') handleNextStatus(order);
                if (action === 'cancel') store.cancelOrder(order.id);
                if (action === 'map') {
                  window.open(
                    `https://www.google.com/maps/dir/?api=1&destination=${order.deliveryCoords.lat},${order.deliveryCoords.lng}`,
                    '_blank'
                  );
                }
              }}
            />
          ))}
        </div>
      )}
    </PageShell>
  );
};

// 3. History
const History = ({ store }: { store: ReturnType<typeof useAppStore> }) => {
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');

  const filteredHistory = useMemo(() => {
    if (statusFilter === 'all') return store.historyOrders;
    return store.historyOrders.filter((o) => o.status === statusFilter);
  }, [store.historyOrders, statusFilter]);

  const filterOptions: { id: 'all' | OrderStatus; label: string }[] = [
    { id: 'all', label: 'Todos' },
    { id: OrderStatus.DELIVERED, label: 'Entregados' },
    { id: OrderStatus.COMPLETED, label: 'Completados' },
    { id: OrderStatus.CANCELLED, label: 'Cancelados' },
  ];

  return (
    <PageShell>
      <PageHeader
        title="Historial de Entregas"
        subtitle="Registro de pedidos entregados, completados y cancelados"
        actions={
          <div className="flex items-center gap-1 p-1 bg-surface border border-surfaceHighlight rounded-xl overflow-x-auto">
            {filterOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  statusFilter === opt.id
                    ? 'bg-primary text-white'
                    : 'text-textMuted hover:text-textMain'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        }
      />

      {filteredHistory.length === 0 ? (
        <div className="text-center py-16 px-4 bg-surface/60 rounded-2xl border border-dashed border-surfaceHighlight">
          <div className="w-12 h-12 rounded-2xl bg-surfaceElevated border border-surfaceHighlight flex items-center justify-center mx-auto mb-4 text-textMuted">
            <Clock size={24} />
          </div>
          <p className="text-base font-semibold text-textMain mb-1">Sin registros en el historial</p>
          <p className="text-sm text-textMuted mb-6">
            Aquí aparecerán tus entregas una vez las finalices.
          </p>
          <button
            type="button"
            onClick={() => (window.location.hash = '#/')}
            className="min-h-[44px] px-6 py-2.5 bg-primary hover:bg-primaryHover text-white text-sm font-semibold rounded-xl transition-colors"
          >
            Ver pedidos disponibles
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredHistory.map((order) => (
            <div key={order.id} className="flex flex-col gap-2">
              <OrderCard order={order} onAction={() => {}} variant="compact" />
              {order.status === OrderStatus.DELIVERED && (
                <button
                  type="button"
                  onClick={() => store.updateOrderStatus(order.id, OrderStatus.COMPLETED)}
                  className="min-h-[40px] w-full bg-surfaceElevated hover:bg-success/15 border border-surfaceHighlight hover:border-success/40 text-success text-xs font-semibold rounded-xl transition-colors"
                >
                  Confirmar recepción del cliente (Liberar pago)
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </PageShell>
  );
};

// 4. Earnings (Wallet)
const Earnings = ({ store }: { store: ReturnType<typeof useAppStore> }) => {
  const [txFilter, setTxFilter] = useState<'all' | 'earning' | 'withdrawal'>('all');

  const pending = store.transactions
    .filter((t) => t.status === 'pending')
    .reduce((acc, t) => acc + t.amount, 0);
  const withdrawn = store.transactions
    .filter((t) => t.type === 'withdrawal' && t.status === 'completed')
    .reduce((acc, t) => acc + t.amount, 0);

  const filteredTx = useMemo(() => {
    if (txFilter === 'all') return store.transactions;
    return store.transactions.filter((t) => t.type === txFilter);
  }, [store.transactions, txFilter]);

  return (
    <PageShell>
      <PageHeader
        title="Pagos y Ganancias"
        subtitle="Control de ingresos, balance disponible y retiros a tu tarjeta"
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 mb-8">
        {/* Main Balance Card */}
        <div className="lg:col-span-5 bg-surface border border-surfaceHighlight rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex justify-between items-start mb-4">
              <div>
                <p className="text-xs font-medium text-textMuted mb-1">Balance disponible</p>
                <h2 className="text-4xl font-bold font-mono tabular-nums text-textMain">
                  ${store.driver.balance.toFixed(2)}
                </h2>
                <span className="text-xs text-success font-medium mt-1 inline-block">
                  Disponible para retiro en USD
                </span>
              </div>
              <div className="w-11 h-11 bg-success/15 border border-success/30 rounded-xl flex items-center justify-center text-success">
                <Wallet size={20} />
              </div>
            </div>

            {store.driver.cardNumber && (
              <p className="text-xs text-textMuted font-mono tabular-nums mb-6">
                Tarjeta destino: ···· {store.driver.cardNumber.slice(-4)}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={store.requestWithdrawal}
            disabled={store.driver.balance < 10}
            className="w-full min-h-[46px] bg-primary hover:bg-primaryHover disabled:bg-surfaceElevated disabled:text-textMuted text-white font-semibold text-sm rounded-xl transition-colors flex items-center justify-center gap-2 disabled:cursor-not-allowed"
          >
            <span>{store.driver.balance < 10 ? 'Mínimo para retirar: $10.00' : 'Solicitar retiro'}</span>
            <ArrowUpRight size={18} />
          </button>
        </div>

        {/* Stats Grid */}
        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="bg-surface p-5 rounded-2xl border border-surfaceHighlight flex flex-col justify-between">
            <div className="flex items-center justify-between mb-4">
              <span className="text-xs font-medium text-textMuted">Ganado total</span>
              <div className="w-9 h-9 rounded-xl bg-success/15 text-success flex items-center justify-center">
                <TrendingUp size={18} />
              </div>
            </div>
            <p className="text-2xl font-bold font-mono tabular-nums text-textMain">
              ${store.driver.totalEarned.toFixed(2)}
            </p>
          </div>

          <div className="bg-surface p-5 rounded-2xl border border-surfaceHighlight flex flex-col justify-between">
            <div className="flex items-center justify-between mb-4">
              <span className="text-xs font-medium text-textMuted">Total retirado</span>
              <div className="w-9 h-9 rounded-xl bg-primary/15 text-primary flex items-center justify-center">
                <TrendingDown size={18} />
              </div>
            </div>
            <p className="text-2xl font-bold font-mono tabular-nums text-textMain">
              ${withdrawn.toFixed(2)}
            </p>
          </div>

          <div className="sm:col-span-2 bg-surface p-5 rounded-2xl border border-surfaceHighlight flex items-center justify-between">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center">
                <Clock size={18} />
              </div>
              <div>
                <p className="text-xs font-medium text-textMuted">Pendiente de aprobación</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-textMain">
                  ${pending.toFixed(2)}
                </p>
              </div>
            </div>
            <span className="text-xs text-textMuted">Retiros en proceso</span>
          </div>
        </div>
      </div>

      {/* History List */}
      <div className="bg-surface rounded-2xl border border-surfaceHighlight overflow-hidden">
        <div className="p-5 border-b border-surfaceHighlight flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-textMain">Historial de movimientos</h3>
          <div className="flex items-center gap-1 p-1 bg-surfaceElevated border border-surfaceHighlight rounded-xl self-start sm:self-auto">
            {[
              { id: 'all' as const, label: 'Todos' },
              { id: 'earning' as const, label: 'Ingresos' },
              { id: 'withdrawal' as const, label: 'Retiros' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTxFilter(tab.id)}
                className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  txFilter === tab.id ? 'bg-primary text-white' : 'text-textMuted hover:text-textMain'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-surfaceHighlight">
          {filteredTx.length === 0 ? (
            <div className="p-10 text-center text-textMuted text-sm">
              No hay movimientos registrados para este filtro.
            </div>
          ) : (
            filteredTx.map((tx) => (
              <div
                key={tx.id}
                className="px-5 py-4 flex justify-between items-center hover:bg-surfaceElevated/40 transition-colors gap-4"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      tx.type === 'earning'
                        ? 'bg-success/15 text-success'
                        : 'bg-primary/15 text-primary'
                    }`}
                  >
                    {tx.type === 'earning' ? <DollarSign size={18} /> : <ArrowUpRight size={18} />}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-textMain truncate">
                      {tx.type === 'earning' ? 'Entrega completada' : 'Retiro de fondos'}
                    </p>
                    <p className="text-xs text-textMuted font-mono tabular-nums mt-0.5">
                      {new Date(tx.date).toLocaleDateString()}
                      {tx.orderId ? ` · ${tx.orderId}` : ''}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p
                    className={`text-sm font-bold font-mono tabular-nums ${
                      tx.type === 'earning' ? 'text-success' : 'text-textMain'
                    }`}
                  >
                    {tx.type === 'earning' ? '+' : '-'}${tx.amount.toFixed(2)}
                  </p>
                  <p className="text-xs text-textMuted mt-0.5">
                    {tx.status === 'completed' ? 'Completado' : 'Pendiente'}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </PageShell>
  );
};

// --- Sub-components ---

const OperatingZonesModal = ({
  isOpen,
  onClose,
  currentZones,
  onSave,
}: {
  isOpen: boolean;
  onClose: () => void;
  currentZones: DriverProfile['operatingZones'];
  onSave: (newZones: DriverProfile['operatingZones']) => void;
}) => {
  const [pickupZones, setPickupZones] = useState<string[]>(
    currentZones?.pickupMunicipalities || []
  );
  const [deliveryZones, setDeliveryZones] = useState<string[]>(
    currentZones?.deliveryMunicipalities || []
  );
  const [selectedProvince, setSelectedProvince] = useState<string | 'all'>(CUBA_GEOGRAPHY[0].name);
  const [activeType, setActiveType] = useState<'pickup' | 'delivery'>('pickup');

  const province =
    selectedProvince === 'all' ? null : CUBA_GEOGRAPHY.find((p) => p.name === selectedProvince);

  const toggleZone = (municipality: string) => {
    if (activeType === 'pickup') {
      setPickupZones((prev) =>
        prev.includes(municipality)
          ? prev.filter((m) => m !== municipality)
          : [...prev, municipality]
      );
    } else {
      setDeliveryZones((prev) =>
        prev.includes(municipality)
          ? prev.filter((m) => m !== municipality)
          : [...prev, municipality]
      );
    }
  };

  const selectAllInProvince = () => {
    if (!province) {
      const allMunicipalities = CUBA_GEOGRAPHY.flatMap((p) => p.municipalities);
      if (activeType === 'pickup') setPickupZones(allMunicipalities);
      else setDeliveryZones(allMunicipalities);
      return;
    }

    const municipalities = province.municipalities;
    if (activeType === 'pickup') {
      setPickupZones((prev) => Array.from(new Set([...prev, ...municipalities])));
    } else {
      setDeliveryZones((prev) => Array.from(new Set([...prev, ...municipalities])));
    }
  };

  const clearAllInProvince = () => {
    if (!province) {
      if (activeType === 'pickup') setPickupZones([]);
      else setDeliveryZones([]);
      return;
    }

    const municipalities = province.municipalities;
    if (activeType === 'pickup') {
      setPickupZones((prev) => prev.filter((m) => !municipalities.includes(m)));
    } else {
      setDeliveryZones((prev) => prev.filter((m) => !municipalities.includes(m)));
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="bg-surface border border-surfaceHighlight w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="p-5 sm:p-6 border-b border-surfaceHighlight flex justify-between items-center">
          <div>
            <h2 className="text-lg font-bold text-textMain">Zonas Operativas</h2>
            <p className="text-xs text-textMuted mt-0.5">
              Configura tus municipios de recogida y entrega
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center hover:bg-surfaceElevated rounded-xl transition-colors text-textMuted hover:text-textMain"
          >
            <X size={20} />
          </button>
        </div>

        <div className="grid grid-cols-2 border-b border-surfaceHighlight bg-surfaceElevated/40">
          <button
            type="button"
            onClick={() => setActiveType('pickup')}
            className={`min-h-[48px] py-3 text-sm font-semibold transition-colors border-b-2 ${
              activeType === 'pickup'
                ? 'border-primary text-primary bg-primary/5'
                : 'border-transparent text-textMuted hover:text-textMain'
            }`}
          >
            Puntos de recogida ({pickupZones.length || 'Todos'})
          </button>
          <button
            type="button"
            onClick={() => setActiveType('delivery')}
            className={`min-h-[48px] py-3 text-sm font-semibold transition-colors border-b-2 ${
              activeType === 'delivery'
                ? 'border-primary text-primary bg-primary/5'
                : 'border-transparent text-textMuted hover:text-textMain'
            }`}
          >
            Zonas de entrega ({deliveryZones.length || 'Todas'})
          </button>
        </div>

        <div className="flex-1 overflow-hidden flex flex-col md:flex-row">
          {/* Province Selector */}
          <div className="w-full md:w-1/3 border-b md:border-b-0 md:border-r border-surfaceHighlight overflow-y-auto bg-background/40 p-2.5 space-y-1 max-h-48 md:max-h-none">
            <p className="text-xs font-semibold text-textMuted px-3 py-1.5">Provincias</p>
            <button
              type="button"
              onClick={() => setSelectedProvince('all')}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl text-sm transition-colors ${
                selectedProvince === 'all'
                  ? 'bg-primary text-white font-semibold'
                  : 'text-textMuted hover:bg-surfaceElevated hover:text-textMain'
              }`}
            >
              Todas las provincias
            </button>
            {CUBA_GEOGRAPHY.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => setSelectedProvince(p.name)}
                className={`w-full text-left px-3.5 py-2.5 rounded-xl text-sm transition-colors ${
                  selectedProvince === p.name
                    ? 'bg-primary text-white font-semibold'
                    : 'text-textMuted hover:bg-surfaceElevated hover:text-textMain'
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>

          {/* Municipality Selector */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5">
            <div className="flex justify-between items-center mb-4 gap-2">
              <p className="text-xs font-semibold text-textMuted">
                {selectedProvince === 'all'
                  ? 'Todos los municipios'
                  : `Municipios de ${selectedProvince}`}
              </p>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={selectAllInProvince}
                  className="text-xs text-primary hover:underline font-semibold"
                >
                  Seleccionar todo
                </button>
                <button
                  type="button"
                  onClick={clearAllInProvince}
                  className="text-xs text-textMuted hover:text-textMain hover:underline font-medium"
                >
                  Limpiar
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {selectedProvince === 'all' ? (
                <div className="col-span-full py-10 text-center">
                  <p className="text-sm text-textMuted">
                    Selecciona una provincia para elegir municipios específicos o deja la selección vacía para operar en todo el país.
                  </p>
                </div>
              ) : (
                province?.municipalities.map((m) => {
                  const isSelected =
                    activeType === 'pickup'
                      ? pickupZones.includes(m)
                      : deliveryZones.includes(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => toggleZone(m)}
                      className={`min-h-[44px] flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-sm transition-colors text-left ${
                        isSelected
                          ? 'bg-primary/15 border-primary text-textMain font-semibold'
                          : 'bg-surfaceElevated border-surfaceHighlight text-textMuted hover:text-textMain'
                      }`}
                    >
                      <span className="truncate">{m}</span>
                      {isSelected && <CheckCircle2 size={16} className="text-primary shrink-0 ml-2" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <div className="p-5 border-t border-surfaceHighlight bg-surfaceElevated/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-textMuted font-medium mb-0.5">Selección actual</p>
            <p className="text-xs text-textMain truncate">
              {activeType === 'pickup'
                ? `Recogida: ${pickupZones.length > 0 ? pickupZones.join(', ') : 'Todo el país'}`
                : `Entrega: ${deliveryZones.length > 0 ? deliveryZones.join(', ') : 'Todo el país'}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setPickupZones([]);
                setDeliveryZones([]);
              }}
              className="min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold text-primary hover:bg-primary/10 transition-colors border border-primary/30"
            >
              Todo el país
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 py-2 rounded-xl text-sm font-medium text-textMuted hover:text-textMain transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                onSave({
                  pickupMunicipalities: pickupZones,
                  deliveryMunicipalities: deliveryZones,
                });
                onClose();
              }}
              className="min-h-[42px] px-5 py-2 bg-primary hover:bg-primaryHover text-white rounded-xl text-sm font-semibold transition-colors"
            >
              Guardar cambios
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// 5. Profile
const Profile = ({ store }: { store: ReturnType<typeof useAppStore> }) => {
  const [editingCard, setEditingCard] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [editingBusiness, setEditingBusiness] = useState(false);
  const [showZonesModal, setShowZonesModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  const [tempCard, setTempCard] = useState(store.driver.cardNumber || '');
  const [tempProfile, setTempProfile] = useState({
    name: store.driver.name,
    email: store.driver.email,
    phone: store.driver.phone,
  });
  const [tempBusiness, setTempBusiness] = useState({
    businessName: store.driver.businessAffiliation?.businessName || '',
    businessEmail: store.driver.businessAffiliation?.businessEmail || '',
    businessId: store.driver.businessAffiliation?.businessId || '',
  });

  const MOCK_BUSINESSES = [
    'Restaurante El Vedado',
    'Tienda Panamericana',
    'Cafetería 23 y L',
    'Farmacia Central',
    'Supermercado 3ra y 70',
  ];

  const saveCard = () => {
    store.updateDriver({ cardNumber: tempCard });
    setEditingCard(false);
    store.showToast('Tarjeta bancaria actualizada.');
  };

  const saveProfile = () => {
    store.updateDriver(tempProfile);
    setEditingProfile(false);
    store.showToast('Datos personales actualizados.');
  };

  const saveBusiness = () => {
    store.updateDriver({
      businessAffiliation: {
        ...tempBusiness,
        status: 'pending',
      },
    });
    setEditingBusiness(false);
    store.showToast('Solicitud de afiliación enviada.');
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        store.updateDriver({ avatar: reader.result as string });
        store.showToast('Foto de perfil actualizada.');
      };
      reader.readAsDataURL(file);
    }
  };

  const saveZones = (newZones: DriverProfile['operatingZones']) => {
    store.setDriver((prev) => ({ ...prev, operatingZones: newZones }));
    store.showToast('Zonas operativas guardadas.');
  };

  return (
    <PageShell>
      <PageHeader
        title="Mi Perfil"
        subtitle="Información personal, afiliación comercial y zonas de cobertura"
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Driver Identity & Quick Config */}
        <div className="lg:col-span-4">
          <div className="bg-surface border border-surfaceHighlight rounded-2xl p-6 flex flex-col h-full">
            <div className="text-center mb-6">
              <div className="w-28 h-28 rounded-full border-2 border-primary/60 mx-auto mb-4 overflow-hidden relative group">
                <DriverAvatar
                  src={store.driver.avatar}
                  name={store.driver.name}
                  sizeClass="w-full h-full border-0"
                />
                <label
                  aria-label="Cambiar foto de perfil"
                  className="absolute inset-0 bg-black/55 flex items-center justify-center opacity-0 group-hover:opacity-100 cursor-pointer transition-opacity text-white"
                >
                  <Camera size={22} />
                  <input type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
                </label>
              </div>

              <h2 className="text-xl font-bold text-textMain">{store.driver.name}</h2>
              <p className="text-xs text-textMuted mt-0.5">{store.driver.email}</p>

              {store.driver.businessAffiliation?.businessName && (
                <p className="text-xs text-primary font-medium mt-2">
                  {store.driver.businessAffiliation.businessName} ·{' '}
                  <span className="font-mono">{store.driver.businessAffiliation.businessId}</span>
                </p>
              )}

              <div className="flex items-center justify-center gap-1.5 mt-3 text-sm text-textMain">
                <Star size={15} className="text-amber-400" fill="currentColor" />
                <span className="font-mono tabular-nums font-semibold">
                  {store.driver.rating.toFixed(1)}
                </span>
                <span className="text-textMuted text-xs">
                  ({store.driver.totalRatings} reseñas) · Cuenta activa
                </span>
              </div>
            </div>

            <div className="space-y-3 mt-auto pt-5 border-t border-surfaceHighlight">
              {/* Bank Card Block */}
              {!editingCard ? (
                <div className="bg-surfaceElevated border border-surfaceHighlight rounded-xl p-3.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CreditCard size={16} className="text-primary shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs text-textMuted">Tarjeta USD</p>
                      <p className="text-xs font-mono tabular-nums text-textMain truncate">
                        {store.driver.cardNumber || 'Sin registrar'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingCard(true)}
                    className="text-xs font-semibold text-primary hover:underline shrink-0"
                  >
                    Editar
                  </button>
                </div>
              ) : (
                <div className="bg-surfaceElevated border border-surfaceHighlight p-4 rounded-xl space-y-3">
                  <label className="text-xs font-medium text-textMuted block">Tarjeta USD</label>
                  <input
                    value={tempCard}
                    onChange={(e) => setTempCard(e.target.value)}
                    className="w-full min-h-[40px] bg-surface border border-surfaceHighlight rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-textMain focus:outline-none focus:border-primary"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={saveCard}
                      className="flex-1 min-h-[38px] bg-primary hover:bg-primaryHover text-white rounded-xl text-xs font-semibold transition-colors"
                    >
                      Guardar
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCard(false)}
                      className="flex-1 min-h-[38px] bg-surface hover:bg-surfaceHighlight border border-surfaceHighlight text-textMuted rounded-xl text-xs font-medium transition-colors"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowZonesModal(true)}
                className="w-full min-h-[44px] px-4 py-2.5 bg-primary hover:bg-primaryHover text-white text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                <MapPin size={16} />
                <span>Configurar zonas operativas</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Personal Info, Business, Zones, Stats & Account */}
        <div className="lg:col-span-8 space-y-6">
          {/* Personal Data */}
          <section className="bg-surface border border-surfaceHighlight rounded-2xl p-6">
            <div className="flex justify-between items-center mb-5 pb-3 border-b border-surfaceHighlight">
              <h3 className="text-base font-semibold text-textMain flex items-center gap-2">
                <User size={18} className="text-primary" />
                <span>Datos personales</span>
              </h3>
              {!editingProfile ? (
                <button
                  type="button"
                  onClick={() => setEditingProfile(true)}
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  Editar
                </button>
              ) : (
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={saveProfile}
                    className="text-xs font-semibold text-success hover:underline"
                  >
                    Guardar
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingProfile(false)}
                    className="text-xs font-medium text-textMuted hover:text-textMain"
                  >
                    Cancelar
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1">
                <p className="text-xs text-textMuted font-medium">Nombre completo</p>
                {editingProfile ? (
                  <input
                    value={tempProfile.name}
                    onChange={(e) => setTempProfile({ ...tempProfile, name: e.target.value })}
                    className="w-full min-h-[40px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3 py-2 text-sm text-textMain focus:outline-none focus:border-primary"
                  />
                ) : (
                  <p className="text-sm font-medium text-textMain">{store.driver.name}</p>
                )}
              </div>
              <div className="space-y-1">
                <p className="text-xs text-textMuted font-medium">Correo electrónico</p>
                {editingProfile ? (
                  <input
                    type="email"
                    value={tempProfile.email}
                    onChange={(e) => setTempProfile({ ...tempProfile, email: e.target.value })}
                    className="w-full min-h-[40px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3 py-2 text-sm text-textMain focus:outline-none focus:border-primary"
                  />
                ) : (
                  <p className="text-sm font-medium text-textMain truncate">{store.driver.email}</p>
                )}
              </div>
              <div className="space-y-1">
                <p className="text-xs text-textMuted font-medium">Teléfono</p>
                {editingProfile ? (
                  <input
                    value={tempProfile.phone}
                    onChange={(e) => setTempProfile({ ...tempProfile, phone: e.target.value })}
                    className="w-full min-h-[40px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-textMain focus:outline-none focus:border-primary"
                  />
                ) : (
                  <p className="text-sm font-medium font-mono tabular-nums text-textMain">
                    {store.driver.phone}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Business Affiliation */}
          <section className="bg-surface border border-surfaceHighlight rounded-2xl p-6">
            <div className="flex justify-between items-center mb-5 pb-3 border-b border-surfaceHighlight">
              <h3 className="text-base font-semibold text-textMain flex items-center gap-2">
                <Building2 size={18} className="text-primary" />
                <span>Afiliación a negocio</span>
              </h3>
              <div className="flex items-center gap-3">
                {store.driver.businessAffiliation && (
                  <span
                    className={`text-xs font-semibold ${
                      store.driver.businessAffiliation.status === 'active'
                        ? 'text-success'
                        : 'text-amber-400'
                    }`}
                  >
                    {store.driver.businessAffiliation.status === 'active' ? 'Activo' : 'Pendiente'}
                  </span>
                )}
                {!editingBusiness && (
                  <button
                    type="button"
                    onClick={() => setEditingBusiness(true)}
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    {store.driver.businessAffiliation ? 'Cambiar' : 'Afiliarse'}
                  </button>
                )}
              </div>
            </div>

            {editingBusiness ? (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs text-textMuted font-medium block">
                    Seleccionar negocio
                  </label>
                  <select
                    value={tempBusiness.businessName}
                    onChange={(e) =>
                      setTempBusiness({ ...tempBusiness, businessName: e.target.value })
                    }
                    className="w-full min-h-[42px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3 py-2 text-sm text-textMain focus:outline-none focus:border-primary"
                  >
                    <option value="">Selecciona un negocio...</option>
                    {MOCK_BUSINESSES.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>

                {tempBusiness.businessName && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs text-textMuted font-medium block">
                        Correo electrónico del negocio
                      </label>
                      <input
                        type="email"
                        value={tempBusiness.businessEmail}
                        onChange={(e) =>
                          setTempBusiness({ ...tempBusiness, businessEmail: e.target.value })
                        }
                        className="w-full min-h-[42px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3 py-2 text-sm text-textMain focus:outline-none focus:border-primary"
                        placeholder="negocio@ejemplo.com"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs text-textMuted font-medium block">
                        ID del negocio
                      </label>
                      <input
                        value={tempBusiness.businessId}
                        onChange={(e) =>
                          setTempBusiness({ ...tempBusiness, businessId: e.target.value })
                        }
                        className="w-full min-h-[42px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3 py-2 text-sm font-mono text-textMain focus:outline-none focus:border-primary"
                        placeholder="ID-12345"
                      />
                    </div>
                  </div>
                )}

                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={saveBusiness}
                    disabled={
                      !tempBusiness.businessName ||
                      !tempBusiness.businessEmail ||
                      !tempBusiness.businessId
                    }
                    className="flex-1 min-h-[42px] bg-primary hover:bg-primaryHover disabled:opacity-50 text-white rounded-xl text-sm font-semibold transition-colors"
                  >
                    Enviar solicitud
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingBusiness(false)}
                    className="flex-1 min-h-[42px] bg-surfaceElevated hover:bg-surfaceHighlight border border-surfaceHighlight text-textMain rounded-xl text-sm font-medium transition-colors"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : store.driver.businessAffiliation ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-textMain">
                    {store.driver.businessAffiliation.businessName}
                  </p>
                  <p className="text-xs text-textMuted mt-0.5">
                    {store.driver.businessAffiliation.businessEmail}
                  </p>
                </div>
                <div className="text-left sm:text-right">
                  <p className="text-xs text-textMuted">ID del negocio</p>
                  <p className="text-sm font-mono text-textMain">
                    {store.driver.businessAffiliation.businessId}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-textMuted">
                No estás afiliado a ningún negocio actualmente.
              </p>
            )}
          </section>

          {/* Operating Zones Summary */}
          <section className="bg-surface border border-surfaceHighlight rounded-2xl p-6">
            <div className="flex justify-between items-center mb-5 pb-3 border-b border-surfaceHighlight">
              <h3 className="text-base font-semibold text-textMain flex items-center gap-2">
                <Navigation size={18} className="text-primary" />
                <span>Zonas de operación</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowZonesModal(true)}
                className="text-xs font-semibold text-primary hover:underline"
              >
                Configurar
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <p className="text-xs text-textMuted font-medium mb-2">Puntos de recogida</p>
                <p className="text-sm text-textMain leading-relaxed">
                  {store.driver.operatingZones?.pickupMunicipalities.length
                    ? store.driver.operatingZones.pickupMunicipalities.join(' · ')
                    : 'Todos los municipios de Cuba'}
                </p>
              </div>
              <div>
                <p className="text-xs text-textMuted font-medium mb-2">Zonas de entrega</p>
                <p className="text-sm text-textMain leading-relaxed">
                  {store.driver.operatingZones?.deliveryMunicipalities.length
                    ? store.driver.operatingZones.deliveryMunicipalities.join(' · ')
                    : 'Todos los municipios de Cuba'}
                </p>
              </div>
            </div>
            <p className="text-xs text-textMuted mt-4 pt-3 border-t border-surfaceHighlight/60">
              El panel principal filtra automáticamente los pedidos disponibles según esta configuración.
            </p>
          </section>

          {/* Stats Grid */}
          <section className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-surface p-4 rounded-2xl border border-surfaceHighlight">
              <p className="text-textMuted text-xs flex items-center gap-1.5 mb-2">
                <Box size={14} /> Entregas
              </p>
              <p className="text-2xl font-bold font-mono tabular-nums text-textMain">
                {store.driver.totalDeliveries}
              </p>
            </div>
            <div className="bg-surface p-4 rounded-2xl border border-surfaceHighlight">
              <p className="text-textMuted text-xs flex items-center gap-1.5 mb-2">
                <TrendingUp size={14} /> Éxito
              </p>
              <p className="text-2xl font-bold font-mono tabular-nums text-success">
                {store.driver.successRate}%
              </p>
            </div>
            <div className="bg-surface p-4 rounded-2xl border border-surfaceHighlight">
              <p className="text-textMuted text-xs flex items-center gap-1.5 mb-2">
                <Clock size={14} /> Tiempo
              </p>
              <p className="text-2xl font-bold font-mono tabular-nums text-textMain">
                {store.driver.averageTime}
              </p>
            </div>
            <div className="bg-surface p-4 rounded-2xl border border-surfaceHighlight">
              <p className="text-textMuted text-xs flex items-center gap-1.5 mb-2">
                <DollarSign size={14} /> Total
              </p>
              <p className="text-2xl font-bold font-mono tabular-nums text-primary">
                ${store.driver.totalEarned.toFixed(0)}
              </p>
            </div>
          </section>

          {/* Account Actions */}
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => (window.location.hash = '#/login')}
              className="bg-surface hover:bg-surfaceElevated p-4 rounded-2xl flex items-center justify-between group transition-colors border border-surfaceHighlight"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-surfaceElevated border border-surfaceHighlight flex items-center justify-center">
                  <LogOut size={18} className="text-textMuted group-hover:text-primary transition-colors" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-semibold text-textMain group-hover:text-primary transition-colors">
                    Cerrar sesión
                  </p>
                  <p className="text-xs text-textMuted">Salir de tu cuenta</p>
                </div>
              </div>
              <ChevronRight size={18} className="text-textMuted" />
            </button>

            <button
              type="button"
              onClick={() => setShowDeleteModal(true)}
              className="bg-surface hover:bg-red-500/10 border border-surfaceHighlight hover:border-red-500/40 p-4 rounded-2xl flex items-center justify-between group transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-500/15 flex items-center justify-center">
                  <Trash2 size={18} className="text-red-400" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-semibold text-red-400">Eliminar cuenta</p>
                  <p className="text-xs text-red-400/75">Borrar datos permanentemente</p>
                </div>
              </div>
              <ChevronRight size={18} className="text-red-400/60" />
            </button>
          </section>
        </div>
      </div>

      {/* Modals */}
      <OperatingZonesModal
        isOpen={showZonesModal}
        onClose={() => setShowZonesModal(false)}
        currentZones={store.driver.operatingZones}
        onSave={saveZones}
      />

      <ConfirmModal
        isOpen={showDeleteModal}
        title="Eliminar cuenta de conductor"
        message="Esta acción eliminará permanentemente tu perfil, historial de entregas y datos bancarios. ¿Deseas continuar?"
        confirmLabel="Eliminar cuenta"
        confirmVariant="danger"
        onConfirm={() => {
          setShowDeleteModal(false);
          window.location.hash = '#/login';
        }}
        onCancel={() => setShowDeleteModal(false)}
      />
    </PageShell>
  );
};

// 6. Login
const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    window.location.hash = '#/';
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-background">
      <div className="w-full max-w-md bg-surface border border-surfaceHighlight rounded-2xl p-6 sm:p-8 shadow-2xl">
        <div className="text-center mb-8">
          <div className="w-14 h-14 bg-primary/15 border border-primary/30 rounded-2xl mx-auto mb-4 flex items-center justify-center">
            <Bike size={28} className="text-primary" />
          </div>
          <h1 className="text-3xl font-bold text-textMain tracking-tight">
            Merqba <span className="text-primary">Delivery</span>
          </h1>
          <p className="text-textMuted text-sm mt-1">Gestiona tus entregas con facilidad</p>
        </div>

        {notice && (
          <div className="mb-5 px-4 py-3 rounded-xl bg-surfaceElevated border border-surfaceHighlight text-xs text-textMain flex items-center justify-between gap-2">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-textMuted hover:text-textMain">
              <X size={14} />
            </button>
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-5">
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-textMain block">Correo electrónico</label>
            <div className="relative">
              <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-[46px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-4 py-3 text-sm text-textMain placeholder:text-textMuted/60 focus:outline-none focus:border-primary transition-colors"
                placeholder="tu@ejemplo.com"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between items-center">
              <label className="text-sm font-medium text-textMain">Contraseña</label>
              <button
                type="button"
                onClick={() => setNotice('Hemos enviado instrucciones de recuperación si tu correo está registrado.')}
                className="text-xs text-primary hover:underline font-medium"
              >
                ¿Olvidaste tu contraseña?
              </button>
            </div>
            <div className="relative">
              <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full min-h-[46px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-11 py-3 text-sm text-textMain placeholder:text-textMuted/60 focus:outline-none focus:border-primary transition-colors"
                placeholder="••••••••"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label="Mostrar u ocultar contraseña"
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-textMuted hover:text-textMain transition-colors"
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            className="w-full min-h-[46px] bg-primary hover:bg-primaryHover text-white font-semibold rounded-xl transition-colors active:scale-[0.99] text-sm"
          >
            Iniciar sesión
          </button>
        </form>

        <div className="mt-7">
          <div className="relative flex items-center justify-center mb-5">
            <div className="w-full border-t border-surfaceHighlight" />
            <span className="px-3 bg-surface text-textMuted text-xs whitespace-nowrap">O continúa con</span>
            <div className="w-full border-t border-surfaceHighlight" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => (window.location.hash = '#/')}
              className="min-h-[44px] flex items-center justify-center gap-2 bg-surfaceElevated border border-surfaceHighlight rounded-xl py-2.5 text-textMain hover:bg-surfaceHighlight transition-colors text-sm font-medium"
            >
              <span>Google</span>
            </button>
            <button
              type="button"
              onClick={() => (window.location.hash = '#/')}
              className="min-h-[44px] flex items-center justify-center gap-2 bg-surfaceElevated border border-surfaceHighlight rounded-xl py-2.5 text-textMain hover:bg-surfaceHighlight transition-colors text-sm font-medium"
            >
              <span>Apple</span>
            </button>
          </div>
        </div>

        <p className="mt-7 text-center text-textMuted text-sm">
          ¿No tienes cuenta?{' '}
          <button
            type="button"
            onClick={() => (window.location.hash = '#/register')}
            className="text-primary font-semibold hover:underline"
          >
            Regístrate aquí
          </button>
        </p>
      </div>

      <p className="mt-8 text-xs text-textMuted/70">
        © 2026 Merqba Delivery. Todos los derechos reservados.
      </p>
    </div>
  );
};

// 7. Register
const Register = () => {
  const [step, setStep] = useState(1);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [vehicleType, setVehicleType] = useState('');
  const [licensePlate, setLicensePlate] = useState('');
  const [documentFile, setDocumentFile] = useState<File | null>(null);

  const handleNext = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (step === 1) {
      if (password !== confirmPassword) {
        setErrorMsg('Las contraseñas no coinciden.');
        return;
      }
      setStep(2);
    } else {
      setSubmitted(true);
    }
  };

  const handleBack = () => {
    setErrorMsg(null);
    if (step === 2) setStep(1);
    else window.location.hash = '#/login';
  };

  if (submitted) {
    return (
      <div className="min-h-screen bg-background text-textMain flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-surface border border-surfaceHighlight rounded-2xl p-8 text-center">
          <div className="w-14 h-14 rounded-2xl bg-success/15 border border-success/30 text-success flex items-center justify-center mx-auto mb-5">
            <CheckCircle2 size={28} />
          </div>
          <h1 className="text-2xl font-bold text-textMain mb-2">Solicitud enviada</h1>
          <p className="text-sm text-textMuted leading-relaxed mb-6">
            Tu cuenta de conductor está en proceso de verificación. Te notificaremos por correo cuando quede activa.
          </p>
          <button
            type="button"
            onClick={() => (window.location.hash = '#/login')}
            className="w-full min-h-[46px] bg-primary hover:bg-primaryHover text-white font-semibold rounded-xl text-sm transition-colors"
          >
            Volver al inicio de sesión
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-textMain flex flex-col">
      <header className="px-6 py-4 flex items-center gap-4 border-b border-surfaceHighlight bg-surface">
        <button
          type="button"
          onClick={handleBack}
          aria-label="Volver"
          className="min-h-[40px] min-w-[40px] flex items-center justify-center hover:bg-surfaceElevated rounded-xl transition-colors"
        >
          <ArrowLeft size={20} />
        </button>
        <h1 className="text-lg font-bold">Registro de Conductor</h1>
      </header>

      <div className="flex-1 p-6 flex items-center justify-center">
        <div className="w-full max-w-md bg-surface border border-surfaceHighlight rounded-2xl p-6 sm:p-8">
          <div className="mb-7">
            <div className="flex justify-between items-end mb-2.5">
              <div>
                <p className="text-primary text-xs font-semibold mb-1">
                  {step === 1 ? 'Paso 1 de 2' : 'Paso 2 de 2'}
                </p>
                <h2 className="text-2xl font-bold text-textMain">
                  {step === 1 ? 'Información personal' : 'Información del vehículo'}
                </h2>
              </div>
              <span className="text-textMuted text-xs font-mono tabular-nums font-semibold">
                {step === 1 ? '50%' : '100%'}
              </span>
            </div>
            <div className="w-full bg-surfaceElevated rounded-full h-1.5 overflow-hidden">
              <div
                className="bg-primary h-full transition-all duration-300"
                style={{ width: step === 1 ? '50%' : '100%' }}
              />
            </div>
            <p className="mt-3 text-textMuted text-sm leading-relaxed">
              {step === 1
                ? 'Completa tus datos básicos para comenzar tu proceso de activación.'
                : 'Indícanos tu medio de transporte y sube tu documento de identidad.'}
            </p>
          </div>

          {errorMsg && (
            <div className="mb-5 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center gap-2">
              <AlertCircle size={16} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleNext} className="space-y-4">
            {step === 1 ? (
              <>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-textMain block">Nombre completo</label>
                  <div className="relative">
                    <User className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-4 py-2.5 text-sm text-textMain focus:outline-none focus:border-primary transition-colors"
                      placeholder="Ej. Juan Pérez"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-textMain block">Correo electrónico</label>
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-4 py-2.5 text-sm text-textMain focus:outline-none focus:border-primary transition-colors"
                      placeholder="juan@ejemplo.com"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-textMain block">Número de teléfono</label>
                  <div className="relative">
                    <Smartphone className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-4 py-2.5 text-sm font-mono tabular-nums text-textMain focus:outline-none focus:border-primary transition-colors"
                      placeholder="+53 5000 0000"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-textMain block">Contraseña</label>
                  <div className="relative">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-11 py-2.5 text-sm text-textMain focus:outline-none focus:border-primary transition-colors"
                      placeholder="••••••••"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label="Mostrar contraseña"
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-textMuted hover:text-textMain"
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-textMain block">Confirmar contraseña</label>
                  <div className="relative">
                    <RotateCcw className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-11 py-2.5 text-sm text-textMain focus:outline-none focus:border-primary transition-colors"
                      placeholder="••••••••"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      aria-label="Mostrar confirmación de contraseña"
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-textMuted hover:text-textMain"
                    >
                      {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-textMuted block">Tipo de vehículo</label>
                  <select
                    required
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value)}
                    className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3.5 py-2.5 text-sm text-textMain focus:outline-none focus:border-primary transition-colors"
                  >
                    <option value="" disabled>
                      Selecciona tu vehículo
                    </option>
                    <option value="bike">Bicicleta / Scooter eléctrico</option>
                    <option value="motorcycle">Motocicleta</option>
                    <option value="car">Automóvil</option>
                    <option value="truck">Camioneta / Furgoneta</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-textMuted block">Número de matrícula</label>
                  <input
                    type="text"
                    required
                    value={licensePlate}
                    onChange={(e) => setLicensePlate(e.target.value)}
                    className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3.5 py-2.5 text-sm font-mono text-textMain focus:outline-none focus:border-primary transition-colors"
                    placeholder="P-123456"
                  />
                </div>

                <div className="space-y-3 pt-2">
                  <div className="flex items-center gap-2 text-primary">
                    <CheckCircle2 size={18} />
                    <h3 className="text-sm font-semibold">Verificación de documento</h3>
                  </div>
                  <p className="text-textMuted text-xs">
                    Sube una foto legible de tu licencia de conducción o carné de identidad.
                  </p>

                  <div className="relative group">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => setDocumentFile(e.target.files?.[0] || null)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                    />
                    <div className="border-2 border-dashed border-primary/40 rounded-2xl p-8 flex flex-col items-center justify-center bg-primary/5 group-hover:bg-primary/10 transition-colors">
                      <div className="w-12 h-12 bg-surfaceElevated border border-surfaceHighlight rounded-xl flex items-center justify-center mb-3 text-primary">
                        <Camera size={24} />
                      </div>
                      <p className="text-textMain text-sm font-semibold mb-1">Haz clic para subir foto</p>
                      <p className="text-textMuted text-xs">JPG o PNG hasta 5 MB</p>
                      {documentFile && (
                        <p className="mt-3 text-success text-xs font-medium flex items-center gap-1.5">
                          <CheckCircle2 size={14} /> {documentFile.name}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}

            <div className="pt-3">
              <button
                type="submit"
                className="w-full min-h-[46px] bg-primary hover:bg-primaryHover text-white font-semibold rounded-xl transition-colors active:scale-[0.99] flex items-center justify-center gap-2 text-sm"
              >
                <span>{step === 1 ? 'Siguiente' : 'Finalizar registro'}</span>
                <ChevronRight size={18} />
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

// --- Layout Shell ---
const Layout = ({
  children,
  store,
}: {
  children?: React.ReactNode;
  store: ReturnType<typeof useAppStore>;
}) => {
  const location = useLocation();
  const currentPath = location.pathname === '/' ? 'dashboard' : location.pathname.substring(1);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const handleNav = (tab: string) => {
    window.location.hash = `#/${tab === 'dashboard' ? '' : tab}`;
    setSidebarOpen(false);
  };

  return (
    <div className="flex h-screen bg-background text-textMain overflow-hidden font-sans">
      {/* Desktop Sidebar (lg+) */}
      <Sidebar
        currentTab={currentPath}
        onTabChange={handleNav}
        pendingCount={store.activeOrders.length}
        balance={store.driver.balance}
        onLogout={() => {
          setSidebarOpen(false);
          window.location.hash = '#/login';
        }}
        className="hidden lg:flex shrink-0 w-72"
      />

      {/* Tablet Drawer Sidebar */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/60 z-40 lg:hidden backdrop-blur-sm transition-opacity"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <div
        className={`fixed inset-y-0 left-0 z-50 w-72 transform transition-transform duration-200 ease-out lg:hidden ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <Sidebar
          currentTab={currentPath}
          onTabChange={handleNav}
          pendingCount={store.activeOrders.length}
          balance={store.driver.balance}
          onLogout={() => {
            setSidebarOpen(false);
            window.location.hash = '#/login';
          }}
          className="flex h-full shadow-2xl"
        />
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Cerrar menú"
          className="absolute top-4 right-4 text-textMuted hover:text-textMain p-2"
        >
          <X size={20} />
        </button>
      </div>

      <main className="flex-1 relative h-full overflow-y-auto bg-background scroll-smooth">
        {/* Tablet Top Header (md to lg) */}
        <div className="hidden md:flex lg:hidden items-center justify-between px-6 py-3.5 bg-surface/90 backdrop-blur-md border-b border-surfaceHighlight sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Abrir menú"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center hover:bg-surfaceElevated rounded-xl text-textMain transition-colors"
            >
              <Menu size={22} />
            </button>
            <span className="font-bold text-lg text-textMain whitespace-nowrap">
              Merqba <span className="text-primary">Delivery</span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleNav('profile')}
            className="flex items-center gap-2.5 text-sm font-medium text-textMain"
          >
            <DriverAvatar src={store.driver.avatar} name={store.driver.name} sizeClass="w-8 h-8" />
            <span>{store.driver.name.split(' ')[0]}</span>
          </button>
        </div>

        {/* Main Content */}
        <div className="min-h-full w-full">{children}</div>

        {/* Toast Notification */}
        {store.toast && (
          <div className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-[90] max-w-sm bg-surfaceElevated border border-surfaceHighlight text-textMain px-4 py-3 rounded-xl shadow-2xl flex items-center justify-between gap-3">
            <span className="text-sm font-medium">{store.toast.message}</span>
            <button
              type="button"
              onClick={store.clearToast}
              aria-label="Cerrar aviso"
              className="text-textMuted hover:text-textMain shrink-0"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Mobile Bottom Nav (< md) */}
        <BottomNav
          currentTab={currentPath}
          onTabChange={handleNav}
          pendingCount={store.activeOrders.length}
        />
      </main>
    </div>
  );
};

export default function App() {
  const store = useAppStore();

  return (
    <Router>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route
          path="/"
          element={
            <Layout store={store}>
              <Dashboard store={store} />
            </Layout>
          }
        />
        <Route
          path="/my-orders"
          element={
            <Layout store={store}>
              <MyOrders store={store} />
            </Layout>
          }
        />
        <Route
          path="/history"
          element={
            <Layout store={store}>
              <History store={store} />
            </Layout>
          }
        />
        <Route
          path="/earnings"
          element={
            <Layout store={store}>
              <Earnings store={store} />
            </Layout>
          }
        />
        <Route
          path="/profile"
          element={
            <Layout store={store}>
              <Profile store={store} />
            </Layout>
          }
        />
      </Routes>
    </Router>
  );
}