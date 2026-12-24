import { type RefObject, useEffect, useRef } from 'react';

import { EASE_OUT, prefersReducedMotion } from '../motion';

const MAX_SCALE = 5;
const TAP_SCALE = 2.5;
// 超過這個距離才算拖曳；太早接手會吃掉按鈕的點擊與長按存圖。
const DRAG_THRESHOLD = 8;
// iOS 從螢幕邊緣滑動是「返回」，交給系統處理。
const EDGE_GUARD = 24;
const VIDEO_CONTROLS_HEIGHT = 80;

type Point = { x: number; y: number };
type View = { scale: number; x: number; y: number };
const IDLE: View = { scale: 1, x: 0, y: 0 };

type Handlers = {
  canGo: (direction: 1 | -1) => boolean;
  /** 換張。from 是放開手指時的位移，軌道由那裡滑回定位。 */
  onGo: (direction: 1 | -1, from: number) => void;
  onDismiss: () => void;
  onZoomChange: (zoomed: boolean) => void;
};

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * useLightboxGestures Hook: 預覽的觸控、滑鼠與滾輪手勢
 * 左右滑換張、下滑關閉、雙指或點兩下縮放、放大後拖曳平移。位移直接寫進元素，不經過 React 重新渲染。
 */
export function useLightboxGestures({ active, mediaKey, stageRef, trackRef, backdropRef, handlers }: {
  active: boolean;
  mediaKey: string;
  stageRef: RefObject<HTMLElement | null>;
  trackRef: RefObject<HTMLElement | null>;
  backdropRef: RefObject<HTMLElement | null>;
  handlers: Handlers;
}) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const viewRef = useRef<View>(IDLE);
  const zoomRef = useRef<(scale: number, at?: Point, animate?: boolean) => void>(() => {});
  const panRef = useRef<(dx: number, dy: number) => boolean>(() => false);
  // 拖曳結束後瀏覽器仍會送出 click，不能當成點背景關閉。
  const draggedRef = useRef(false);

  useEffect(() => {
    const stage = stageRef.current;
    if (!active || !stage) return;

    const image = () => stage.querySelector<HTMLImageElement>('.lightbox-slide[data-current] img.lightbox-media');
    const media = () => stage.querySelector<HTMLElement>('.lightbox-slide[data-current] .lightbox-media');
    viewRef.current = IDLE;
    handlersRef.current.onZoomChange(false);

    const pointers = new Map<number, Point>();
    let mode: 'idle' | 'pending' | 'swipe' | 'dismiss' | 'pan' | 'pinch' = 'idle';
    let start: Point = { x: 0, y: 0 };
    let startTime = 0;
    let startView = IDLE;
    let pinchStart = { distance: 1, center: start };
    let lastTap = { time: 0, x: 0, y: 0 };
    let lastPointerType = '';
    let presses = 0;
    // 換張後舊的那張還留在旁邊當前後張，離開時要把放大的樣式清掉。
    let touched: HTMLElement | null = null;

    const slideCenter = () => {
      const slide = image()?.parentElement?.getBoundingClientRect();
      return slide && { x: slide.left + slide.width / 2, y: slide.top + slide.height / 2 };
    };
    const clamp = (view: View): View => {
      const element = image();
      if (!element) return IDLE;
      const scale = Math.min(MAX_SCALE, Math.max(1, view.scale));
      const box = stage.getBoundingClientRect();
      const center = slideCenter() ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      // 圖片的中心因為頂部按鈕列而不在畫面正中央，兩側能移動的距離要分開算，四個邊才都看得到。
      const limit = (value: number, size: number, middleOffset: number, room: number) => {
        if (size <= room) return 0;
        return Math.min(Math.max(0, size / 2 - middleOffset), Math.max(Math.min(0, room - middleOffset - size / 2), value));
      };
      return {
        scale,
        x: limit(view.x, element.offsetWidth * scale, center.x - box.left, box.width),
        y: limit(view.y, element.offsetHeight * scale, center.y - box.top, box.height)
      };
    };
    const write = (view: View, animate = false) => {
      const element = image();
      if (!element) {
        // 還在載入時放大、之後載入失敗：圖片已經不在，狀態仍要歸零，否則 Esc 只會一直「縮小」。
        if (viewRef.current.scale > 1.01) {
          viewRef.current = IDLE;
          handlersRef.current.onZoomChange(false);
        }
        return;
      }
      const wasZoomed = viewRef.current.scale > 1.01;
      touched = element;
      viewRef.current = view;
      const transform = view.scale === 1 && !view.x && !view.y ? '' : `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
      if (animate && !prefersReducedMotion()) {
        const from = getComputedStyle(element).transform;
        element.style.transform = transform;
        element.animate([{ transform: from }, { transform: transform || 'none' }], { duration: 260, easing: EASE_OUT });
      } else {
        element.getAnimations?.().forEach((animation) => animation.cancel());
        element.style.transform = transform;
      }
      const isZoomed = view.scale > 1.01;
      if (isZoomed !== wasZoomed) handlersRef.current.onZoomChange(isZoomed);
    };
    /** 以畫面上的一點為中心縮放，那一點底下的內容不移動。 */
    const zoomAround = (scale: number, at: Point, base = viewRef.current) => {
      const center = slideCenter() ?? at;
      const point = { x: at.x - center.x, y: at.y - center.y };
      const next = Math.min(MAX_SCALE, Math.max(1, scale));
      const ratio = next / base.scale;
      return { scale: next, x: point.x - (point.x - base.x) * ratio, y: point.y - (point.y - base.y) * ratio };
    };

    zoomRef.current = (scale, at, animate = true) => {
      const box = stage.getBoundingClientRect();
      write(clamp(zoomAround(scale, at ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 })), animate);
    };
    panRef.current = (dx, dy) => {
      if (viewRef.current.scale <= 1.01) return false;
      write(clamp({ ...viewRef.current, x: viewRef.current.x + dx, y: viewRef.current.y + dy }), true);
      return true;
    };

    const setTrack = (x: number) => { if (trackRef.current) trackRef.current.style.transform = x ? `translateX(${x}px)` : ''; };
    const setDismiss = (x: number, y: number) => {
      const element = media();
      if (element) element.style.transform = x || y ? `translate(${x}px, ${y}px) scale(${1 - Math.min(0.25, Math.abs(y) / 1400)})` : '';
      if (backdropRef.current) backdropRef.current.style.opacity = y ? String(Math.max(0.25, 1 - Math.abs(y) / 420)) : '';
    };
    const settle = () => {
      const track = trackRef.current;
      const element = media();
      const animated = !prefersReducedMotion();
      if (mode === 'swipe' && track) {
        const from = track.style.transform || 'none';
        setTrack(0);
        if (animated) track.animate([{ transform: from }, { transform: 'none' }], { duration: 260, easing: EASE_OUT });
      }
      if (mode === 'dismiss' && element) {
        const from = element.style.transform || 'none';
        setDismiss(0, 0);
        if (animated) element.animate([{ transform: from }, { transform: 'none' }], { duration: 260, easing: EASE_OUT });
      }
      if (mode === 'pinch' || mode === 'pan') write(clamp(viewRef.current.scale < 1.08 ? IDLE : viewRef.current), mode === 'pinch');
      mode = 'idle';
    };

    const beginPinch = () => {
      const [a, b] = [...pointers.values()];
      if (!a || !b) return;
      if (mode === 'swipe') setTrack(0);
      if (mode === 'dismiss') setDismiss(0, 0);
      // 影片與載入失敗的項目不能縮放，兩指的動作直接忽略，不要當成滑動。
      if (!image()) { mode = 'idle'; return; }
      mode = 'pinch';
      startView = viewRef.current;
      pinchStart = { distance: Math.max(1, distance(a, b)), center: middle(a, b) };
    };

    const onPointerDown = (event: PointerEvent) => {
      lastPointerType = event.pointerType;
      presses += 1;
      // 滑鼠在預覽區外放開時收不到 pointerup，先清掉同一個指標留下的紀錄。
      pointers.delete(event.pointerId);
      if (!pointers.size) draggedRef.current = false;
      // 影片全螢幕時手勢交給播放器。
      if (document.fullscreenElement || (event.pointerType === 'mouse' && event.button !== 0)) return;
      const target = event.target as HTMLElement;
      if (target.closest('button, a')) return;
      if (target instanceof HTMLVideoElement) {
        // 原生控制列的進度條也是左右拖曳，底部留給它。
        if (event.pointerType === 'mouse' || event.clientY > target.getBoundingClientRect().bottom - VIDEO_CONTROLS_HEIGHT) return;
      }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) {
        mode = 'pending';
        start = { x: event.clientX, y: event.clientY };
        startTime = event.timeStamp;
        startView = viewRef.current;
      } else if (pointers.size === 2) {
        draggedRef.current = true;
        beginPinch();
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;

      if (mode === 'pinch') {
        const [a, b] = [...pointers.values()];
        if (!a || !b) return;
        const center = middle(a, b);
        const zoomed = zoomAround(startView.scale * (distance(a, b) / pinchStart.distance), pinchStart.center, startView);
        write({ ...zoomed, x: zoomed.x + center.x - pinchStart.center.x, y: zoomed.y + center.y - pinchStart.center.y });
        return;
      }
      if (mode === 'pending') {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        const isMouse = event.pointerType === 'mouse';
        draggedRef.current = true;
        if (viewRef.current.scale > 1.01) mode = 'pan';
        else if (isMouse) { mode = 'idle'; return; }
        else if (Math.abs(dx) > Math.abs(dy)) {
          if (start.x < EDGE_GUARD || start.x > window.innerWidth - EDGE_GUARD) { mode = 'idle'; return; }
          mode = 'swipe';
        } else mode = 'dismiss';
        // 確定是拖曳後才擷取指標；按下就擷取會讓按鈕收不到點擊。
        try { stage.setPointerCapture(event.pointerId); } catch { /* 指標已經放開 */ }
      }
      if (mode === 'swipe') {
        const blocked = !handlersRef.current.canGo(dx < 0 ? 1 : -1);
        setTrack(blocked ? dx * 0.28 : dx);
      } else if (mode === 'dismiss') setDismiss(dx * 0.6, dy);
      else if (mode === 'pan') write(clamp({ ...startView, x: startView.x + dx, y: startView.y + dy }));
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;
      if (mode === 'pinch') {
        if (pointers.size) {
          // 放開一指後，剩下那指接著平移，不會突然跳位。
          const [rest] = [...pointers.values()];
          write(clamp(viewRef.current));
          if (viewRef.current.scale > 1.01 && rest) { mode = 'pan'; start = rest; startView = viewRef.current; } else settle();
          return;
        }
        settle();
        return;
      }
      if (pointers.size) return;

      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      const elapsed = Math.max(1, event.timeStamp - startTime);
      if (mode === 'swipe') {
        const direction = dx < 0 ? 1 : -1;
        const far = Math.abs(dx) > stage.clientWidth * 0.22 || (Math.abs(dx) > 24 && Math.abs(dx) / elapsed > 0.45);
        if (far && handlersRef.current.canGo(direction)) {
          mode = 'idle';
          setTrack(0);
          handlersRef.current.onGo(direction, dx);
          return;
        }
      }
      if (mode === 'dismiss' && (Math.abs(dy) > 110 || (Math.abs(dy) > 40 && Math.abs(dy) / elapsed > 0.55))) {
        mode = 'idle';
        handlersRef.current.onDismiss();
        return;
      }
      if (mode === 'pending' && event.pointerType !== 'mouse' && event.target instanceof HTMLImageElement) {
        if (event.timeStamp - lastTap.time < 300 && distance(lastTap, { x: event.clientX, y: event.clientY }) < 30) {
          zoomRef.current(viewRef.current.scale > 1.01 ? 1 : TAP_SCALE, { x: event.clientX, y: event.clientY });
          lastTap = { time: 0, x: 0, y: 0 };
        } else lastTap = { time: event.timeStamp, x: event.clientX, y: event.clientY };
      }
      settle();
    };
    // 系統接手（邊緣返回、長按選單）時一律復原，不當成使用者放開。
    const onPointerCancel = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;
      if (!pointers.size) settle();
    };

    const onDoubleClick = (event: MouseEvent) => {
      // 觸控點兩下之後瀏覽器也會送出 dblclick，上面已經處理過。
      // 只按過一下，代表第一下是在縮圖上打開預覽。
      if (lastPointerType !== 'mouse' || presses < 2 || !(event.target instanceof HTMLImageElement)) return;
      zoomRef.current(viewRef.current.scale > 1.01 ? 1 : TAP_SCALE, { x: event.clientX, y: event.clientY });
    };
    const onWheel = (event: WheelEvent) => {
      if (!image()) return;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      // Ctrl+滾輪與觸控板雙指縮放會放大整頁，要在這裡攔下；React 的 onWheel 是 passive，攔不住。
      if (event.ctrlKey) {
        event.preventDefault();
        // 觸控板一次只送幾個單位，滑鼠滾輪一格約 100；設上限，兩者的手感才接近。
        const delta = Math.max(-25, Math.min(25, event.deltaY * unit));
        zoomRef.current(viewRef.current.scale * Math.exp(-delta * 0.01), { x: event.clientX, y: event.clientY }, false);
      } else if (viewRef.current.scale > 1.01) {
        event.preventDefault();
        write(clamp({ ...viewRef.current, x: viewRef.current.x - event.deltaX * unit, y: viewRef.current.y - event.deltaY * unit }));
      }
    };
    // 轉向或調整視窗後，放大的照片要重新對回畫面內。
    const onResize = () => { if (viewRef.current.scale > 1.01) write(clamp(viewRef.current)); };
    const preventNativeGesture = (event: Event) => event.preventDefault();

    stage.addEventListener('pointerdown', onPointerDown);
    stage.addEventListener('pointermove', onPointerMove);
    stage.addEventListener('pointerup', onPointerUp);
    stage.addEventListener('pointercancel', onPointerCancel);
    stage.addEventListener('dblclick', onDoubleClick);
    stage.addEventListener('wheel', onWheel, { passive: false });
    stage.addEventListener('gesturestart', preventNativeGesture);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (touched) touched.style.transform = '';
      stage.removeEventListener('pointerdown', onPointerDown);
      stage.removeEventListener('pointermove', onPointerMove);
      stage.removeEventListener('pointerup', onPointerUp);
      stage.removeEventListener('pointercancel', onPointerCancel);
      stage.removeEventListener('dblclick', onDoubleClick);
      stage.removeEventListener('wheel', onWheel);
      stage.removeEventListener('gesturestart', preventNativeGesture);
      zoomRef.current = () => {};
      panRef.current = () => false;
    };
  }, [active, mediaKey, stageRef, trackRef, backdropRef]);

  return {
    toggleZoom: () => zoomRef.current(viewRef.current.scale > 1.01 ? 1 : TAP_SCALE),
    zoomBy: (factor: number) => zoomRef.current(viewRef.current.scale * factor),
    resetZoom: () => zoomRef.current(1),
    panBy: (dx: number, dy: number) => panRef.current(dx, dy),
    /** 讀取後即清除：這次 click 是不是拖曳留下的。 */
    consumeDrag: () => {
      const dragged = draggedRef.current;
      draggedRef.current = false;
      return dragged;
    }
  };
}
