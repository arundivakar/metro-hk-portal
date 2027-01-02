import React, { useState } from 'react';
import Sidebar from './Sidebar';
import TopBar from './TopBar';
import PageBanner from './PageBanner';

/**
 * Main app shell layout: sidebar, top bar, page banner and content
 */
export default function Layout({ title, subtitle, actions, onChangeStation, children }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar_collapsed') === 'true');

  // The same button opens the menu on phones and narrows it on larger screens
  const handleMenuClick = () => {
    if (window.matchMedia('(max-width: 768px)').matches) {
      setMobileOpen(true);
      return;
    }
    localStorage.setItem('sidebar_collapsed', String(!collapsed));
    setCollapsed(!collapsed);
  };

  return (
    <div className="app-shell">
      <Sidebar collapsed={collapsed} mobileOpen={mobileOpen} setMobileOpen={setMobileOpen} />
      <div className="main-wrapper">
        <TopBar onChangeStation={onChangeStation} onMenuClick={handleMenuClick} />
        <main className="main-content animate-fade-in">
          {title && <PageBanner title={title} subtitle={subtitle} actions={actions} />}
          {children}
        </main>
      </div>
    </div>
  );
}
