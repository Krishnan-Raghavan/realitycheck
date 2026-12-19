import type { CSSProperties } from 'react';

const pageStyle: CSSProperties = {
  fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  color: '#111827',
  backgroundColor: '#f9fafb',
  minHeight: '100vh',
  margin: 0,
  padding: '1.5rem',
};

const headerStyle: CSSProperties = {
  maxWidth: '1120px',
  margin: '0 auto',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '1rem',
  borderBottom: '1px solid #e5e7eb',
  paddingBottom: '1rem',
};

const badgeStyle: CSSProperties = {
  display: 'inline-block',
  padding: '0.25rem 0.75rem',
  borderRadius: '9999px',
  backgroundColor: '#fef3c7',
  color: '#92400e',
  border: '1px solid #f59e0b',
  fontSize: '0.875rem',
  fontWeight: 600,
};

const mainStyle: CSSProperties = {
  maxWidth: '1120px',
  margin: '2rem auto 0',
};

export function App() {
  return (
    <div style={pageStyle}>
      <header style={headerStyle}>
        <h1 style={{ margin: 0, fontSize: '1.5rem' }}>RealityCheck</h1>
        <span style={badgeStyle}>Synthetic data only</span>
      </header>
      <main style={mainStyle}>
        <p style={{ margin: 0, color: '#374151' }}>
          Personal financial decision simulator bootstrap is running.
        </p>
      </main>
    </div>
  );
}
