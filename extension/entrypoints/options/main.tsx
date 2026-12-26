import { createRoot } from 'react-dom/client';
import { OptionsApp } from './OptionsApp';
import { loadEngineBase } from '../../src/engines/engine-base';
import { watchUncaughtProblems } from '../../src/problems/report-problem';

// 82gr: OptionsApp reads isApiConfigured() on first render, which depends on
// the persisted engineBase flag — load it first (never rejects).
watchUncaughtProblems('options.uncaught');
void loadEngineBase().then(() => {
  createRoot(document.getElementById('root')!).render(<OptionsApp />);
});
