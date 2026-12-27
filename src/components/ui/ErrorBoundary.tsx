import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || '예상치 못한 화면 오류가 발생했습니다.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[BEATVERSE ErrorBoundary]', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0B0B12] p-6 text-[#F5F5FA]">
        <div className="w-full max-w-md space-y-4 rounded-3xl border border-[#FF4F7D]/40 bg-[#151521] p-7 text-center shadow-2xl">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FF4F7D]/15 text-[#FF4F7D]">
            <AlertTriangle className="h-7 w-7" />
          </div>
          <h1 className="text-lg font-extrabold">화면 표시 중 오류가 발생했습니다</h1>
          <p className="text-xs leading-relaxed text-[#9898b5]">
            오픈 베타 테스트 중 일시적인 렌더링 문제가 발생했습니다. 아래 버튼으로 페이지를
            새로고침해 주세요.
          </p>
          <p className="rounded-xl bg-black/35 p-2.5 font-mono text-[11px] text-[#FF88A8]">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="bv-gradient-bg inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white"
          >
            <RotateCcw className="h-4 w-4" /> 페이지 새로고침
          </button>
        </div>
      </div>
    );
  }
}
