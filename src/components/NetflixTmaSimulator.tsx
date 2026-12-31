import React, { useState, useEffect, useRef, useCallback } from 'react';
import { animate, useMotionValue, useSpring } from 'motion/react';
import {
  RotateCcw,
  Monitor,
  Smartphone,
  Tv,
  ShieldCheck,
  UserCheck,
  Globe,
  Loader2,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { ConsoleLogEntry, WorkerEnvVar, WorkerRequestData } from '../types/worker';
import { executeWorkerSandbox, SimulatedKVNamespace } from '../utils/workerSandbox';

interface NetflixTmaSimulatorProps {
  workerCode: string;
  isWorkerLoading?: boolean;
  workerLoadError?: string | null;
  onRetryLoadWorker?: () => void;
  envVars: WorkerEnvVar[];
  kvNamespace: SimulatedKVNamespace;
  onAppendLogs?: (logs: ConsoleLogEntry[]) => void;
}

type ViewportPreset = 'full' | 'tv' | 'mobile';
type AuthPersona = 'admin_vip' | 'standard_user' | 'external_guest';

export interface UseSwipeableOptions {
  onSwipedUp?: (deltaY: number, velocityY: number) => void;
  onSwipedDown?: (deltaY: number, velocityY: number) => void;
  onSwipedLeft?: (deltaX: number) => void;
  onSwipedRight?: (deltaX: number) => void;
  onSwipingVertical?: (deltaY: number, velocityY: number) => void;
  onBounceLockSnap?: (direction: 'up' | 'down', velocityY: number) => void;
  onSwipeReset?: () => void;
  minDistance?: number;
  minVelocity?: number;
  bounceLockVelocity?: number;
  bounceLockMinDistance?: number;
  bounceLockCooldownMs?: number;
  trackMouse?: boolean;
}

export function triggerHapticFeedback(pattern: number | number[] = 10): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore vibration errors on unsupported desktop browsers
  }
}

export function useSwipeable(
  iframeRef: React.RefObject<HTMLIFrameElement | null>,
  srcDocDependency: string,
  options: UseSwipeableOptions
) {
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  // Framer Motion physics model for smooth rubber-band resistance at the Hero Slider boundary
  const rawDragY = useMotionValue(0);
  const smoothRubberY = useSpring(rawDragY, {
    stiffness: 380,
    damping: 34,
    mass: 0.65,
  });

  useEffect(() => {
    const unsubscribe = smoothRubberY.on('change', (latest) => {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) return;
      const rounded = Math.round(latest);
      const stageWrap = doc.getElementById('heroStageWrapEl');
      if (stageWrap) {
        stageWrap.style.setProperty('--hero-rubber-y', `${rounded < 0 ? rounded : 0}px`);
      }
      const catalogSec = doc.querySelector('#heroBannerSlot + .section') as HTMLElement | null;
      if (catalogSec) {
        catalogSec.style.setProperty('--catalog-rubber-y', `${rounded > 0 ? rounded : 0}px`);
      }
    });
    return () => unsubscribe();
  }, [iframeRef, smoothRubberY]);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;

    let cleanupDocListeners: (() => void) | null = null;

    const attachToIframeDoc = () => {
      if (cleanupDocListeners) {
        cleanupDocListeners();
        cleanupDocListeners = null;
      }
      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!doc) return;

      let startX = 0;
      let startY = 0;
      let startTime = 0;
      let lastY = 0;
      let lastTime = 0;
      let velocityY = 0;
      let isTracking = false;
      let startedInHero = false;
      let bounceLockUntil = 0;

      const cancelAndZeroRubberBand = () => {
        rawDragY.stop();
        rawDragY.jump(0);
        smoothRubberY.jump(0);
        const stageWrap = doc.getElementById('heroStageWrapEl');
        if (stageWrap) {
          stageWrap.style.setProperty('--hero-rubber-y', '0px');
          stageWrap.style.setProperty('--hero-scroll-fade', '0');
        }
        const catalogSec = doc.querySelector('#heroBannerSlot + .section') as HTMLElement | null;
        if (catalogSec) {
          catalogSec.style.setProperty('--catalog-rubber-y', '0px');
          catalogSec.classList.remove('is-rubber-dragging');
        }
      };

      const asDomElement = (target: EventTarget | null): Element | null => {
        if (!target || typeof target !== 'object') return null;
        const cand = target as Element;
        if (typeof cand.closest === 'function') return cand;
        const parent = (target as Node).parentElement;
        if (parent && typeof parent.closest === 'function') return parent;
        return null;
      };

      const isTargetInsideHero = (target: EventTarget | null): boolean => {
        const el = asDomElement(target);
        if (!el) return false;
        if (
          el.closest(
            'button, a, input, select, textarea, .expandable-desc-box, [data-drag-handle], .admin-drag-handle, #floatingImportStatusWidget, #adminJsonImportPanelBox, .detail-cinema-player-dock, .hero-cinema-player-dock'
          )
        ) {
          return false;
        }
        if (el.closest('.hero, #heroStageWrapEl, #heroBannerSlot')) return true;
        const win = iframe.contentWindow;
        const isAtCatalogTop =
          Boolean(doc.body?.classList.contains('hero-scrolled-past')) &&
          (win?.scrollY || win?.pageYOffset || 0) <= 8;
        return isAtCatalogTop && Boolean(el.closest('.section, main, #app, #appRoot'));
      };

      const onPointerDown = (ev: PointerEvent) => {
        // Touch events are handled natively by onHeroTouchStart/Move/End inside the worker document
        // so that mouse & pointer drags in the simulator get Framer Motion spring rubber-band physics without double firing
        if (ev.pointerType === 'touch') return;
        if (ev.pointerType === 'mouse' && !(optionsRef.current.trackMouse ?? true)) return;
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        if (performance.now() < bounceLockUntil) return;
        if (!isTargetInsideHero(ev.target)) return;
        startX = ev.clientX;
        startY = ev.clientY;
        lastY = ev.clientY;
        startTime = performance.now();
        lastTime = startTime;
        velocityY = 0;
        isTracking = true;
        startedInHero = true;
      };

      const onPointerMove = (ev: PointerEvent) => {
        if (!isTracking || !startedInHero) return;
        const now = performance.now();
        if (now < bounceLockUntil) {
          isTracking = false;
          startedInHero = false;
          cancelAndZeroRubberBand();
          return;
        }
        const dt = Math.max(8, now - lastTime);
        const totalDt = Math.max(12, now - startTime);
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        const instVy = (ev.clientY - lastY) / dt; // px/ms
        const avgVy = dy / totalDt; // px/ms
        velocityY = Math.abs(instVy) > Math.abs(avgVy) ? instVy : avgVy;
        lastY = ev.clientY;
        lastTime = now;

        const isCollapsed = Boolean(doc.body?.classList.contains('hero-scrolled-past'));
        const bounceVelThreshold = optionsRef.current.bounceLockVelocity ?? 1.15;
        const bounceMinDist = optionsRef.current.bounceLockMinDistance ?? 34;
        const bounceCooldownMs = optionsRef.current.bounceLockCooldownMs ?? 400;

        if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
          try {
            doc.getSelection()?.removeAllRanges();
          } catch {}
        }

        // Mid-gesture Bounce-Lock: If user swipes too fast, immediately abort rubber-band animation and lock into full state
        if (Math.abs(dy) >= bounceMinDist && Math.abs(dy) > Math.abs(dx) * 1.15) {
          if (!isCollapsed && dy < 0 && velocityY <= -bounceVelThreshold) {
            isTracking = false;
            startedInHero = false;
            bounceLockUntil = now + bounceCooldownMs;
            cancelAndZeroRubberBand();
            if (optionsRef.current.onBounceLockSnap) {
              optionsRef.current.onBounceLockSnap('up', velocityY);
            } else {
              optionsRef.current.onSwipedUp?.(dy, velocityY);
            }
            return;
          }
          if (isCollapsed && dy > 0 && velocityY >= bounceVelThreshold) {
            isTracking = false;
            startedInHero = false;
            bounceLockUntil = now + bounceCooldownMs;
            cancelAndZeroRubberBand();
            if (optionsRef.current.onBounceLockSnap) {
              optionsRef.current.onBounceLockSnap('down', velocityY);
            } else {
              optionsRef.current.onSwipedDown?.(dy, velocityY);
            }
            return;
          }
        }

        if (!isCollapsed && dy < -8 && Math.abs(dy) > Math.abs(dx) * 1.15) {
          // Logarithmic rubber-band resistance curve before triggering Slider -> Covers transition
          const absDy = Math.abs(dy);
          const dampedRubber = -Math.min(38, Math.pow(absDy, 0.78) * 1.42);
          rawDragY.set(dampedRubber);
          optionsRef.current.onSwipingVertical?.(dy, velocityY);
        } else if (isCollapsed && dy > 8 && Math.abs(dy) > Math.abs(dx) * 1.15) {
          // Logarithmic rubber-band resistance curve before triggering Covers -> Slider transition
          const absDy = Math.abs(dy);
          const dampedRubber = Math.min(38, Math.pow(absDy, 0.78) * 1.42);
          rawDragY.set(dampedRubber);
          optionsRef.current.onSwipingVertical?.(dy, velocityY);
        }
      };

      const onPointerUp = (ev: PointerEvent) => {
        if (!isTracking || !startedInHero) return;
        const now = performance.now();
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        const totalDt = Math.max(16, now - startTime);
        const avgVy = dy / totalDt;
        const effectiveVy = Math.abs(velocityY) > Math.abs(avgVy) ? velocityY : avgVy;

        isTracking = false;
        startedInHero = false;

        const bounceVelThreshold = optionsRef.current.bounceLockVelocity ?? 1.15;
        const bounceMinDist = optionsRef.current.bounceLockMinDistance ?? 34;
        const bounceCooldownMs = optionsRef.current.bounceLockCooldownMs ?? 400;

        // Release-time Bounce-Lock fallback for ultra-short high-velocity flicks
        if (
          Math.abs(dy) >= bounceMinDist &&
          Math.abs(dy) > Math.abs(dx) * 1.15 &&
          Math.abs(effectiveVy) >= bounceVelThreshold
        ) {
          bounceLockUntil = now + bounceCooldownMs;
          cancelAndZeroRubberBand();
          const dir = dy < 0 ? 'up' : 'down';
          if (optionsRef.current.onBounceLockSnap) {
            optionsRef.current.onBounceLockSnap(dir, effectiveVy);
          } else if (dir === 'up') {
            optionsRef.current.onSwipedUp?.(dy, effectiveVy);
          } else {
            optionsRef.current.onSwipedDown?.(dy, effectiveVy);
          }
          return;
        }

        // Smoothly spring the rubber-band offset back to 0
        animate(rawDragY, 0, { type: 'spring', stiffness: 420, damping: 32 });

        const threshold = optionsRef.current.minDistance ?? 88;
        const minVel = optionsRef.current.minVelocity ?? 0.55;
        const passesVerticalGate =
          Math.abs(dy) > Math.abs(dx) * 1.15 &&
          (Math.abs(dy) >= threshold || (Math.abs(dy) >= 48 && Math.abs(effectiveVy) >= minVel));

        if (passesVerticalGate) {
          if (dy < 0) {
            optionsRef.current.onSwipedUp?.(dy, effectiveVy);
          } else {
            optionsRef.current.onSwipedDown?.(dy, effectiveVy);
          }
        } else if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) {
          optionsRef.current.onSwipeReset?.();
          if (dx < 0) {
            optionsRef.current.onSwipedLeft?.(dx);
          } else {
            optionsRef.current.onSwipedRight?.(dx);
          }
        } else {
          optionsRef.current.onSwipeReset?.();
        }
      };

      const onPointerCancel = () => {
        isTracking = false;
        startedInHero = false;
        cancelAndZeroRubberBand();
        optionsRef.current.onSwipeReset?.();
      };

      const onHeroNativeDragStart = (ev: DragEvent) => {
        if (isTracking) {
          ev.preventDefault();
        }
      };

      const onHeroSelectStart = (ev: Event) => {
        if (isTracking) {
          ev.preventDefault();
        }
      };

      const onDelegatedTactileClick = (ev: MouseEvent) => {
        const el = asDomElement(ev.target);
        if (!el) return;
        // Search pill expansion / collapse or genre dropdown trigger
        if (
          el.closest(
            '#searchInput, .search-bar, .mobile-search-collapse-btn, #searchGenreTriggerBtn'
          )
        ) {
          triggerHapticFeedback(12);
          return;
        }
        // Genre chips, quick filter pills, media tabs, modal tabs, or smart page jump controls
        if (
          el.closest(
            '.hero-meta-genre, .genre-overlay-chip, .genre-chip, .pill, .media-mode-tab, .flix-tab-btn, #heroHideBtn, .hero-dot, .hero-circle-arrow, .desc-translate-btn, .expandable-desc-box.is-long-desc, .page-counter-pill, #smartPageIndicatorBtn, .page-step-btn'
          )
        ) {
          triggerHapticFeedback(10);
        }
      };

      doc.addEventListener('pointerdown', onPointerDown, { passive: true });
      doc.addEventListener('pointermove', onPointerMove, { passive: true });
      doc.addEventListener('pointerup', onPointerUp, { passive: true });
      doc.addEventListener('pointercancel', onPointerCancel, { passive: true });
      doc.addEventListener('dragstart', onHeroNativeDragStart);
      doc.addEventListener('selectstart', onHeroSelectStart);
      doc.addEventListener('click', onDelegatedTactileClick, { passive: true });

      cleanupDocListeners = () => {
        doc.removeEventListener('pointerdown', onPointerDown);
        doc.removeEventListener('pointermove', onPointerMove);
        doc.removeEventListener('pointerup', onPointerUp);
        doc.removeEventListener('pointercancel', onPointerCancel);
        doc.removeEventListener('dragstart', onHeroNativeDragStart);
        doc.removeEventListener('selectstart', onHeroSelectStart);
        doc.removeEventListener('click', onDelegatedTactileClick);
      };
    };

    iframe.addEventListener('load', attachToIframeDoc);
    attachToIframeDoc();

    return () => {
      iframe.removeEventListener('load', attachToIframeDoc);
      if (cleanupDocListeners) cleanupDocListeners();
    };
  }, [iframeRef, srcDocDependency]);
}

export function useMouseDragScroll(
  iframeRef: React.RefObject<HTMLIFrameElement | null>,
  workspaceContainerRef: React.RefObject<HTMLElement | null>,
  srcDocDependency: string
) {
  useEffect(() => {
    const iframe = iframeRef.current;
    const workspaceEl = workspaceContainerRef.current;

    const attachTouchLikeMouseScroll = (
      doc: Document,
      win: Window,
      fallbackRootEl?: HTMLElement | null
    ) => {
      let isMouseDown = false;
      let isDragging = false;
      let startX = 0;
      let startY = 0;
      let lastX = 0;
      let lastY = 0;
      let lastTime = 0;
      let velocityX = 0;
      let velocityY = 0;
      let momentumRafId = 0;
      let suppressNextClickUntil = 0;
      let scrollTargetEl: HTMLElement | Window | null = null;

      const stopMomentum = () => {
        if (momentumRafId) {
          win.cancelAnimationFrame(momentumRafId);
          momentumRafId = 0;
        }
      };

      const asDomElement = (target: EventTarget | null): HTMLElement | null => {
        if (!target || typeof target !== 'object') return null;
        const cand = target as HTMLElement;
        if (typeof cand.closest === 'function') return cand;
        const parent = (target as Node).parentElement;
        if (parent && typeof parent.closest === 'function') return parent;
        return null;
      };

      const isInteractiveSkipTarget = (target: EventTarget | null): boolean => {
        const el = asDomElement(target);
        if (!el) return false;
        if (
          el.closest(
            'input, textarea, select, [contenteditable="true"], [data-drag-handle], .admin-drag-handle, #floatingImportStatusWidget, #adminJsonImportDragHandle, .detail-cinema-player-dock, .hero-cinema-player-dock'
          )
        ) {
          return true;
        }
        // Inside the open Hero Slider or open Detail Stage (when not inside an expanded description box), let curtain/tap gestures handle it
        const inOpenHero =
          Boolean(el.closest('.hero, #heroStageWrapEl')) &&
          !doc.body?.classList.contains('hero-scrolled-past') &&
          !el.closest('.expandable-desc-box.is-expanded');
        const inOpenDetailStage =
          Boolean(el.closest('#detailHeroStageEl')) &&
          !doc.body?.classList.contains('detail-scrolled') &&
          !el.closest('.expandable-desc-box.is-expanded');
        if (inOpenHero || inOpenDetailStage) return true;
        return false;
      };

      const resolveScrollableTarget = (target: EventTarget | null): HTMLElement | Window | null => {
        let el = asDomElement(target);
        while (el && el !== doc.body && el !== doc.documentElement) {
          const style = win.getComputedStyle(el);
          const overflowY = style.overflowY;
          const overflowX = style.overflowX;
          const canScrollY =
            (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
            el.scrollHeight > el.clientHeight + 2;
          const canScrollX =
            (overflowX === 'auto' || overflowX === 'scroll' || overflowX === 'overlay') &&
            el.scrollWidth > el.clientWidth + 2;
          if (canScrollY || canScrollX) {
            return el;
          }
          el = el.parentElement;
        }
        const docEl = doc.scrollingElement || doc.documentElement || doc.body;
        if (docEl && (docEl.scrollHeight > docEl.clientHeight + 2 || docEl.scrollWidth > docEl.clientWidth + 2)) {
          return win;
        }
        if (
          fallbackRootEl &&
          (fallbackRootEl.scrollHeight > fallbackRootEl.clientHeight + 2 ||
            fallbackRootEl.scrollWidth > fallbackRootEl.clientWidth + 2)
        ) {
          return fallbackRootEl;
        }
        return win;
      };

      const scrollByDelta = (target: HTMLElement | Window, dx: number, dy: number) => {
        if (target === win) {
          win.scrollBy(dx, dy);
        } else {
          const htmlEl = target as HTMLElement;
          if (dx !== 0) htmlEl.scrollLeft += dx;
          if (dy !== 0) htmlEl.scrollTop += dy;
        }
      };

      const startMomentum = () => {
        stopMomentum();
        const target = scrollTargetEl;
        if (!target) return;
        let vx = velocityX * 16; // px per 16ms frame
        let vy = velocityY * 16;
        const friction = 0.94;

        const step = () => {
          vx *= friction;
          vy *= friction;
          if (Math.abs(vx) < 0.35 && Math.abs(vy) < 0.35) {
            momentumRafId = 0;
            return;
          }
          // When scrolling up in the main window or modal-backdrop and reaching top (scrollY/scrollTop <= 0), stop momentum cleanly
          if (target === win && vy < 0 && (win.scrollY || win.pageYOffset || 0) <= 0) {
            momentumRafId = 0;
            return;
          }
          if (target !== win && vy < 0 && (target as HTMLElement).scrollTop <= 0) {
            momentumRafId = 0;
            return;
          }
          scrollByDelta(target, -vx, -vy);
          momentumRafId = win.requestAnimationFrame(step);
        };

        if (Math.abs(vx) >= 0.8 || Math.abs(vy) >= 0.8) {
          momentumRafId = win.requestAnimationFrame(step);
        }
      };

      const onMouseDown = (ev: MouseEvent) => {
        if (ev.button !== 0) return;
        stopMomentum();
        if (isInteractiveSkipTarget(ev.target)) return;
        scrollTargetEl = resolveScrollableTarget(ev.target);
        if (!scrollTargetEl) return;
        isMouseDown = true;
        isDragging = false;
        startX = ev.clientX;
        startY = ev.clientY;
        lastX = ev.clientX;
        lastY = ev.clientY;
        lastTime = performance.now();
        velocityX = 0;
        velocityY = 0;
      };

      const onMouseMove = (ev: MouseEvent) => {
        if (!isMouseDown || !scrollTargetEl) return;
        const now = performance.now();
        const dt = Math.max(4, now - lastTime);
        const totalDx = ev.clientX - startX;
        const totalDy = ev.clientY - startY;

        if (!isDragging) {
          if (Math.hypot(totalDx, totalDy) < 5) return;
          isDragging = true;
          if (doc.body) {
            doc.body.classList.add('is-gesture-dragging');
            doc.body.style.userSelect = 'none';
            doc.body.style.cursor = 'grabbing';
          }
          try {
            doc.getSelection()?.removeAllRanges();
          } catch {}
        } else {
          try {
            doc.getSelection()?.removeAllRanges();
          } catch {}
        }

        const stepDx = ev.clientX - lastX;
        const stepDy = ev.clientY - lastY;
        lastX = ev.clientX;
        lastY = ev.clientY;
        lastTime = now;

        // If at catalog top (scrollY <= 2) and dragging down, let useSwipeable handle the Covers -> Slider rubber-band pull
        if (
          scrollTargetEl === win &&
          Boolean(doc.body?.classList.contains('hero-scrolled-past')) &&
          (win.scrollY || win.pageYOffset || 0) <= 2 &&
          totalDy > 0
        ) {
          return;
        }

        const instVx = stepDx / dt;
        const instVy = stepDy / dt;
        velocityX = velocityX * 0.35 + instVx * 0.65;
        velocityY = velocityY * 0.35 + instVy * 0.65;

        scrollByDelta(scrollTargetEl, -stepDx, -stepDy);
      };

      const finishDrag = () => {
        if (!isMouseDown) return;
        const wasDragging = isDragging;
        isMouseDown = false;
        isDragging = false;
        if (doc.body) {
          doc.body.classList.remove('is-gesture-dragging');
          doc.body.style.userSelect = '';
          doc.body.style.cursor = '';
        }
        if (wasDragging) {
          suppressNextClickUntil = performance.now() + 180;
          startMomentum();
        }
      };

      const onClickCapture = (ev: MouseEvent) => {
        if (performance.now() < suppressNextClickUntil) {
          ev.preventDefault();
          ev.stopPropagation();
          suppressNextClickUntil = 0;
        }
      };

      const onDragStart = (ev: DragEvent) => {
        if (isMouseDown || isDragging) {
          ev.preventDefault();
        }
      };

      const onSelectStart = (ev: Event) => {
        if (isDragging) {
          ev.preventDefault();
        }
      };

      doc.addEventListener('mousedown', onMouseDown, { passive: true });
      win.addEventListener('mousemove', onMouseMove, { passive: true });
      win.addEventListener('mouseup', finishDrag, { passive: true });
      win.addEventListener('mouseleave', finishDrag, { passive: true });
      doc.addEventListener('click', onClickCapture, true);
      doc.addEventListener('dragstart', onDragStart);
      doc.addEventListener('selectstart', onSelectStart);

      return () => {
        stopMomentum();
        doc.removeEventListener('mousedown', onMouseDown);
        win.removeEventListener('mousemove', onMouseMove);
        win.removeEventListener('mouseup', finishDrag);
        win.removeEventListener('mouseleave', finishDrag);
        doc.removeEventListener('click', onClickCapture, true);
        doc.removeEventListener('dragstart', onDragStart);
        doc.removeEventListener('selectstart', onSelectStart);
      };
    };

    const cleanupWorkspace = workspaceEl
      ? attachTouchLikeMouseScroll(document, window, workspaceEl)
      : null;

    let cleanupIframe: (() => void) | null = null;
    const bindIframe = () => {
      if (cleanupIframe) {
        cleanupIframe();
        cleanupIframe = null;
      }
      const doc = iframe?.contentDocument || iframe?.contentWindow?.document;
      const win = iframe?.contentWindow;
      if (doc && win) {
        cleanupIframe = attachTouchLikeMouseScroll(doc, win, null);
      }
    };

    if (iframe) {
      iframe.addEventListener('load', bindIframe);
      bindIframe();
    }

    return () => {
      if (cleanupWorkspace) cleanupWorkspace();
      if (iframe) iframe.removeEventListener('load', bindIframe);
      if (cleanupIframe) cleanupIframe();
    };
  }, [iframeRef, workspaceContainerRef, srcDocDependency]);
}

export const NetflixTmaSimulator: React.FC<NetflixTmaSimulatorProps> = ({
  workerCode,
  isWorkerLoading = false,
  workerLoadError = null,
  onRetryLoadWorker,
  envVars,
  kvNamespace,
  onAppendLogs,
}) => {
  const [srcDocHtml, setSrcDocHtml] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [viewportPreset, setViewportPreset] = useState<ViewportPreset>('full');
  const [authPersona, setAuthPersona] = useState<AuthPersona>('admin_vip');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [lastApiRoute, setLastApiRoute] = useState<string>('/app');
  const [lastDurationMs, setLastDurationMs] = useState<number>(0);
  const [simWebAppAction, setSimWebAppAction] = useState<{ kind: 'close' | 'open_link'; url?: string } | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const workspaceContainerRef = useRef<HTMLDivElement>(null);

  const buildEnvMap = useCallback(() => {
    const map: Record<string, string> = {
      ADMIN_IDS: '100998877',
      TELEGRAM_ADMIN_IDS: '100998877',
    };
    for (const v of envVars) {
      if (v.key && v.value) map[v.key] = v.value;
    }
    return map;
  }, [envVars]);

  // Inject bridge script into the TelePort HTML so all fetch('/api/...') calls route through executeWorkerSandbox
  const buildInjectedMiniAppHtml = useCallback(
    (rawHtml: string, persona: AuthPersona) => {
      const personaUser =
        persona === 'admin_vip'
          ? { id: 100998877, first_name: 'Admin', username: 'teleport_admin', language_code: 'de' }
          : persona === 'standard_user'
            ? { id: 55443322, first_name: 'Max', username: 'kino_fan', language_code: 'de' }
            : null;

      const simulatedInitData = personaUser
        ? `user=${encodeURIComponent(JSON.stringify(personaUser))}&auth_date=${Math.floor(Date.now() / 1000)}&hash=sim_valid_hmac`
        : '';

      const bridgeScript = `
<script>
(function() {
  const PERSONA = ${JSON.stringify(persona)};
  const PERSONA_USER = ${JSON.stringify(personaUser)};
  const SIM_INIT_DATA = ${JSON.stringify(simulatedInitData)};

  // Clear stale session token when persona changes so initAuthSession() always authenticates the active persona
  try {
    const prevPersona = sessionStorage.getItem("__tma_sim_active_persona__");
    if (prevPersona !== PERSONA || !PERSONA_USER) {
      localStorage.removeItem("tma_session_token");
      sessionStorage.setItem("__tma_sim_active_persona__", PERSONA);
    }
  } catch (e) {}

  const simTargetOrigin = (window.location && window.location.origin && window.location.origin !== "null")
    ? window.location.origin
    : "*";

  const fireIframeHaptic = function(pattern) {
    try {
      if (navigator && typeof navigator.vibrate === "function") {
        navigator.vibrate(pattern);
      }
      window.parent.postMessage({ type: "TMA_HAPTIC_VIBRATE", pattern: pattern }, simTargetOrigin);
    } catch (e) {}
  };

  const hapticFeedbackBridge = {
    impactOccurred: function(style) {
      const ms = style === "heavy" || style === "rigid" ? 20 : style === "medium" ? 14 : 9;
      fireIframeHaptic(ms);
    },
    notificationOccurred: function(type) {
      const pat = type === "error" ? [16, 40, 24] : type === "warning" ? [14, 30, 14] : [10, 25, 16];
      fireIframeHaptic(pat);
    },
    selectionChanged: function() {
      fireIframeHaptic(8);
    }
  };

  const CLOUD_STORAGE_MAX_VALUE_BYTES = 4096;
  const CLOUD_STORAGE_KEY_RE = /^[A-Za-z0-9_-]{1,128}$/;
  const CLOUD_STORAGE_PREFIX = "__tma_sim_cloud_storage_" + String(PERSONA_USER ? PERSONA_USER.id : "guest") + "__";

  const getUtf8ByteLength = function(str) {
    try {
      if (typeof TextEncoder !== "undefined") {
        return new TextEncoder().encode(str).length;
      }
    } catch (e) {}
    return str.length;
  };

  const isValidCloudStorageKey = function(key) {
    return typeof key === "string" && CLOUD_STORAGE_KEY_RE.test(key);
  };

  const cloudStorageBridge = {
    setItem: function(key, value, callback) {
      if (!isValidCloudStorageKey(key)) {
        const keyErr = new Error("CloudStorage invalid key: must be 1-128 chars [A-Za-z0-9_-]");
        if (typeof callback === "function") {
          callback(keyErr, false);
          return this;
        }
        throw keyErr;
      }
      const strVal = typeof value === "string" ? value : String(value == null ? "" : value);
      const byteLen = getUtf8ByteLength(strVal);
      if (byteLen > CLOUD_STORAGE_MAX_VALUE_BYTES) {
        const sizeErr = new Error("CloudStorage value exceeds 4096-byte limit (" + byteLen + " bytes)");
        if (typeof callback === "function") {
          callback(sizeErr, false);
          return this;
        }
        throw sizeErr;
      }
      try {
        localStorage.setItem(CLOUD_STORAGE_PREFIX + key, strVal);
        if (typeof callback === "function") callback(null, true);
      } catch (err) {
        if (typeof callback === "function") {
          callback(err, false);
        } else {
          throw err;
        }
      }
      return this;
    },
    getItem: function(key, callback) {
      if (!isValidCloudStorageKey(key)) {
        const keyErr = new Error("CloudStorage invalid key: must be 1-128 chars [A-Za-z0-9_-]");
        if (typeof callback === "function") callback(keyErr, undefined);
        return this;
      }
      try {
        const stored = localStorage.getItem(CLOUD_STORAGE_PREFIX + key);
        if (typeof callback === "function") callback(null, stored === null ? "" : stored);
      } catch (err) {
        if (typeof callback === "function") callback(err, undefined);
      }
      return this;
    },
    getItems: function(keys, callback) {
      if (!Array.isArray(keys)) {
        const arrErr = new Error("CloudStorage keys must be an array");
        if (typeof callback === "function") callback(arrErr, undefined);
        return this;
      }
      const result = {};
      try {
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          if (!isValidCloudStorageKey(k)) {
            const keyErr = new Error("CloudStorage invalid key: must be 1-128 chars [A-Za-z0-9_-]");
            if (typeof callback === "function") callback(keyErr, undefined);
            return this;
          }
          const stored = localStorage.getItem(CLOUD_STORAGE_PREFIX + k);
          result[k] = stored === null ? "" : stored;
        }
        if (typeof callback === "function") callback(null, result);
      } catch (err) {
        if (typeof callback === "function") callback(err, undefined);
      }
      return this;
    },
    removeItem: function(key, callback) {
      if (!isValidCloudStorageKey(key)) {
        const keyErr = new Error("CloudStorage invalid key: must be 1-128 chars [A-Za-z0-9_-]");
        if (typeof callback === "function") callback(keyErr, false);
        return this;
      }
      try {
        localStorage.removeItem(CLOUD_STORAGE_PREFIX + key);
        if (typeof callback === "function") callback(null, true);
      } catch (err) {
        if (typeof callback === "function") callback(err, false);
      }
      return this;
    },
    removeItems: function(keys, callback) {
      if (!Array.isArray(keys)) {
        const arrErr = new Error("CloudStorage keys must be an array");
        if (typeof callback === "function") callback(arrErr, false);
        return this;
      }
      try {
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          if (!isValidCloudStorageKey(k)) {
            const keyErr = new Error("CloudStorage invalid key: must be 1-128 chars [A-Za-z0-9_-]");
            if (typeof callback === "function") callback(keyErr, false);
            return this;
          }
          localStorage.removeItem(CLOUD_STORAGE_PREFIX + k);
        }
        if (typeof callback === "function") callback(null, true);
      } catch (err) {
        if (typeof callback === "function") callback(err, false);
      }
      return this;
    },
    getKeys: function(callback) {
      try {
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) {
          const fullKey = localStorage.key(i);
          if (fullKey && fullKey.startsWith(CLOUD_STORAGE_PREFIX)) {
            keys.push(fullKey.slice(CLOUD_STORAGE_PREFIX.length));
          }
        }
        if (typeof callback === "function") callback(null, keys);
      } catch (err) {
        if (typeof callback === "function") callback(err, undefined);
      }
      return this;
    }
  };

  // Provide simulated Telegram.WebApp object before app scripts run
  if (PERSONA_USER) {
    const webAppObj = {
      initData: SIM_INIT_DATA,
      initDataUnsafe: { user: PERSONA_USER },
      platform: ${JSON.stringify(viewportPreset === 'mobile' ? 'android' : 'tdesktop')},
      colorScheme: "dark",
      version: "7.10",
      isExpanded: true,
      viewportHeight: window.innerHeight,
      viewportStableHeight: window.innerHeight,
      ready: function() {},
      expand: function() {},
      close: function() {
        try { window.parent.postMessage({ type: "TMA_SIM_WEBAPP_ACTION", kind: "close" }, simTargetOrigin); } catch (e) {}
      },
      openTelegramLink: function(url) {
        const s = String(url || "").trim();
        if (/^(https?:\\/\\/|tg:\\/\\/)/i.test(s)) {
          try { window.parent.postMessage({ type: "TMA_SIM_WEBAPP_ACTION", kind: "open_link", url: s }, simTargetOrigin); } catch (e) {}
        }
      },
      openLink: function(url) {
        const s = String(url || "").trim();
        if (/^https?:\\/\\//i.test(s)) {
          try { window.parent.postMessage({ type: "TMA_SIM_WEBAPP_ACTION", kind: "open_link", url: s }, simTargetOrigin); } catch (e) {}
        }
      },
      HapticFeedback: hapticFeedbackBridge,
      CloudStorage: cloudStorageBridge,
      MainButton: {
        text: "",
        isVisible: false,
        show: function() { this.isVisible = true; },
        hide: function() { this.isVisible = false; },
        onClick: function() {},
        offClick: function() {}
      },
      BackButton: {
        isVisible: false,
        show: function() { this.isVisible = true; },
        hide: function() { this.isVisible = false; },
        onClick: function() {},
        offClick: function() {}
      }
    };
    window.Telegram = { WebApp: webAppObj };
  } else {
    window.Telegram = {
      WebApp: {
        initData: "",
        initDataUnsafe: {},
        ready: function() {},
        expand: function() {},
        HapticFeedback: hapticFeedbackBridge
      }
    };
  }

  const pendingRequests = new Map();
  let reqCounter = 1;

  window.addEventListener("message", function(event) {
    if (event.source !== window.parent) return;
    if (simTargetOrigin !== "*" && event.origin !== simTargetOrigin) return;
    const data = event.data;
    if (!data || data.type !== "TMA_SANDBOX_FETCH_RESPONSE") return;
    const resolver = pendingRequests.get(data.reqId);
    if (!resolver) return;
    pendingRequests.delete(data.reqId);
    try {
      const resHeaders = new Headers(data.headers || { "content-type": "application/json" });
      const response = new Response(data.body, {
        status: data.status || 200,
        headers: resHeaders
      });
      resolver.resolve(response);
    } catch (err) {
      resolver.reject(err);
    }
  });

  const nativeFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {
    let urlStr = typeof input === "string" ? input : (input && input.url ? input.url : String(input));
    const isInternalWorkerRoute =
      urlStr.startsWith("/") ||
      urlStr.startsWith("https://edge-worker.workers.dev") ||
      urlStr.includes("/api/tma/") ||
      urlStr.includes("/api/import-json");

    if (!isInternalWorkerRoute) {
      return nativeFetch(input, init);
    }

    // Normalize URL to path + query
    try {
      if (urlStr.startsWith("http")) {
        const u = new URL(urlStr);
        urlStr = u.pathname + u.search;
      }
    } catch (e) {}

    const reqId = "tma_req_" + (reqCounter++) + "_" + Date.now();
    const method = (init && init.method) ? String(init.method).toUpperCase() : "GET";
    const headersObj = {};
    if (init && init.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach(function(v, k) { headersObj[k] = v; });
      } else if (typeof init.headers === "object") {
        Object.assign(headersObj, init.headers);
      }
    }
    if (SIM_INIT_DATA && !headersObj["X-Telegram-Init-Data"] && !headersObj["x-telegram-init-data"]) {
      headersObj["X-Telegram-Init-Data"] = SIM_INIT_DATA;
    }
    const bodyStr = (init && typeof init.body === "string") ? init.body : "";

    return new Promise(function(resolve, reject) {
      pendingRequests.set(reqId, { resolve: resolve, reject: reject });
      window.parent.postMessage({
        type: "TMA_SANDBOX_FETCH_REQUEST",
        reqId: reqId,
        url: urlStr,
        method: method,
        headers: headersObj,
        body: bodyStr,
        persona: PERSONA
      }, simTargetOrigin);
    });
  };
})();
</script>`;

      // Remove external telegram-web-app.js script tag (incl. defer/async attributes) in simulator iframe so it cannot overwrite window.Telegram.WebApp.initData
      const sanitizedHtml = rawHtml.replace(
        /<script\b[^>]*\bsrc=["']https:\/\/telegram\.org\/js\/telegram-web-app\.js["'][^>]*>\s*<\/script>/gi,
        ''
      );

      if (sanitizedHtml.includes('<head>')) {
        return sanitizedHtml.replace('<head>', `<head>${bridgeScript}`);
      }
      return `${bridgeScript}${sanitizedHtml}`;
    },
    [viewportPreset]
  );

  const [freshOverrideCode, setFreshOverrideCode] = useState<string | null>(null);
  const activeWorkerCode = freshOverrideCode ?? workerCode;
  const onAppendLogsRef = useRef(onAppendLogs);
  useEffect(() => {
    onAppendLogsRef.current = onAppendLogs;
  }, [onAppendLogs]);

  useEffect(() => {
    setFreshOverrideCode(null);
  }, [workerCode]);

  const loadMiniApp = useCallback(async (fetchFreshBundle = false) => {
    if (isWorkerLoading && !fetchFreshBundle) {
      setIsLoading(true);
      return;
    }
    if (workerLoadError && !freshOverrideCode && !fetchFreshBundle) {
      setIsLoading(false);
      return;
    }
    let codeToRun = freshOverrideCode ?? workerCode;
    if (fetchFreshBundle) {
      try {
        const freshRes = await fetch('/worker.js', { cache: 'no-cache' });
        if (freshRes.ok) {
          const freshTxt = await freshRes.text();
          if (freshTxt && freshTxt.trim().length > 100) {
            codeToRun = freshTxt;
            setFreshOverrideCode(freshTxt);
          }
        }
      } catch {
        // Fallback to existing workerCode prop
      }
    }
    if (!codeToRun || codeToRun.trim().length < 50) return;
    setIsLoading(true);
    try {
      const envMap = buildEnvMap();
      const req: WorkerRequestData = {
        method: 'GET',
        url: '/app',
        headers: { Accept: 'text/html' },
        body: '',
        cf: {
          country: 'DE',
          city: 'Frankfurt',
          colo: 'FRA',
          asn: 13335,
          rayId: '8d2a10b4f8a910c2',
          clientTrustScore: 99,
          tlsVersion: 'TLSv1.3',
        },
      };
      const res = await executeWorkerSandbox(codeToRun, req, envMap, kvNamespace);
      if (onAppendLogsRef.current && res.logs.length > 0) {
        onAppendLogsRef.current(res.logs);
      }
      setLastApiRoute('GET /app');
      setLastDurationMs(res.response.durationMs);

      const rawBody = res.response.body || '';
      if (rawBody.trim().startsWith('<!DOCTYPE') || rawBody.includes('<html')) {
        setSrcDocHtml(buildInjectedMiniAppHtml(rawBody, authPersona));
      } else {
        setSrcDocHtml(`<!DOCTYPE html><html><body style="background:#141414;color:#f8fafc;font-family:sans-serif;padding:2rem;">
          <h2 style="color:#e50914;">Mini-App Vorschau</h2>
          <pre style="background:#1f2937;padding:1rem;border-radius:8px;overflow:auto;">${rawBody.replace(/</g, '&lt;')}</pre>
        </body></html>`);
      }
    } finally {
      setIsLoading(false);
    }
  }, [freshOverrideCode, workerCode, isWorkerLoading, workerLoadError, buildEnvMap, kvNamespace, buildInjectedMiniAppHtml, authPersona]);

  useEffect(() => {
    if (isWorkerLoading) {
      setIsLoading(true);
      return;
    }
    if (workerLoadError && !freshOverrideCode) {
      setIsLoading(false);
      return;
    }
    loadMiniApp(false);
  }, [isWorkerLoading, workerLoadError, freshOverrideCode, loadMiniApp]);

  const dispatchHeroSwipeToIframe = useCallback(
    (direction: 'up' | 'down' | 'left' | 'right', opts?: { bounceLock?: boolean }) => {
      const win = iframeRef.current?.contentWindow as
        | (Window & { __tmaHandleHeroSwipe?: (dir: string, options?: { bounceLock?: boolean }) => void })
        | null;
      if (!win) return;
      if (typeof win.__tmaHandleHeroSwipe === 'function') {
        win.__tmaHandleHeroSwipe(direction, opts);
      } else {
        const targetOrigin =
          window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';
        win.postMessage(
          { type: 'TMA_HERO_SWIPE_GESTURE', direction, bounceLock: Boolean(opts?.bounceLock) },
          targetOrigin
        );
      }
    },
    []
  );

  useSwipeable(iframeRef, srcDocHtml, {
    minDistance: 88,
    minVelocity: 0.55,
    bounceLockVelocity: 1.15,
    bounceLockMinDistance: 34,
    bounceLockCooldownMs: 400,
    trackMouse: true,
    onSwipingVertical: (deltaY) => {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) return;
      if (deltaY <= -8 && !doc.body?.classList.contains('hero-scrolled-past')) {
        doc.body?.classList.add('page-scrolled');
        const stageWrap = doc.getElementById('heroStageWrapEl');
        if (stageWrap) {
          const heroH = Math.max(280, stageWrap.offsetHeight || 580);
          const dragFade = Math.max(0, Math.min(0.68, Math.abs(deltaY) / (heroH * 0.55)));
          stageWrap.style.setProperty('--hero-scroll-fade', dragFade.toFixed(3));
        }
      }
    },
    onBounceLockSnap: (direction) => {
      triggerHapticFeedback(18);
      dispatchHeroSwipeToIframe(direction, { bounceLock: true });
    },
    onSwipeReset: () => {
      const doc = iframeRef.current?.contentDocument;
      const win = iframeRef.current?.contentWindow;
      if (!doc || !win) return;
      const scrollY = win.scrollY || win.pageYOffset || 0;
      if (scrollY <= 10) {
        doc.body?.classList.remove('page-scrolled');
        const stageWrap = doc.getElementById('heroStageWrapEl');
        if (stageWrap) {
          stageWrap.style.setProperty('--hero-scroll-fade', '0');
          stageWrap.style.setProperty('--hero-rubber-y', '0px');
        }
        const catalogSec = doc.querySelector('#heroBannerSlot + .section') as HTMLElement | null;
        if (catalogSec) {
          catalogSec.style.setProperty('--catalog-rubber-y', '0px');
        }
      }
    },
    onSwipedUp: () => {
      triggerHapticFeedback(14);
      dispatchHeroSwipeToIframe('up');
    },
    onSwipedDown: () => {
      triggerHapticFeedback(14);
      dispatchHeroSwipeToIframe('down');
    },
    onSwipedLeft: () => {
      triggerHapticFeedback(10);
      dispatchHeroSwipeToIframe('left');
    },
    onSwipedRight: () => {
      triggerHapticFeedback(10);
      dispatchHeroSwipeToIframe('right');
    },
  });

  useMouseDragScroll(iframeRef, workspaceContainerRef, srcDocHtml);

  // Listen for fetch requests coming from inside the simulated TelePort iframe
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (!iframeRef.current?.contentWindow || event.source !== iframeRef.current.contentWindow) return;
      if (window.location.origin && window.location.origin !== 'null' && event.origin !== window.location.origin) {
        return;
      }
      const data = event.data;
      if (!data) return;
      if (data.type === 'TMA_HAPTIC_VIBRATE') {
        triggerHapticFeedback(data.pattern ?? 10);
        return;
      }
      if (data.type === 'TMA_SIM_WEBAPP_ACTION') {
        const kind = data.kind === 'close' ? 'close' : 'open_link';
        const safeUrl = typeof data.url === 'string' && /^(https?:\/\/|tg:\/\/)/i.test(data.url.trim()) ? data.url.trim() : undefined;
        setSimWebAppAction({ kind, url: safeUrl });
        return;
      }
      if (data.type !== 'TMA_SANDBOX_FETCH_REQUEST') return;

      const { reqId, url, method, headers, body } = data;
      const envMap = buildEnvMap();

      const startMs = performance.now();
      const reqData: WorkerRequestData = {
        method: method || 'GET',
        url: url || '/api/tma/discover',
        headers: headers || { Accept: 'application/json' },
        body: body || '',
        cf: {
          country: 'DE',
          city: 'Frankfurt',
          colo: 'FRA',
          asn: 13335,
          rayId: '8d2a10b4f8a910c2',
          clientTrustScore: 99,
          tlsVersion: 'TLSv1.3',
        },
      };

      const res = await executeWorkerSandbox(activeWorkerCode || workerCode, reqData, envMap, kvNamespace);
      if (onAppendLogsRef.current && res.logs.length > 0) {
        onAppendLogsRef.current(res.logs);
      }
      setLastApiRoute(`${reqData.method} ${reqData.url.split('?')[0]}`);
      setLastDurationMs(Math.round(performance.now() - startMs));

      const replyOrigin =
        window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';
      event.source?.postMessage(
        {
          type: 'TMA_SANDBOX_FETCH_RESPONSE',
          reqId,
          status: res.response.status,
          headers: res.response.headers,
          body: res.response.body,
        },
        { targetOrigin: replyOrigin }
      );
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [activeWorkerCode, workerCode, buildEnvMap, kvNamespace]);

  const focusSimulatorIframe = useCallback(() => {
    try {
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== iframeRef.current && workspaceContainerRef.current?.contains(active)) {
        const tag = active.tagName.toUpperCase();
        if (tag === 'BUTTON' || tag === 'A') {
          active.blur();
        }
      }
      iframeRef.current?.contentWindow?.focus();
    } catch {
      // Ignore cross-context focus errors
    }
  }, []);

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      focusSimulatorIframe();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [viewportPreset, authPersona, focusSimulatorIframe]);

  // Forward D-Pad, keyboard navigation & all TMA shortcuts into the preview iframe when focus sits on the parent simulator frame
  useEffect(() => {
    const SPECIAL_FORWARD_KEYS = new Set([
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Enter',
      'Escape',
      'Home',
      'End',
      'PageUp',
      'PageDown',
      'Backspace',
      'Tab',
      'Delete',
      ' ',
      '+',
      '=',
      '-',
      '_',
      '?',
    ]);
    const isForwardableTmaKey = (ev: KeyboardEvent): boolean => {
      if (SPECIAL_FORWARD_KEYS.has(ev.key)) return true;
      if (ev.key && ev.key.length === 1 && /^[a-zA-Z0-9äöüÄÖÜß]$/.test(ev.key)) return true;
      return false;
    };
    const forwardedKeysDown = new Set<string>();

    const onParentKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (!isForwardableTmaKey(ev)) return;
      const iframe = iframeRef.current;
      const win = iframe?.contentWindow;
      const doc = iframe?.contentDocument;
      if (!iframe || !win || !doc) return;
      const active = document.activeElement as HTMLElement | null;
      if (active === iframe) return;
      const activeTag = (active?.tagName || '').toUpperCase();
      if (
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        activeTag === 'SELECT' ||
        active?.isContentEditable
      ) {
        return;
      }
      const container = workspaceContainerRef.current;
      const isInWorkspaceOrBody =
        !active ||
        active === document.body ||
        active === document.documentElement ||
        Boolean(container && container.contains(active));
      if (!isInWorkspaceOrBody) return;
      if (active && active !== document.body && typeof active.blur === 'function') {
        active.blur();
      }
      ev.preventDefault();
      forwardedKeysDown.add(ev.key);
      try {
        win.focus();
      } catch {
        // Ignore focus errors
      }
      try {
        const KeyEventCtor = (win as Window & typeof globalThis).KeyboardEvent || window.KeyboardEvent;
        const forwarded = new KeyEventCtor('keydown', {
          key: ev.key,
          code: ev.code,
          keyCode: ev.keyCode,
          which: ev.which,
          repeat: ev.repeat,
          shiftKey: ev.shiftKey,
          bubbles: true,
          cancelable: true,
        });
        doc.dispatchEvent(forwarded);
      } catch {
        // Fallback if iframe KeyboardEvent constructor is unavailable
      }
    };
    const onParentKeyUp = (ev: KeyboardEvent) => {
      const wasForwarded = forwardedKeysDown.has(ev.key);
      if (wasForwarded) {
        forwardedKeysDown.delete(ev.key);
      }
      if (!wasForwarded && !isForwardableTmaKey(ev)) return;
      const iframe = iframeRef.current;
      const win = iframe?.contentWindow;
      const doc = iframe?.contentDocument;
      if (!iframe || !win || !doc) return;
      if (!wasForwarded && document.activeElement === iframe) return;
      try {
        const KeyEventCtor = (win as Window & typeof globalThis).KeyboardEvent || window.KeyboardEvent;
        const forwardedUp = new KeyEventCtor('keyup', {
          key: ev.key,
          code: ev.code,
          keyCode: ev.keyCode,
          which: ev.which,
          shiftKey: ev.shiftKey,
          bubbles: true,
          cancelable: true,
        });
        doc.dispatchEvent(forwardedUp);
      } catch {
        // Ignore
      }
    };
    window.addEventListener('keydown', onParentKeyDown);
    window.addEventListener('keyup', onParentKeyUp);
    return () => {
      forwardedKeysDown.clear();
      window.removeEventListener('keydown', onParentKeyDown);
      window.removeEventListener('keyup', onParentKeyUp);
    };
  }, []);

  return (
    <div
      ref={workspaceContainerRef}
      className={`flex flex-col bg-[#0b0d13] border border-white/[0.07] rounded-xl overflow-hidden shadow-2xl ${
        isFullscreen ? 'fixed inset-2 z-50' : 'h-full w-full'
      }`}
    >
      {/* Simulator Top Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[#0b0d13] border-b border-white/[0.06] text-xs shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold text-slate-200 whitespace-nowrap">
            Mini-App Vorschau
          </span>
          <span className="text-slate-600 hidden xl:inline">·</span>
          <span className="text-[11px] text-slate-400 hidden xl:inline truncate">
            Rolle &amp; Geräte-Ansicht testen
          </span>
          {simWebAppAction && (
            <span className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/35 text-[11px] text-sky-200">
              <span>
                {simWebAppAction.kind === 'close'
                  ? 'Mini-App geschlossen (zurück im Bot-Chat)'
                  : 'Chat/Nachricht geöffnet & Mini-App minimiert'}
              </span>
              {simWebAppAction.url && (
                <a
                  href={simWebAppAction.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline text-sky-300 hover:text-white"
                >
                  Link öffnen
                </a>
              )}
              <button
                type="button"
                onClick={() => setSimWebAppAction(null)}
                className="text-sky-300/80 hover:text-white cursor-pointer"
                aria-label="Hinweis schließen"
              >
                ✕
              </button>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Auth Persona Switcher */}
          <div className="flex items-center bg-white/[0.04] p-0.5 rounded-lg border border-white/[0.07]">
            <button
              onClick={() => {
                triggerHapticFeedback(10);
                setAuthPersona('admin_vip');
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                authPersona === 'admin_vip'
                  ? 'bg-white text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Simuliert verifizierten Telegram Admin + VIP Status"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Admin &amp; VIP</span>
            </button>
            <button
              onClick={() => {
                triggerHapticFeedback(10);
                setAuthPersona('standard_user');
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                authPersona === 'standard_user'
                  ? 'bg-white text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Simuliert regulären Telegram Mini-App Nutzer"
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Telegram User</span>
            </button>
            <button
              onClick={() => {
                triggerHapticFeedback(10);
                setAuthPersona('external_guest');
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                authPersona === 'external_guest'
                  ? 'bg-white text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Simuliert externen Browser ohne Telegram initData (Gast / Web-Login)"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Gast / Browser</span>
            </button>
          </div>

          {/* Viewport Size Switcher */}
          <div className="flex items-center bg-white/[0.04] p-0.5 rounded-lg border border-white/[0.07]">
            <button
              onClick={() => {
                triggerHapticFeedback(10);
                setViewportPreset('full');
              }}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                viewportPreset === 'full'
                  ? 'bg-white/[0.14] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Desktop</span>
            </button>
            <button
              onClick={() => {
                triggerHapticFeedback(10);
                setViewportPreset('tv');
              }}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                viewportPreset === 'tv'
                  ? 'bg-white/[0.14] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Tv className="w-3.5 h-3.5" />
              <span>Smart TV</span>
            </button>
            <button
              onClick={() => {
                triggerHapticFeedback(10);
                setViewportPreset('mobile');
              }}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                viewportPreset === 'mobile'
                  ? 'bg-white/[0.14] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Smartphone</span>
            </button>
          </div>

          <button
            onClick={() => loadMiniApp(true)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 border border-white/[0.08] transition-colors text-[11px] font-medium cursor-pointer"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Neu laden</span>
          </button>

          <button
            onClick={() => setIsFullscreen((prev) => !prev)}
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 border border-white/[0.08] transition-colors text-[11px] cursor-pointer"
            title={isFullscreen ? 'Vollbild verlassen' : 'Simulator maximieren'}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Main TelePort Mini-App Viewport */}
      <div
        className={`flex-1 min-h-0 bg-[#080a10] flex items-center justify-center overflow-hidden relative ${
          viewportPreset === 'mobile' || viewportPreset === 'tv' ? 'p-3 sm:p-4' : ''
        }`}
      >
        {isLoading && (
          <div className="absolute inset-0 z-20 bg-[#0b0d13]/85 backdrop-blur-xs flex flex-col items-center justify-center gap-2 text-slate-200">
            <Loader2 className="w-7 h-7 text-[#e50914] animate-spin" />
            <span className="text-xs font-medium tracking-wide">
              TelePort Mini-App wird geladen…
            </span>
          </div>
        )}

        {!isLoading && workerLoadError && !freshOverrideCode && (
          <div className="absolute inset-0 z-20 bg-[#0b0d13]/95 flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-200">
            <span className="text-sm font-semibold text-amber-400">
              Worker-Bundle vorübergehend nicht erreichbar
            </span>
            <span className="text-xs text-slate-400 max-w-md">
              {workerLoadError}
            </span>
            <button
              onClick={() => (onRetryLoadWorker ? onRetryLoadWorker() : loadMiniApp(true))}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#e50914] hover:bg-[#f6121d] text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Erneut laden</span>
            </button>
          </div>
        )}

        <div
          className={`transition-all duration-200 overflow-hidden bg-[#0b0d13] ${
            viewportPreset === 'mobile'
              ? 'w-[390px] max-w-full h-full max-h-[820px] rounded-[26px] border-[5px] border-[#1c2230] ring-1 ring-white/[0.10] shadow-[0_20px_60px_rgba(0,0,0,0.65)]'
              : viewportPreset === 'tv'
                ? 'w-full max-w-[1440px] aspect-video max-h-full rounded-xl border-[3px] border-[#1c2230] ring-1 ring-white/[0.10] shadow-[0_20px_60px_rgba(0,0,0,0.65)]'
                : 'w-full h-full'
          }`}
        >
          <iframe
            ref={iframeRef}
            title="TelePort Telegram Mini-App Simulator"
            srcDoc={srcDocHtml}
            onLoad={focusSimulatorIframe}
            className="w-full h-full border-0 bg-[#0b0d13]"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
          />
        </div>
      </div>
    </div>
  );
};

export default NetflixTmaSimulator;
