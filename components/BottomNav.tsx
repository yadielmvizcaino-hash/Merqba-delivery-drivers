import React from 'react';
import { Home, Package, History, Wallet, User } from 'lucide-react';

interface BottomNavProps {
  currentTab: string;
  onTabChange: (tab: string) => void;
  pendingCount?: number;
}

export const BottomNav: React.FC<BottomNavProps> = ({ currentTab, onTabChange, pendingCount = 0 }) => {
  const navItems = [
    { id: 'dashboard', icon: Home, label: 'Inicio' },
    { id: 'my-orders', icon: Package, label: 'Pedidos' },
    { id: 'history', icon: History, label: 'Historial' },
    { id: 'earnings', icon: Wallet, label: 'Pagos' },
    { id: 'profile', icon: User, label: 'Perfil' },
  ];

  return (
    <nav
      aria-label="Navegación principal"
      className="md:hidden fixed bottom-0 left-0 right-0 bg-black/95 backdrop-blur-md border-t border-surfaceHighlight z-50"
    >
      <div className="grid grid-cols-5 items-center h-16 px-1">
        {navItems.map((item) => {
          const isActive = currentTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onTabChange(item.id)}
              className={`flex flex-col items-center justify-center min-h-[44px] h-full gap-1 transition-colors duration-150 relative whitespace-nowrap ${
                isActive ? 'text-primary' : 'text-textMuted hover:text-textMain'
              }`}
            >
              <div className="relative">
                <item.icon size={20} strokeWidth={isActive ? 2.25 : 1.75} />
                {item.id === 'my-orders' && pendingCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 bg-primary text-onPrimary text-[10px] font-mono font-bold tabular-nums rounded-md flex items-center justify-center">
                    {pendingCount}
                  </span>
                )}
              </div>
              <span className={`text-[11px] leading-none ${isActive ? 'font-semibold' : 'font-medium'}`}>
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};