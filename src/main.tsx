import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Terjadi gangguan tampilan aplikasi.',
    };
  }

  componentDidCatch(error: Error) {
    try {
      console.error('[VIDCOMM ErrorBoundary]:', error);
    } catch {
      // Hindari exception sekunder
    }
  }

  handleReload = () => {
    try {
      window.location.reload();
    } catch {
      this.setState({ hasError: false, errorMessage: '' });
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100dvh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#0f172a',
            color: '#e0f2fe',
            padding: '24px',
            fontFamily: 'system-ui, -apple-system, sans-serif',
          }}
        >
          <div
            style={{
              maxWidth: '380px',
              width: '100%',
              backgroundColor: '#1e293b',
              border: '1px solid rgba(56, 189, 248, 0.45)',
              borderRadius: '16px',
              padding: '24px',
              textAlign: 'center',
            }}
          >
            <h2
              style={{
                margin: '0 0 8px',
                color: '#7dd3fc',
                fontSize: '16px',
                letterSpacing: '0.06em',
                fontWeight: 700,
              }}
            >
              TACTICAL VIDCOMM DISKOMLEKAU
            </h2>
            <p
              style={{
                margin: '0 0 16px',
                color: '#cbd5e1',
                fontSize: '13px',
                lineHeight: 1.5,
              }}
            >
              Aplikasi mengalami kendala sementara namun tetap aman dibuka kembali.
            </p>
            {this.state.errorMessage && (
              <p
                style={{
                  margin: '0 0 16px',
                  color: '#fca5a5',
                  fontSize: '11px',
                  fontFamily: 'monospace',
                  wordBreak: 'break-word',
                }}
              >
                {this.state.errorMessage}
              </p>
            )}
            <button
              type="button"
              onClick={this.handleReload}
              style={{
                width: '100%',
                backgroundColor: '#38bdf8',
                color: '#0f172a',
                border: 'none',
                borderRadius: '10px',
                padding: '12px 18px',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              MUAT ULANG APLIKASI
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  );
}
