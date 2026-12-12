import React from 'react';
import { Home, Package, History, Wallet, User, LogOut } from 'lucide-react';

interface SidebarProps {
  currentTab: string;
  onTabChange: (tab: string) => void;
  pendingCount?: number;
  balance?: number;
  onLogout?: () => void;
  className?: string;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  onTabChange,
  pendingCount = 0,
  balance = 0,
  onLogout,
  className = '',
}) => {
  const navItems = [
    { id: 'dashboard', icon: Home, label: 'Disponibles' },
    { id: 'my-orders', icon: Package, label: 'Mis Pedidos' },
    { id: 'history', icon: History, label: 'Historial' },
    { id: 'earnings', icon: Wallet, label: 'Pagos' },
    { id: 'profile', icon: User, label: 'Perfil' },
  ];

  const handleSignOut = () => {
    if (onLogout) {
      onLogout();
    } else {
      window.location.hash = '#/login';
    }
  };

  return (
    <aside className={`w-72 bg-surface border-r border-surfaceHighlight flex-col h-full select-none ${className}`}>
      {/* Brand */}
      <div className="px-5 py-5 flex items-center justify-between gap-2 border-b border-surfaceHighlight bg-black">
        <img
          src="/assets/aistudio/merqba_logo_HD_fe5c172d.png"
          alt="Merqba"
          referrerPolicy="no-referrer"
          className="h-9 w-auto object-contain rounded-lg"
        />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-brandAmber whitespace-nowrap shrink-0">
          Drivers
        </span>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-4 py-6 space-y-1.5 overflow-y-auto">
        {navItems.map((item) => {
          const isActive = currentTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onTabChange(item.id)}
              className={`w-full min-h-[44px] flex items-center justify-between px-4 py-2.5 rounded-xl text-sm transition-colors duration-150 whitespace-nowrap shrink-0 ${
                isActive
                  ? 'bg-gradient-to-r from-primary to-brandAmber text-onPrimary font-semibold'
                  : 'text-textMuted hover:bg-surfaceElevated hover:text-textMain font-medium'
              }`}
            >
              <span className="flex items-center gap-3">
                <item.icon size={18} strokeWidth={isActive ? 2.25 : 1.75} />
                <span>{item.label}</span>
              </span>

              {item.id === 'my-orders' && pendingCount > 0 && (
                <span
                  className={`font-mono tabular-nums text-xs font-semibold px-1.5 py-0.5 rounded-md ${
                    isActive ? 'bg-black/20 text-onPrimary' : 'bg-primary/15 text-primary'
                  }`}
                >
                  {pendingCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Balance & Sign Out */}
      <div className="p-4 border-t border-surfaceHighlight space-y-3">
        <button
          onClick={() => onTabChange('earnings')}
          className="w-full text-left bg-surfaceElevated hover:bg-surfaceHighlight/70 border border-surfaceHighlight rounded-xl p-4 transition-colors duration-150"
        >
          <p className="text-xs text-textMuted mb-1">Balance disponible</p>
          <p className="text-xl font-bold font-mono tabular-nums text-textMain">
            ${balance.toFixed(2)} <span className="text-xs font-sans font-medium text-textMuted">USD</span>
          </p>
        </button>

        <button
          onClick={handleSignOut}
          className="w-full min-h-[44px] flex items-center gap-3 px-4 py-2.5 text-sm font-medium text-textMuted hover:text-red-400 hover:bg-red-500/10 rounded-xl transition-colors duration-150 whitespace-nowrap"
        >
          <LogOut size={18} />
          <span>Cerrar Sesión</span>
        </button>
      </div>
    </aside>
  );
};