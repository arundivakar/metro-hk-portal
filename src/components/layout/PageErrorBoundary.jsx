import React from 'react';
import Button from '../ui/Button';

/** Shown instead of a blank screen when a page cannot be downloaded or fails to open */
export default class PageErrorBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error('Page failed to open:', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 'var(--space-4)', padding: 'var(--space-6)', textAlign: 'center' }}>
        <h1 style={{ fontSize: 'var(--font-size-xl)' }}>This page could not be opened</h1>
        <p style={{ color: 'var(--color-gray-600)' }}>Check your internet connection, then refresh.</p>
        <Button variant="primary" onClick={() => window.location.reload()}>Refresh</Button>
      </div>
    );
  }
}
