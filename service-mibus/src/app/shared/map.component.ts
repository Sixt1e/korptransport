import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, effect, input, output, viewChild
} from '@angular/core';
import * as L from 'leaflet';

export interface LatLon { lat: number; lon: number; }

export interface MapStop {
  id: number; name: string; lat: number; lon: number; typesMask: number;
  shapeType?: string; radiusMeters?: number; polygonGeoJson?: string | null; description?: string | null;
}

export interface MapLine {
  points: LatLon[]; color?: string; weight?: number; dashed?: boolean;
}

export interface MapVehicle {
  objectId: string; name: string; lat: number; lon: number; routeNumber?: string; transportType?: number;
}

@Component({
  selector: 'app-map',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="map" #map></div>`,
  styles: [`
    :host { display: block; height: 100%; min-height: 360px; }
    .map { width: 100%; height: 100%; min-height: 360px; min-height: 360px; }
  `]
})
export class MapComponent implements AfterViewInit, OnDestroy {
  readonly stops = input<MapStop[]>([]);
  readonly lines = input<MapLine[]>([]);
  readonly vehicles = input<MapVehicle[]>([]);
  readonly track = input<LatLon[]>([]);
  readonly draftPoints = input<LatLon[]>([]);
  readonly draftCircle = input<{ lat: number; lon: number; radiusMeters: number } | null>(null);
  readonly center = input<LatLon | null>(null);
  readonly zoom = input(13);
  readonly selectedStopId = input<number | null>(null);
  readonly autoFit = input(false);

  readonly stopClick = output<MapStop>();
  readonly vehicleClick = output<MapVehicle>();
  readonly mapClick = output<LatLon>();
  readonly mapRightClick = output<LatLon>();
  readonly mapReady = output<void>();

  private readonly mapEl = viewChild<ElementRef<HTMLDivElement>>('map');
  private map?: L.Map;
  private stopsLayer?: L.LayerGroup;
  private linesLayer?: L.LayerGroup;
  private vehiclesLayer?: L.LayerGroup;
  private trackLayer?: L.LayerGroup;
  private draftLayer?: L.LayerGroup;
  private fitted = false;

  constructor() {
    effect(() => {
      this.stops();
      this.lines();
      this.vehicles();
      this.track();
      this.draftPoints();
      this.draftCircle();
      this.selectedStopId();
      this.autoFit();
      if (this.map) this.render();
    });
    effect(() => {
      const center = this.center();
      const zoom = this.zoom();
      if (this.map && center) this.map.setView([center.lat, center.lon], zoom);
    });
  }

  ngAfterViewInit() {
    const el = this.mapEl()?.nativeElement;
    if (!el) return;
    this.map = L.map(el, { zoomControl: true, attributionControl: true, preferCanvas: false })
      .setView([59.932, 30.335], this.zoom());
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    }).addTo(this.map);

    this.stopsLayer = L.layerGroup().addTo(this.map);
    this.linesLayer = L.layerGroup().addTo(this.map);
    this.vehiclesLayer = L.layerGroup().addTo(this.map);
    this.trackLayer = L.layerGroup().addTo(this.map);
    this.draftLayer = L.layerGroup().addTo(this.map);

    this.map.on('click', (e: L.LeafletMouseEvent) =>
      this.mapClick.emit({ lat: e.latlng.lat, lon: e.latlng.lng }));
    this.map.on('contextmenu', (e: L.LeafletMouseEvent) => {
      L.DomEvent.preventDefault(e.originalEvent);
      this.mapRightClick.emit({ lat: e.latlng.lat, lon: e.latlng.lng });
    });

    this.render();
    this.mapReady.emit();
    setTimeout(() => this.map?.invalidateSize(), 150);
  }

  ngOnDestroy() {
    this.map?.remove();
    this.map = undefined;
  }

  /** Fits the map to all currently displayed stops, lines and vehicles. */
  fit() {
    if (!this.map) return;
    const points: L.LatLngExpression[] = [];
    for (const s of this.stops()) points.push([s.lat, s.lon]);
    for (const line of this.lines()) for (const p of line.points) points.push([p.lat, p.lon]);
    for (const v of this.vehicles()) points.push([v.lat, v.lon]);
    for (const p of this.track()) points.push([p.lat, p.lon]);
    if (points.length === 0) return;
    const bounds = L.latLngBounds(points);
    this.map.fitBounds(bounds.pad(0.16), { maxZoom: 16, animate: false });
    this.fitted = true;
  }

  invalidateSize() {
    setTimeout(() => this.map?.invalidateSize(), 50);
  }

  focusOn(lat: number, lon: number, zoom = 15) {
    this.map?.setView([lat, lon], zoom, { animate: true });
  }

  fitPoints(points: LatLon[]) {
    if (!this.map || points.length === 0) return;
    const bounds = L.latLngBounds(points.map(p => [p.lat, p.lon] as [number, number]));
    this.map.fitBounds(bounds.pad(0.18), { maxZoom: 16, animate: true });
  }

  private render() {
    if (!this.map || !this.stopsLayer || !this.linesLayer || !this.vehiclesLayer || !this.trackLayer || !this.draftLayer) return;
    this.stopsLayer.clearLayers();
    this.linesLayer.clearLayers();
    this.vehiclesLayer.clearLayers();
    this.trackLayer.clearLayers();
    this.draftLayer.clearLayers();

    for (const stop of this.stops()) {
      const color = this.typeColor(stop.typesMask);
      const selected = stop.id === this.selectedStopId();
      let layer: L.Layer;
      if (stop.shapeType === 'polygon' && stop.polygonGeoJson) {
        const ring = this.parsePolygon(stop.polygonGeoJson);
        if (ring.length >= 3) {
          layer = L.polygon(ring, {
            color: selected ? '#0f172a' : color,
            weight: selected ? 3 : 2,
            fillColor: color,
            fillOpacity: selected ? 0.35 : 0.16
          });
        } else {
          layer = this.circleMarker(stop, color, selected);
        }
      } else {
        layer = this.circleMarker(stop, color, selected);
      }
      layer.bindTooltip(this.stopTooltip(stop), { direction: 'top', offset: [0, -8], opacity: 1 });
      layer.on('click', (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        this.stopClick.emit(stop);
      });
      layer.addTo(this.stopsLayer);
    }

    for (const line of this.lines()) {
      if (line.points.length < 2) continue;
      L.polyline(line.points.map(p => [p.lat, p.lon] as [number, number]), {
        color: line.color ?? '#2563eb', weight: line.weight ?? 4, opacity: 0.85,
        dashArray: line.dashed ? '8 8' : undefined
      }).addTo(this.linesLayer);
    }

    for (const v of this.vehicles()) {
      const typeClass = this.vehicleClass(v.transportType);
      const label = this.escape(v.routeNumber ?? '');
      const icon = L.divIcon({
        className: 'vehicle-marker',
        html: `<div class="vehicle-pin ${typeClass}">🚌</div>${label ? `<div class="vehicle-label">${label}</div>` : ''}`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });
      const marker = L.marker([v.lat, v.lon], { icon, zIndexOffset: 1000 })
        .bindTooltip(`${this.escape(v.name)}${v.routeNumber ? ' · маршрут ' + this.escape(v.routeNumber) : ''}`,
          { direction: 'top', offset: [0, -16], opacity: 1 });
      marker.on('click', (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        this.vehicleClick.emit(v);
      });
      marker.addTo(this.vehiclesLayer);
    }

    if (this.track().length > 1) {
      L.polyline(this.track().map(p => [p.lat, p.lon] as [number, number]), {
        color: '#f97316', weight: 4, opacity: 0.9
      }).addTo(this.trackLayer);
    }

    const draft = this.draftPoints();
    if (draft.length > 0) {
      L.polyline(draft.map(p => [p.lat, p.lon] as [number, number]), {
        color: '#0ea5a4', weight: 3, dashArray: '6 6'
      }).addTo(this.draftLayer);
      for (const p of draft) {
        L.circleMarker([p.lat, p.lon], {
          radius: 5, color: '#0ea5a4', weight: 2, fillColor: '#fff', fillOpacity: 1
        }).addTo(this.draftLayer);
      }
    }
    const circle = this.draftCircle();
    if (circle) {
      L.circle([circle.lat, circle.lon], {
        radius: Math.max(1, circle.radiusMeters), color: '#0ea5a4', weight: 2,
        fillColor: '#0ea5a4', fillOpacity: 0.12
      }).addTo(this.draftLayer);
    }

    if (this.autoFit() && !this.fitted) this.fit();
  }

  private circleMarker(stop: MapStop, color: string, selected: boolean) {
    return L.circleMarker([stop.lat, stop.lon], {
      radius: selected ? 11 : 8, color: selected ? '#0f172a' : '#ffffff',
      weight: selected ? 3 : 2, fillColor: color, fillOpacity: 0.95
    });
  }

  private stopTooltip(stop: MapStop): HTMLElement {
    const el = document.createElement('div');
    const title = document.createElement('div');
    title.style.fontWeight = '600';
    title.style.fontSize = '12px';
    title.textContent = stop.name;
    el.appendChild(title);
    if (stop.description) {
      const desc = document.createElement('div');
      desc.style.fontSize = '11px';
      desc.style.color = '#64748b';
      desc.textContent = stop.description;
      el.appendChild(desc);
    }
    return el;
  }

  private parsePolygon(geojson: string): L.LatLngExpression[] {
    try {
      const root = JSON.parse(geojson) as { coordinates?: unknown } | unknown[];
      const raw = Array.isArray(root) ? root : (root as { coordinates?: unknown }).coordinates;
      let ring = raw as unknown[];
      if (Array.isArray(ring) && Array.isArray(ring[0])) ring = ring[0] as unknown[];
      if (!Array.isArray(ring)) return [];
      const result: L.LatLngExpression[] = [];
      for (const p of ring) {
        if (Array.isArray(p) && p.length >= 2) result.push([Number(p[1]), Number(p[0])]);
      }
      return result;
    } catch {
      return [];
    }
  }

  private typeColor(mask: number): string {
    if ((mask & 8) !== 0) return '#059669';
    if ((mask & 4) !== 0) return '#ea580c';
    if ((mask & 2) !== 0) return '#7c3aed';
    if ((mask & 1) !== 0) return '#2563eb';
    return '#94a3b8';
  }

  private vehicleClass(type: number | undefined): string {
    if (type === 3) return 'tram';
    if (type === 2) return 'trolley';
    if (type === 4) return 'minibus';
    return 'bus';
  }

  private escape(text: string): string {
    return text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c));
  }
}
