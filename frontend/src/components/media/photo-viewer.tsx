import { ChevronLeft, ChevronRight, Download, ImageIcon, Maximize, Minus, Plus, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { createContext, useContext, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { AppLoader } from "@/components/ui/app-loader";
import { Button } from "@/components/ui/button";
import { describeApiError } from "@/lib/api";
import { saveFile } from "@/lib/media-utils";

export interface ViewablePhoto {
  id: string;
  name: string;
  thumbnail: string;
  load?: (signal: AbortSignal) => Promise<Blob>;
}

type Gallery = { photos: ViewablePhoto[]; start: number; returnFocus: HTMLElement | null };
const ViewerContext = createContext<((photos: ViewablePhoto[], first?: string) => void) | null>(null);

export function usePhotoViewer() {
  const viewer = useContext(ViewerContext);
  if (!viewer) throw new Error("Photo viewer provider is missing.");
  return viewer;
}

export function PhotoViewerProvider({ children }: { children: ReactNode }) {
  const [gallery, setGallery] = useState<Gallery | null>(null);
  function open(photos: ViewablePhoto[], first?: string) {
    if (!photos.length) return;
    setGallery({
      photos, start: Math.max(photos.findIndex(photo => photo.id === first), 0),
      returnFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    });
  }
  return <ViewerContext.Provider value={open}>
    {children}
    {gallery && <PhotoGallery gallery={gallery} close={() => setGallery(null)} />}
  </ViewerContext.Provider>;
}

type Point = { x: number; y: number };
const zero = { x: 0, y: 0 };
const bounded = (value: number, maximum: number) => Math.min(maximum, Math.max(-maximum, value));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function PhotoGallery({ gallery, close }: { gallery: Gallery; close: () => void }) {
  const [index, setIndex] = useState(gallery.start);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<Point>(zero);
  const [source, setSource] = useState("");
  const [blob, setBlob] = useState<Blob>();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [dragging, setDragging] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const points = useRef(new Map<number, Point>());
  const gesture = useRef<{ start: Point; origin: Point; pinch: number; initialZoom: number } | null>(null);
  const zoomAt = useRef(1);
  const photo = gallery.photos[index];

  useEffect(() => {
    const controller = new AbortController();
    let localUrl = "";
    setReady(false);
    setError("");
    setSource("");
    setBlob(undefined);
    if (!photo.load) {
      setSource(photo.thumbnail + (retry ? `${photo.thumbnail.includes("?") ? "&" : "?"}viewer=${retry}` : ""));
    } else {
      void photo.load(controller.signal).then(value => {
        if (controller.signal.aborted) return;
        localUrl = URL.createObjectURL(value);
        setBlob(value);
        setSource(localUrl);
      }).catch(failure => { if (!controller.signal.aborted) setError(describeApiError(failure)); });
    }
    return () => {
      controller.abort();
      if (localUrl) URL.revokeObjectURL(localUrl);
    };
  }, [photo, retry]);

  function clamp(point: Point, scale: number): Point {
    if (!stage.current || !image.current || scale === 1) return zero;
    const horizontal = Math.max(0, (image.current.clientWidth * scale - stage.current.clientWidth) / 2);
    const vertical = Math.max(0, (image.current.clientHeight * scale - stage.current.clientHeight) / 2);
    return { x: bounded(point.x, horizontal), y: bounded(point.y, vertical) };
  }

  function resize(target: number) {
    const scale = Math.max(1, Math.min(4, target));
    zoomAt.current = scale;
    setZoom(scale);
    setOffset(point => clamp(point, scale));
  }

  useEffect(() => {
    const viewport = stage.current;
    if (!viewport) return;
    function wheel(event: WheelEvent) {
      if (!image.current?.complete) return;
      event.preventDefault();
      resize(zoomAt.current + (event.deltaY < 0 ? .18 : -.18));
    }
    function fitBounds() {
      setOffset(point => clamp(point, zoomAt.current));
    }
    viewport.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("resize", fitBounds);
    return () => {
      viewport.removeEventListener("wheel", wheel);
      window.removeEventListener("resize", fitBounds);
    };
  }, []);

  function show(next: number) {
    if (next < 0 || next >= gallery.photos.length || next === index) return;
    points.current.clear();
    gesture.current = null;
    setDragging(false);
    setReady(false);
    setBlob(undefined);
    setSource("");
    resize(1);
    setRetry(0);
    setIndex(next);
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!ready || (event.pointerType === "mouse" && event.button !== 0)) return;
    const point = { x: event.clientX, y: event.clientY };
    points.current.set(event.pointerId, point);
    event.currentTarget.setPointerCapture(event.pointerId);
    const [first, second] = points.current.values();
    gesture.current = { start: first, origin: offset, pinch: second ? distance(first, second) : 0, initialZoom: zoomAt.current };
    setDragging(zoomAt.current > 1 || !!second);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    if (!current || !points.current.has(event.pointerId)) return;
    const point = { x: event.clientX, y: event.clientY };
    points.current.set(event.pointerId, point);
    const [first, second] = points.current.values();
    if (second && current.pinch > 0) {
      resize(current.initialZoom * distance(first, second) / current.pinch);
    } else if (zoomAt.current > 1 && !current.pinch) {
      setOffset(clamp({ x: current.origin.x + point.x - current.start.x, y: current.origin.y + point.y - current.start.y }, zoomAt.current));
    }
  }

  function stop(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    if (!points.current.delete(event.pointerId)) return;
    const current = gesture.current;
    if (points.current.size) return;
    gesture.current = null;
    setDragging(false);
    if (!cancelled && current && !current.pinch && zoomAt.current === 1 && event.pointerType === "touch") {
      const across = event.clientX - current.start.x;
      if (Math.abs(across) > 55 && Math.abs(event.clientY - current.start.y) < 65) show(index + (across < 0 ? 1 : -1));
    }
  }

  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="photo-overlay" />
      <Dialog.Content className="photo-gallery" onCloseAutoFocus={event => {
        event.preventDefault();
        if (gallery.returnFocus?.isConnected) gallery.returnFocus.focus();
      }} onKeyDown={event => {
        if (event.key === "ArrowLeft") { event.preventDefault(); show(index - 1); }
        if (event.key === "ArrowRight") { event.preventDefault(); show(index + 1); }
        if (event.key === "+" || event.key === "=") resize(zoom + .5);
        if (event.key === "-") resize(zoom - .5);
        if (event.key === "0") resize(1);
      }}>
        <header className="photo-gallery-header">
          <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="Close photo viewer"><X size={22} /></Button></Dialog.Close>
          <div className="photo-gallery-title"><Dialog.Title title={photo.name}>{photo.name}</Dialog.Title>
            <Dialog.Description>{gallery.photos.length > 1 ? `${index + 1} of ${gallery.photos.length} photos` : "Photo viewer"}</Dialog.Description>
          </div>
          {photo.load && <Button variant="ghost" size="icon" disabled={!blob} aria-label="Download photo" title="Download photo"
            onClick={() => blob && saveFile(blob, photo.name)}><Download size={19} /></Button>}
        </header>
        <div className="photo-gallery-body">
          <div ref={stage} className="photo-stage" data-zoomed={zoom > 1 || undefined} data-dragging={dragging || undefined}
            onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={event => stop(event, true)}
            onDoubleClick={() => { if (ready) resize(zoomAt.current > 1 ? 1 : 2); }}>
            {source && !error && <img draggable={false} src={source} ref={image} alt={photo.name}
              onLoad={() => setReady(true)} onError={() => setError("This photo could not be opened.")}
              data-ready={ready || undefined} style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }} />}
            {!ready && !error && <AppLoader label="Opening photo" />}
            {error && <div className="photo-stage-error" role="alert"><ImageIcon size={28} /><p>{error}</p>
              <Button variant="outline" onClick={() => setRetry(value => value + 1)}>Try again</Button></div>}
          </div>
          {gallery.photos.length > 1 && <div className="photo-gallery-arrows">
            <Button variant="ghost" size="icon" disabled={index === 0} aria-label="Previous photo" onClick={() => show(index - 1)}><ChevronLeft size={24} /></Button>
            <Button variant="ghost" size="icon" disabled={index === gallery.photos.length - 1} aria-label="Next photo" onClick={() => show(index + 1)}><ChevronRight size={24} /></Button>
          </div>}
        </div>
        <footer className="photo-gallery-footer">
          <div className="photo-zoom" aria-label="Zoom controls" role="group">
            <Button variant="ghost" size="icon" disabled={!ready || zoom <= 1} aria-label="Zoom out" onClick={() => resize(zoom - .5)}><Minus size={18} /></Button>
            <Button variant="ghost" size="small" disabled={!ready} aria-label="Fit photo to screen" title="Fit to screen"
              onClick={() => resize(1)}><Maximize size={15} />{Math.round(zoom * 100)}%</Button>
            <Button variant="ghost" size="icon" disabled={!ready || zoom >= 4} aria-label="Zoom in" onClick={() => resize(zoom + .5)}><Plus size={18} /></Button>
          </div>
          {gallery.photos.length > 1 && <nav className="photo-filmstrip" aria-label="Photos in this chat">
            {gallery.photos.slice(Math.max(0, index - 3), index + 4).map(item => (
              <button key={item.id} type="button" aria-label={`Open ${item.name}`} aria-current={item.id === photo.id ? "true" : undefined}
                onClick={() => show(gallery.photos.indexOf(item))}>
                <img src={item.thumbnail} alt="" draggable={false} />
              </button>
            ))}
          </nav>}
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
