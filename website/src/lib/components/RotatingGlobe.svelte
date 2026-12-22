<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { feature } from 'topojson-client';
  import { geoCentroid, geoContains, geoGraticule10, geoOrthographic, geoPath, type GeoPath } from 'd3-geo';
  import { scaleLinear } from 'd3-scale';
  import iso3166 from 'iso-3166-1';
  import worldAtlas from 'world-atlas/countries-110m.json';
  import type { MapResponse } from '#lib/types/public.ts';
  import AnimatedNumber from '#lib/components/AnimatedNumber.svelte';

  type WorldFeature = {
    id?: string | number;
    geometry: unknown;
    properties?: { name?: string };
  };

  type HoveredCountry = {
    id: number;
    name: string;
    count: number;
    x: number;
    y: number;
    alignRight: boolean;
  };

  type FocusAnimation = {
    startRotation: number;
    startLatitude: number;
    targetRotation: number;
    targetLatitude: number;
    startedAt: number;
    durationMs: number;
  };

  const viewSize = 640;
  const BASE_SCALE = viewSize * 0.425;
  const DEFAULT_ROTATION = -24;
  const DEFAULT_LATITUDE = -14;

  const DRAG_SENSITIVITY = 0.24;
  const MIN_LATITUDE = -75;
  const MAX_LATITUDE = 75;
  const POLE_RESET_THRESHOLD = 62;
  const POLE_RESET_DELAY_MS = 1000;
  const DRAG_CLICK_THRESHOLD_PX = 4;

  const INERTIA_DECAY_PER_SECOND = 0.18;
  const INERTIA_STOP_VELOCITY = 2.8;
  const FOCUS_DURATION_MS = 440;

  const projection = geoOrthographic()
    .translate([viewSize / 2, viewSize / 2])
    .scale(BASE_SCALE)
    .clipAngle(90)
    .precision(0);
  const SPHERE = { type: 'Sphere' } as never;
  const GRATICULE = geoGraticule10() as never;
  /* Auto-spin redraws at 30 fps. Drag, inertia and focus moves use every frame. */
  const SPIN_FRAME_MS = 32;

  let canvasEl: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let path: GeoPath | null = null;
  let fills: { atmosphere: CanvasGradient; base: CanvasGradient; shine: CanvasGradient } | null = null;

  export let mapData: MapResponse | null = null;
  export let ariaLabel = 'Country-level extension usage globe';
  export let className = '';
  export let rotationSpeed = 12;
  export let tooltipAnimated = true;

  let countries: WorldFeature[] = [];
  let featureByCountryId = new Map<number, WorldFeature>();
  let countByCountryId = new Map<number, number>();
  let nameByCountryId = new Map<number, string>();
  let colorScale = scaleLinear<string>().domain([0, 1]).range(['#d6ece0', '#146d46']);

  let rotation = DEFAULT_ROTATION;
  let latitude = DEFAULT_LATITUDE;
  let autoSpinDirection: 1 | -1 = 1;
  let poleResetTimer: ReturnType<typeof setTimeout> | null = null;

  let animationFrameId = 0;
  let lastAnimationTs = 0;
  let focusAnimation: FocusAnimation | null = null;
  let inertiaActive = false;
  let velocityLon = 0;
  let velocityLat = 0;

  let hoveredCountry: HoveredCountry | null = null;
  let selectedCountryId: number | null = null;

  let isDragging = false;
  let dragPointerId: number | null = null;
  let dragMoved = false;
  let suppressNextClick = false;
  let lastDragTs = 0;
  let lastDragX = 0;
  let lastDragY = 0;

  $: syncMapCounts(mapData);
  $: countryList = [...countByCountryId].sort((a, b) => b[1] - a[1]);
  // Redraw when data, selection or hover changes while the loop is parked.
  $: countByCountryId, selectedCountryId, hoveredCountry, draw();

  function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
  }

  function normalizeAngle(value: number): number {
    const normalized = value % 360;
    return normalized < 0 ? normalized + 360 : normalized;
  }

  function shortestAngleDelta(from: number, to: number): number {
    return ((to - from + 540) % 360) - 180;
  }

  function easeOutCubic(t: number): number {
    return 1 - Math.pow(1 - t, 3);
  }

  function toNumericCountryId(countryCode: string): number | null {
    const normalized = countryCode.trim().toUpperCase();
    if (!normalized) return null;
    const resolved = iso3166.whereAlpha2(normalized);
    if (!resolved?.numeric) return null;
    const numeric = Number(resolved.numeric);
    if (!Number.isFinite(numeric)) return null;
    return numeric;
  }

  function numericIdToName(numericId: number): string {
    const cached = nameByCountryId.get(numericId);
    if (cached) return cached;
    const resolved = iso3166.whereNumeric(String(numericId).padStart(3, '0'));
    if (resolved?.country) {
      nameByCountryId.set(numericId, resolved.country);
      return resolved.country;
    }
    return 'Unknown';
  }

  function buildWorldGeometry(): void {
    const topology = worldAtlas as Record<string, unknown>;
    const objects = topology.objects as Record<string, unknown>;
    const countriesObject = objects?.countries;
    if (!countriesObject) return;

    const collection = feature(topology as never, countriesObject as never) as { features?: WorldFeature[] };
    countries = Array.isArray(collection.features) ? collection.features : [];

    const nextFeatures = new Map<number, WorldFeature>();
    for (const item of countries) {
      const id = Number(item.id);
      if (!Number.isFinite(id)) continue;
      nextFeatures.set(id, item);
    }
    featureByCountryId = nextFeatures;
  }

  function applyProjection(): void {
    projection.rotate([rotation, latitude, 0]);
    draw();
  }

  function setupCanvas(): void {
    if (!canvasEl) return;
    ctx = canvasEl.getContext('2d');
    if (!ctx) return;
    path = geoPath(projection, ctx);
    const gradient = (cx: number, cy: number, r: number, stops: [number, string][]) => {
      const g = ctx!.createRadialGradient(cx, cy, 0, cx, cy, r);
      for (const [at, color] of stops) g.addColorStop(at, color);
      return g;
    };
    fills = {
      atmosphere: gradient(320, 320, BASE_SCALE * 1.12, [[0.72, 'rgba(21,104,68,0)'], [1, 'rgba(21,104,68,0.25)']]),
      base: gradient(228, 211, BASE_SCALE * 1.48, [[0, '#f8fcfa'], [0.58, '#d8e9df'], [1, '#bed6ca']]),
      shine: gradient(196, 179, BASE_SCALE * 1.24, [[0, 'rgba(255,255,255,0.34)'], [0.45, 'rgba(255,255,255,0.05)'], [1, 'rgba(255,255,255,0)']])
    };
    resizeCanvas();
  }

  function resizeCanvas(): void {
    if (!canvasEl) return;
    const px = Math.round(canvasEl.clientWidth * Math.min(window.devicePixelRatio || 1, 2));
    if (px > 0 && canvasEl.width !== px) {
      canvasEl.width = px;
      canvasEl.height = px;
    }
    draw();
  }

  function shape(object: never, fill: string | CanvasGradient | null, stroke: string | null, width = 0): void {
    ctx!.beginPath();
    path!(object);
    if (fill) {
      ctx!.fillStyle = fill;
      ctx!.fill();
    }
    if (stroke) {
      ctx!.strokeStyle = stroke;
      ctx!.lineWidth = width;
      ctx!.stroke();
    }
  }

  function draw(): void {
    if (!ctx || !path || !fills || !canvasEl) return;
    const scale = canvasEl.width / viewSize;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, viewSize, viewSize);
    shape(SPHERE, fills.atmosphere, null);
    shape(SPHERE, fills.base, null);
    shape(GRATICULE, null, 'rgba(36,89,61,0.17)', 0.65);
    // One path per colour: a fill and stroke per country costs far more.
    const groups = new Map<string, WorldFeature[]>();
    for (const item of countries) {
      const key = `${fillForCountry(item.id)}|${strokeForCountry(item.id)}`;
      const group = groups.get(key);
      if (group) group.push(item);
      else groups.set(key, [item]);
    }
    for (const [key, features] of groups) {
      const [fill, stroke] = key.split('|');
      shape({ type: 'FeatureCollection', features } as never, fill, stroke, 0.72);
    }
    for (const [id, width] of [[hoveredCountry?.id, 1.16], [selectedCountryId, 1.34]] as const) {
      const item = id == null ? undefined : featureByCountryId.get(id);
      if (item) shape(item as never, null, '#0f5f3b', width);
    }
    shape(SPHERE, fills.shine, null);
    shape(SPHERE, null, 'rgba(17,67,43,0.24)', 1.2);
  }

  function countryAt(event: MouseEvent): WorldFeature | null {
    if (!canvasEl) return null;
    const rect = canvasEl.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * viewSize;
    const y = ((event.clientY - rect.top) / rect.height) * viewSize;
    if (Math.hypot(x - viewSize / 2, y - viewSize / 2) > BASE_SCALE) return null;
    const point = projection.invert?.([x, y]);
    if (!point) return null;
    return countries.find((item) => geoContains(item as never, point)) ?? null;
  }

  function syncMapCounts(source: MapResponse | null): void {
    const next = new Map<number, number>();
    let maxCount = 1;

    if (source) {
      for (const item of source.countries) {
        const id = toNumericCountryId(item.countryCode);
        const count = Math.max(0, item.count || 0);
        if (id == null || count <= 0) continue;
        next.set(id, count);
        maxCount = Math.max(maxCount, count);
      }
    }

    countByCountryId = next;
    colorScale = scaleLinear<string>().domain([0, maxCount]).range(['#d6ece0', '#146d46']);

    if (selectedCountryId != null && (next.get(selectedCountryId) ?? 0) < 1) {
      selectedCountryId = null;
    }
  }

  function startFocusToCountry(id: number): void {
    const item = featureByCountryId.get(id);
    if (!item) return;

    const [lon, lat] = geoCentroid(item as never);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;

    const targetRotation = normalizeAngle(-lon);
    const targetLatitude = clamp(-lat, MIN_LATITUDE, MAX_LATITUDE);
    const directionDelta = shortestAngleDelta(rotation, targetRotation);

    if (Math.abs(directionDelta) > 0.2) {
      autoSpinDirection = directionDelta >= 0 ? 1 : -1;
    }

    focusAnimation = {
      startRotation: rotation,
      startLatitude: latitude,
      targetRotation,
      targetLatitude,
      startedAt: performance.now(),
      durationMs: FOCUS_DURATION_MS
    };

    inertiaActive = false;
    velocityLon = 0;
    velocityLat = 0;
  }

  function clearSelectedCountry(): void {
    selectedCountryId = null;
  }

  function clearPoleResetTimer(): void {
    if (poleResetTimer) {
      clearTimeout(poleResetTimer);
      poleResetTimer = null;
    }
  }

  function schedulePoleResetIfNeeded(): void {
    clearPoleResetTimer();
    if (Math.abs(latitude) < POLE_RESET_THRESHOLD) return;

    poleResetTimer = setTimeout(() => {
      if (isDragging) return;

      focusAnimation = {
        startRotation: rotation,
        startLatitude: latitude,
        targetRotation: normalizeAngle(DEFAULT_ROTATION),
        targetLatitude: DEFAULT_LATITUDE,
        startedAt: performance.now(),
        durationMs: FOCUS_DURATION_MS + 220
      };

      inertiaActive = false;
      velocityLon = 0;
      velocityLat = 0;
      poleResetTimer = null;
    }, POLE_RESET_DELAY_MS);
  }

  function startRotationLoop(): void {
    const animate = (timestamp: number) => {
      if (lastAnimationTs === 0) lastAnimationTs = timestamp;
      const elapsed = (timestamp - lastAnimationTs) / 1000;
      lastAnimationTs = timestamp;

      const spinning = !focusAnimation && !inertiaActive && !isDragging;
      if (spinning && elapsed * 1000 < SPIN_FRAME_MS) {
        lastAnimationTs = timestamp - elapsed * 1000;
        animationFrameId = scheduleAnimationFrame(animate);
        return;
      }

      let changed = false;

      if (focusAnimation) {
        const progress = clamp((timestamp - focusAnimation.startedAt) / focusAnimation.durationMs, 0, 1);
        const eased = easeOutCubic(progress);

        rotation = normalizeAngle(
          focusAnimation.startRotation +
            shortestAngleDelta(focusAnimation.startRotation, focusAnimation.targetRotation) * eased
        );
        latitude =
          focusAnimation.startLatitude +
          (focusAnimation.targetLatitude - focusAnimation.startLatitude) * eased;
        changed = true;

        if (progress >= 1) {
          focusAnimation = null;
        }
      } else if (!isDragging && inertiaActive) {
        rotation = normalizeAngle(rotation + velocityLon * elapsed);
        latitude = clamp(latitude + velocityLat * elapsed, MIN_LATITUDE, MAX_LATITUDE);

        const decay = Math.pow(INERTIA_DECAY_PER_SECOND, elapsed);
        velocityLon *= decay;
        velocityLat *= decay;
        changed = true;

        if (Math.abs(velocityLon) < INERTIA_STOP_VELOCITY && Math.abs(velocityLat) < INERTIA_STOP_VELOCITY) {
          if (Math.abs(velocityLon) > 0.05) {
            autoSpinDirection = velocityLon >= 0 ? 1 : -1;
          }
          inertiaActive = false;
          velocityLon = 0;
          velocityLat = 0;
        }
      } else if (!isDragging && !isScrolling(timestamp)) {
        rotation = normalizeAngle(rotation + autoSpinDirection * rotationSpeed * elapsed);
        changed = true;
      }

      if (changed) applyProjection();
      animationFrameId = scheduleAnimationFrame(animate);
    };

    applyProjection();
    animationFrameId = scheduleAnimationFrame(animate);
  }

  function scheduleAnimationFrame(callback: FrameRequestCallback): number {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      return 0;
    }
    return window.requestAnimationFrame(callback);
  }

  function stopRotationLoop(): void {
    if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function' && animationFrameId) {
      window.cancelAnimationFrame(animationFrameId);
    }
    animationFrameId = 0;
    lastAnimationTs = 0;
  }

  function fillForCountry(rawId: string | number | undefined): string {
    const id = Number(rawId);
    if (!Number.isFinite(id)) return '#edf4ef';
    const count = countByCountryId.get(id);
    if (!count) return '#edf4ef';
    return colorScale(count);
  }

  function strokeForCountry(rawId: string | number | undefined): string {
    const id = Number(rawId);
    if (!Number.isFinite(id)) return '#cfe1d6';
    if (selectedCountryId === id) return '#0f5f3b';
    return countByCountryId.has(id) ? '#4a9e74' : '#cfe1d6';
  }

  function handlePointerHover(event: MouseEvent): void {
    if (isDragging) return;

    const id = Number(countryAt(event)?.id);
    const count = Number.isFinite(id) ? countByCountryId.get(id) ?? 0 : 0;
    if (count < 1 || !shellEl) {
      hoveredCountry = null;
      return;
    }

    const shellRect = shellEl.getBoundingClientRect();
    const mouseX = event.clientX - shellRect.left;
    const mouseY = event.clientY - shellRect.top;
    const tooltipWidth = 170;
    const offset = 16;
    const showLeft = mouseX + tooltipWidth + offset > shellRect.width;

    hoveredCountry = {
      id,
      name: numericIdToName(id),
      count,
      x: showLeft ? mouseX - offset : mouseX + offset,
      y: mouseY,
      alignRight: showLeft
    };
  }

  function clearHover(): void {
    hoveredCountry = null;
  }

  function handleCountryClick(event: MouseEvent): void {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    if (isDragging) return;

    const id = Number(countryAt(event)?.id);
    const count = Number.isFinite(id) ? countByCountryId.get(id) ?? 0 : 0;
    if (!Number.isFinite(id) || count < 1) return;

    hoveredCountry = null;

    if (selectedCountryId === id) {
      clearSelectedCountry();
      return;
    }

    selectedCountryId = id;
    startFocusToCountry(id);
  }

  function startDrag(event: PointerEvent): void {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (dragPointerId != null && dragPointerId !== event.pointerId) return;

    clearPoleResetTimer();
    hoveredCountry = null;
    suppressNextClick = false;

    const target = event.currentTarget as HTMLElement | null;
    target?.setPointerCapture(event.pointerId);

    isDragging = true;
    dragPointerId = event.pointerId;
    dragMoved = false;
    lastDragTs = event.timeStamp || performance.now();
    lastDragX = event.clientX;
    lastDragY = event.clientY;
    inertiaActive = false;
    focusAnimation = null;
    velocityLon = 0;
    velocityLat = 0;
  }

  function dragGlobe(event: PointerEvent): void {
    if (!isDragging || dragPointerId !== event.pointerId) return;

    const dx = event.clientX - lastDragX;
    const dy = event.clientY - lastDragY;
    if (dx === 0 && dy === 0) return;
    lastDragX = event.clientX;
    lastDragY = event.clientY;

    if (Math.hypot(dx, dy) > DRAG_CLICK_THRESHOLD_PX) {
      dragMoved = true;
    }

    const deltaLon = dx * DRAG_SENSITIVITY;
    const deltaLat = -dy * DRAG_SENSITIVITY;

    rotation = normalizeAngle(rotation + deltaLon);
    latitude = clamp(latitude + deltaLat, MIN_LATITUDE, MAX_LATITUDE);
    applyProjection();

    if (Math.abs(dx) > 0.25) {
      autoSpinDirection = dx >= 0 ? 1 : -1;
    }

    const timestamp = event.timeStamp || performance.now();
    const elapsed = Math.max((timestamp - lastDragTs) / 1000, 1 / 240);
    lastDragTs = timestamp;

    const instantaneousLonVelocity = deltaLon / elapsed;
    const instantaneousLatVelocity = deltaLat / elapsed;
    velocityLon = velocityLon * 0.72 + instantaneousLonVelocity * 0.28;
    velocityLat = velocityLat * 0.72 + instantaneousLatVelocity * 0.28;
  }

  function endDrag(event: PointerEvent): void {
    if (dragPointerId !== event.pointerId) return;

    const target = event.currentTarget as HTMLElement | null;
    if (target && target.hasPointerCapture(event.pointerId)) {
      target.releasePointerCapture(event.pointerId);
    }

    if (dragPointerId != null) {
      suppressNextClick = dragMoved;
      if (Math.abs(velocityLon) > INERTIA_STOP_VELOCITY || Math.abs(velocityLat) > INERTIA_STOP_VELOCITY) {
        inertiaActive = true;
      } else {
        inertiaActive = false;
        velocityLon = 0;
        velocityLat = 0;
      }
    }

    isDragging = false;
    dragPointerId = null;
    schedulePoleResetIfNeeded();
  }

  function handleLostPointerCapture(event: PointerEvent): void {
    if (dragPointerId === event.pointerId) {
      isDragging = false;
      dragPointerId = null;
      dragMoved = false;
      schedulePoleResetIfNeeded();
    }
  }

  function handleKeyboard(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    let handled = true;

    switch (event.key) {
      case 'ArrowLeft':
        rotation = normalizeAngle(rotation - 9);
        autoSpinDirection = -1;
        focusAnimation = null;
        inertiaActive = false;
        break;
      case 'ArrowRight':
        rotation = normalizeAngle(rotation + 9);
        autoSpinDirection = 1;
        focusAnimation = null;
        inertiaActive = false;
        break;
      case 'ArrowUp':
        latitude = clamp(latitude + 6, MIN_LATITUDE, MAX_LATITUDE);
        focusAnimation = null;
        inertiaActive = false;
        break;
      case 'ArrowDown':
        latitude = clamp(latitude - 6, MIN_LATITUDE, MAX_LATITUDE);
        focusAnimation = null;
        inertiaActive = false;
        break;
      case 'Escape':
        clearSelectedCountry();
        hoveredCountry = null;
        break;
      default:
        handled = false;
    }

    if (!handled) return;
    event.preventDefault();

    if (event.key.startsWith('Arrow')) {
      applyProjection();
    }
  }

  function downloadLabel(count: number): string {
    return count === 1 ? 'Download' : 'Downloads';
  }

  /* Scroll performance: the loop runs only while the globe is on screen and
     the tab is visible, and the auto-spin pauses while the page scrolls
     (drag, inertia and focus moves still run). It draws on a canvas, because
     rewriting ~180 SVG country paths per frame saturated phone CPUs. */
  const SCROLL_PAUSE_MS = 180;
  let lastScrollAt = -Infinity;
  let onScreen = false;
  let shellEl: HTMLDivElement | null = null;

  function isScrolling(timestamp: number): boolean {
    return timestamp - lastScrollAt < SCROLL_PAUSE_MS;
  }

  function syncLoop(): void {
    const shouldRun = onScreen && document.visibilityState === 'visible';
    if (shouldRun && !animationFrameId) startRotationLoop();
    else if (!shouldRun && animationFrameId) stopRotationLoop();
  }

  onMount(() => {
    buildWorldGeometry();
    setupCanvas();
    applyProjection();
    const resize = 'ResizeObserver' in window && canvasEl ? new ResizeObserver(resizeCanvas) : null;
    if (canvasEl) resize?.observe(canvasEl);
    const onScroll = () => {
      lastScrollAt = performance.now();
    };
    const onVisibility = () => syncLoop();
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    const observer =
      shellEl && 'IntersectionObserver' in window
        ? new IntersectionObserver((entries) => {
            onScreen = entries.some((entry) => entry.isIntersecting);
            syncLoop();
          })
        : null;
    if (observer && shellEl) observer.observe(shellEl);
    else {
      onScreen = true;
      syncLoop();
    }
    return () => {
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onVisibility);
      observer?.disconnect();
      resize?.disconnect();
    };
  });

  onDestroy(() => {
    clearPoleResetTimer();
    stopRotationLoop();
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex a11y_no_noninteractive_element_interactions -->
<div
  bind:this={shellEl}
  class={`globe-shell ${className}`.trim()}
  class:dragging={isDragging}
  role="region"
  tabindex="0"
  aria-label={ariaLabel}
  on:mouseleave={clearHover}
  on:click={handleCountryClick}
  on:keydown={handleKeyboard}
  on:pointerdown={startDrag}
  on:pointermove={dragGlobe}
  on:pointerup={endDrag}
  on:pointercancel={endDrag}
  on:lostpointercapture={handleLostPointerCapture}
>
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions -->
  <!-- svelte-ignore a11y_no_interactive_element_to_noninteractive_role -->
  <canvas
    bind:this={canvasEl}
    role="img"
    aria-label={ariaLabel}
    class:pointing={hoveredCountry !== null}
    on:mousemove={handlePointerHover}
  ></canvas>
  <ul class="sr-only">
    {#each countryList as [id, count] (id)}
      <li>{numericIdToName(id)}: {count} {downloadLabel(count)}</li>
    {/each}
  </ul>

  {#if hoveredCountry}
    <div
      class="map-tooltip"
      class:align-right={hoveredCountry.alignRight}
      style="left: {hoveredCountry.x}px; top: {hoveredCountry.y}px"
    >
      <strong>{hoveredCountry.name}</strong>
      <span>
        <AnimatedNumber value={hoveredCountry.count} animated={tooltipAnimated} />
        {' '}
        {downloadLabel(hoveredCountry.count)}
      </span>
    </div>
  {/if}
</div>

<style>
  .globe-shell {
    position: relative;
    border: 0;
    border-radius: 22px;
    background: transparent;
    box-shadow: none;
    padding: 0;
    overflow: hidden;
    cursor: grab;
    user-select: none;
    touch-action: pan-y;
    isolation: isolate;
    z-index: 2;
    outline: none;
  }

  .globe-shell:focus-visible {
    box-shadow: 0 0 0 2px rgba(26, 139, 85, 0.45);
  }

  .globe-shell.dragging {
    cursor: grabbing;
  }

  .globe-shell canvas {
    width: 100%;
    display: block;
    aspect-ratio: 1 / 1;
  }

  .globe-shell canvas.pointing {
    cursor: pointer;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .map-tooltip {
    position: absolute;
    transform: translateY(-50%);
    background: #102d1f;
    color: #f3fff9;
    border-radius: 10px;
    padding: 8px 10px;
    box-shadow: 0 10px 24px rgba(15, 20, 25, 0.25);
    display: grid;
    gap: 2px;
    pointer-events: none;
    min-width: 145px;
    z-index: 4;
  }

  .map-tooltip.align-right {
    transform: translate(-100%, -50%);
  }

  .map-tooltip strong {
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.01em;
  }

  .map-tooltip span {
    font-size: 11px;
    color: rgba(230, 255, 242, 0.9);
    font-weight: 600;
  }

  @media (max-width: 700px) {
    .globe-shell {
      border-radius: 18px;
    }
  }
</style>
