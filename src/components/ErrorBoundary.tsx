import React from 'react';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'Ha ocurrido un error inesperado.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('App ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#090e17] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#111927] border border-[#223047] p-6 space-y-4">
            <h1 className="font-display text-2xl font-bold tracking-tight text-white">
              Se ha producido un error de sincronización
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Tus datos locales siguen a salvo. Puedes recargar la aplicación para continuar.
            </p>
            <pre className="text-xs font-mono bg-[#090e17] border border-[#223047] rounded-xl p-3 overflow-x-auto text-rose-300 max-h-40">
              {this.state.errorMessage}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[44px] rounded-xl bg-sky-400 text-slate-950 font-semibold text-sm hover:bg-sky-300 transition-colors"
            >
              Recargar aplicación
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
