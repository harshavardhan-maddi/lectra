import React, { useEffect, useMemo } from 'react';
import { FileText, X } from 'lucide-react';

/**
 * Full-screen "success" celebration shown right after an application is submitted
 * (like an order-placed / payment-done screen). Animated tick, ripple + confetti.
 *
 * Props:
 *  - open:        boolean
 *  - title:       headline (default "Application Submitted!")
 *  - subtitle:    smaller line under the headline (e.g. "Forwarded to HOD for approval")
 *  - refId:       reference id to display
 *  - details:     [{ label, value }] rows shown in a summary card
 *  - onViewSlip:  optional; when given a "View Slip" primary button is shown
 *  - onClose:     called by "Done" / close
 */
const CONFETTI_COLORS = ['#10b981', '#6366f1', '#f59e0b', '#ec4899', '#06b6d4', '#84cc16'];

const SubmissionSuccess = ({
  open,
  title = 'Application Submitted!',
  subtitle,
  refId,
  details = [],
  onViewSlip,
  onClose,
}) => {
  // Haptic feedback on supported phones, and close on Escape
  useEffect(() => {
    if (!open) return undefined;
    try { navigator.vibrate?.([40, 60, 80]); } catch { /* ignore */ }
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  const confetti = useMemo(
    () => Array.from({ length: 28 }, (_, i) => {
      const angle = (i / 28) * Math.PI * 2;
      const dist = 110 + Math.random() * 90;
      return {
        dx: Math.cos(angle) * dist,
        dy: Math.sin(angle) * dist,
        rot: Math.random() * 540 - 270,
        delay: 0.55 + Math.random() * 0.15,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        round: i % 3 === 0,
      };
    }),
    // regenerate each time it opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open]
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-gradient-to-b from-emerald-50 via-white to-white dark:from-emerald-950/60 dark:via-slate-950 dark:to-slate-950 ss-fade print:hidden" role="dialog" aria-modal="true" aria-label={title} style={{ height: '100dvh' }}>
      <style>{`
        .ss-fade { animation: ssFade .25s ease-out both; }
        @keyframes ssFade { from { opacity: 0 } to { opacity: 1 } }
        .ss-circle-bg { animation: ssScale .45s cubic-bezier(.2,1.5,.4,1) .05s both; transform-origin: center; }
        @keyframes ssScale { from { transform: scale(0) } to { transform: scale(1) } }
        .ss-circle { stroke-dasharray: 302; stroke-dashoffset: 302; animation: ssDraw .55s ease-out .15s forwards; }
        .ss-check { stroke-dasharray: 80; stroke-dashoffset: 80; animation: ssDraw .35s ease-out .6s forwards; }
        @keyframes ssDraw { to { stroke-dashoffset: 0 } }
        .ss-ripple { animation: ssRipple 1.6s ease-out .6s infinite; }
        .ss-ripple.r2 { animation-delay: 1.1s; }
        @keyframes ssRipple { 0% { transform: scale(1); opacity: .45 } 100% { transform: scale(2.1); opacity: 0 } }
        .ss-confetti { animation: ssBurst 1.1s cubic-bezier(.1,.8,.3,1) both; }
        @keyframes ssBurst {
          0% { transform: translate(0,0) rotate(0) scale(.4); opacity: 0 }
          15% { opacity: 1 }
          100% { transform: translate(var(--dx), calc(var(--dy) + 60px)) rotate(var(--rot)) scale(1); opacity: 0 }
        }
        .ss-up { animation: ssUp .45s ease-out both; }
        @keyframes ssUp { from { opacity: 0; transform: translateY(12px) } to { opacity: 1; transform: none } }
        @media (prefers-reduced-motion: reduce) {
          .ss-circle-bg, .ss-up, .ss-fade { animation: none }
          .ss-circle, .ss-check { animation: none; stroke-dashoffset: 0 }
          .ss-ripple, .ss-confetti { display: none }
        }
      `}</style>

      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="absolute top-4 right-4 z-10 p-2 rounded-full text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-900/5 dark:hover:bg-white/10 cursor-pointer"
        style={{ top: 'max(1rem, env(safe-area-inset-top))' }}
      >
        <X size={22} />
      </button>

      {/* Main content — centred in the remaining space, scrolls if the screen is short */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden flex flex-col items-center justify-center px-6 pt-16 pb-6 text-center">
        <div className="w-full max-w-md">

        {/* Animated tick */}
        <div className="relative mx-auto w-32 h-32 sm:w-36 sm:h-36 mb-8">
          <span className="ss-ripple absolute inset-0 rounded-full bg-emerald-500/30" />
          <span className="ss-ripple r2 absolute inset-0 rounded-full bg-emerald-500/20" />
          {confetti.map((c, i) => (
            <span
              key={i}
              className="ss-confetti absolute left-1/2 top-1/2 -ml-1 -mt-1"
              style={{
                width: c.round ? 8 : 6,
                height: c.round ? 8 : 12,
                borderRadius: c.round ? '50%' : 2,
                background: c.color,
                animationDelay: `${c.delay}s`,
                '--dx': `${c.dx}px`,
                '--dy': `${c.dy}px`,
                '--rot': `${c.rot}deg`,
              }}
            />
          ))}
          <svg viewBox="0 0 112 112" className="relative w-full h-full">
            <circle className="ss-circle-bg" cx="56" cy="56" r="48" fill="#10b981" />
            <circle className="ss-circle" cx="56" cy="56" r="48" fill="none" stroke="#059669" strokeWidth="6" strokeLinecap="round" transform="rotate(-90 56 56)" />
            <path className="ss-check" d="M34 58 L50 73 L79 42" fill="none" stroke="#fff" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>

        <h2 className="ss-up text-3xl sm:text-4xl font-black text-slate-900 dark:text-white" style={{ animationDelay: '.75s' }}>
          {title}
        </h2>
        {subtitle && (
          <p className="ss-up mt-2 text-sm sm:text-base text-slate-500 dark:text-slate-400" style={{ animationDelay: '.85s' }}>
            {subtitle}
          </p>
        )}

        {refId && (
          <div className="ss-up mt-5 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-xs" style={{ animationDelay: '.95s' }}>
            <span className="text-slate-500 dark:text-slate-400 font-bold">Ref ID</span>
            <span className="font-mono font-black text-emerald-700 dark:text-emerald-400">{refId}</span>
          </div>
        )}

        {details.length > 0 && (
          <div className="ss-up mt-6 p-4 rounded-2xl bg-white/80 dark:bg-slate-900/70 shadow-sm border border-slate-200 dark:border-slate-800 text-left text-sm space-y-2" style={{ animationDelay: '1.05s' }}>
            {details.filter(d => d && d.value).map((d) => (
              <div key={d.label} className="flex justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-400 font-bold shrink-0">{d.label}</span>
                <span className="font-semibold text-slate-800 dark:text-slate-200 text-right break-words">{d.value}</span>
              </div>
            ))}
          </div>
        )}

        </div>
      </div>

      {/* Bottom action bar */}
      <div className="shrink-0 px-6 pt-3 border-t border-slate-200/70 dark:border-slate-800/70 bg-white/90 dark:bg-slate-950/90 backdrop-blur" style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}>
        <div className="ss-up w-full max-w-md mx-auto flex flex-col gap-2.5" style={{ animationDelay: '1.15s' }}>
          {onViewSlip && (
            <button
              type="button"
              onClick={onViewSlip}
              className="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-[.98] text-white text-sm font-black flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/25 transition-all cursor-pointer"
            >
              <FileText size={16} />
              View Slip
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className={`w-full py-3.5 rounded-2xl text-sm font-bold transition-all cursor-pointer active:scale-[.98] ${
              onViewSlip
                ? 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg shadow-emerald-600/25'
            }`}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

export default SubmissionSuccess;
