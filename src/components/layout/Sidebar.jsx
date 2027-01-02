import React from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Package, PackagePlus, TrendingDown,
  ClipboardList, CheckSquare, Boxes, BarChart2,
  LogOut, Database, Warehouse, GitMerge, ClipboardCheck, ShieldCheck,
} from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { useStationStore } from '../../store/stationStore';
import { NAV_ITEMS, ROLES } from '../../lib/constants';

const ICON_MAP = {
  LayoutDashboard, Package, PackagePlus, TrendingDown,
  ClipboardList, CheckSquare, Boxes, BarChart2, Database, Warehouse, GitMerge, ClipboardCheck, ShieldCheck,
};

export default function Sidebar({ collapsed, mobileOpen, setMobileOpen }) {
  const { role, logout } = useAuthStore();
  const { selectedStation, clearStation } = useStationStore();
  const navigate = useNavigate();

  const baseNavItems = NAV_ITEMS[role] ?? [];
  // Inject MUTT-only nav item: Depot Transfer
  const navItems = (role === ROLES.SC && selectedStation?.code === 'MUTT')
    ? [
        ...baseNavItems.slice(0, 3), // Dashboard, Inventory, Stock Received
        { path: '/depot-transfer', label: 'Depot Transfer', icon: 'Warehouse' },
        ...baseNavItems.slice(3),    // rest: Consumption Log, Requests, Approvals…
      ]
    : baseNavItems;

  const handleLogout = async () => {
    clearStation();
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <>
      {mobileOpen && (
        <div className="mobile-overlay active" onClick={() => setMobileOpen(false)} />
      )}
      <aside
        className={`sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}
        aria-label="Main sidebar"
      >
        {/* Brand */}
        <div className="sidebar-brand">
          <div className="sidebar-brand-icon">
            <img
              src="/kmrl_logo.png"
              alt="KMRL Logo"
            />
          </div>
          {!collapsed && (
            <div className="sidebar-brand-text">
              <div className="sidebar-brand-title">Metro HK Portal</div>
              <div className="sidebar-brand-sub">Housekeeping &amp; Inventory</div>
            </div>
          )}
        </div>

        {/* Navigation */}
        <nav className="sidebar-nav" aria-label="Main navigation">
          {navItems.map((item) => {
            const IconComponent = ICON_MAP[item.icon];
            return (
              <NavLink
                key={item.path}
                to={item.path}
                className={({ isActive }) =>
                  `sidebar-nav-item${isActive ? ' active' : ''}`
                }
                title={collapsed ? item.label : undefined}
                onClick={() => setMobileOpen(false)}
              >
                <span className="sidebar-nav-icon">
                  {IconComponent && <IconComponent size={18} />}
                </span>
                {!collapsed && (
                  <span className="sidebar-nav-text">{item.label}</span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <button className="sidebar-nav-item" onClick={handleLogout} title={collapsed ? 'Log out' : undefined} aria-label="Log out">
            <span className="sidebar-nav-icon"><LogOut size={18} /></span>
            {!collapsed && <span className="sidebar-nav-text">Log out</span>}
          </button>
        </div>
      </aside>
    </>
  );
}
