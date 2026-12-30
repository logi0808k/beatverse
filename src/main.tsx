import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'framer-motion';
import { AiGenerationProvider } from './contexts/AiGenerationContext';
import { AuthProvider } from './contexts/AuthContext';
import { SettingsProvider } from './contexts/SettingsContext';
import { ToastProvider } from './contexts/ToastContext';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { installGlobalAudioUnlockListeners } from './lib/audioSynth';
import { syncDocumentDeviceAttr } from './lib/device';
import App from './App';
import './styles/index.css';

syncDocumentDeviceAttr();
installGlobalAudioUnlockListeners();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <ToastProvider>
          <SettingsProvider>
            <AuthProvider>
              <AiGenerationProvider>
                <App />
              </AiGenerationProvider>
            </AuthProvider>
          </SettingsProvider>
        </ToastProvider>
      </MotionConfig>
    </ErrorBoundary>
  </StrictMode>
);
