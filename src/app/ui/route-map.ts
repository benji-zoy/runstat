import { Component, DestroyRef, ElementRef, effect, inject, input, signal, viewChild } from '@angular/core';
import * as L from 'leaflet';
import { C, resolveColor } from './palette';
import { ThemeService } from '../core/theme.service';

/** Tracé coloré (jeton de couleur de palette.ts) : comparaison de tracés, tronçons gagnés ou perdus */
export interface MapLine {
  points: [number, number][];
  color: string;
  weight?: number;
  opacity?: number;
}

/** Point déplacé sans recadrer la carte (fantôme : un coureur) */
export interface MapDot {
  lat: number;
  lon: number;
  color: string;
  label?: string;
}

/**
 * Carte Leaflet d'un ou plusieurs tracés (fond OpenStreetMap assombri). `lines` remplace `tracks` par des tracés colorés ;
 * `dots` sont des points déplacés à chaque changement sans redessiner ni recadrer la carte.
 */
@Component({
  selector: 'app-route-map',
  template: '<div #map class="map"></div>',
  styles: `
    :host { display: block; }
    .map { height: var(--map-h, 260px); border-radius: 10px; background: var(--map-land); }
    :host ::ng-deep .dark-tiles { filter: invert(1) hue-rotate(180deg) brightness(0.85) contrast(0.9) saturate(0.6); }
    :host-context([data-theme='light']) ::ng-deep .dark-tiles { filter: saturate(0.7); }
    :host ::ng-deep .leaflet-control-attribution { background: color-mix(in srgb, var(--bg) 70%, transparent); color: var(--text-muted); }
    :host ::ng-deep .leaflet-control-attribution a { color: var(--text-secondary); }
  `,
})
export class RouteMapComponent {
  /** Un ou plusieurs tracés [lat, lon][] */
  readonly tracks = input<[number, number][][]>([]);
  readonly lines = input<MapLine[] | null>(null);
  readonly dots = input<MapDot[]>([]);
  /** Opacité des tracés (plus faible pour une heatmap de nombreux tracés) */
  readonly opacity = input(0.95);
  private readonly el = viewChild.required<ElementRef<HTMLDivElement>>('map');
  private map?: L.Map;
  private layer?: L.LayerGroup;
  private dotLayer?: L.LayerGroup;
  private markers: L.CircleMarker[] = [];
  private dotKey = '';
  private bounds?: L.LatLngBounds;
  private readonly ready = signal(false);
  private readonly theme = inject(ThemeService).theme;

  constructor() {
    effect(() => {
      const tracks = this.tracks().filter((t) => t.length > 1);
      this.theme(); // couleurs du thème courant (Leaflet écrit des attributs SVG, sans variables CSS)
      const c = (v: string) => resolveColor(v);
      if (!this.map) {
        this.map = L.map(this.el().nativeElement, { scrollWheelZoom: false });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          // L'appli publique n'envoie aucun Referer (meta no-referrer) ; OSM les exige : l'origine seule, sans le chemin.
          referrerPolicy: 'strict-origin-when-cross-origin',
          attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
          maxZoom: 19,
          className: 'dark-tiles',
        }).addTo(this.map);
      }
      this.layer?.remove();
      this.layer = L.layerGroup().addTo(this.map);
      const lines = this.lines()?.filter((l) => l.points.length > 1);
      if (lines) {
        for (const l of lines) L.polyline(l.points, { color: c(l.color), weight: l.weight ?? 4, opacity: l.opacity ?? 0.95 }).addTo(this.layer);
        const all = lines.flatMap((l) => l.points);
        this.bounds = all.length ? L.latLngBounds(all) : undefined;
        if (this.bounds) this.map.fitBounds(this.bounds, { padding: [20, 20] });
        this.ready.set(true);
        return;
      }
      for (const t of tracks) {
        L.polyline(t, { color: c(C.accent), weight: tracks.length > 20 ? 2 : 3.5, opacity: this.opacity() }).addTo(this.layer);
      }
      if (tracks.length === 1) {
        L.circleMarker(tracks[0][0], { radius: 6, color: c(C.surface), weight: 2, fillColor: c(C.good), fillOpacity: 1 }).addTo(this.layer);
        L.circleMarker(tracks[0].at(-1)!, { radius: 6, color: c(C.surface), weight: 2, fillColor: c(C.bad), fillOpacity: 1 }).addTo(this.layer);
      }
      const all = tracks.flat();
      if (all.length) this.map.fitBounds(L.latLngBounds(all), { padding: [20, 20] });
      else this.map.setView([46.6, 2.4], 5);
      this.ready.set(true);
    });
    // Points mobiles : créés une fois par jeu de couleurs, puis seulement déplacés
    effect(() => {
      const dots = this.dots();
      const theme = this.theme();
      if (!this.ready() || !this.map) return;
      const key = theme + dots.map((d) => d.color + (d.label ?? '')).join('|');
      if (key !== this.dotKey) {
        this.dotLayer?.remove();
        this.dotLayer = L.layerGroup().addTo(this.map);
        this.markers = dots.map((d) => {
          const m = L.circleMarker([d.lat, d.lon], { radius: 7, color: resolveColor(C.surface), weight: 2, fillColor: resolveColor(d.color), fillOpacity: 1 });
          // Libellé en texte (nom d'un ami, nom d'un fichier importé) : jamais interprété comme du HTML par Leaflet
          if (d.label) m.bindTooltip(Object.assign(document.createElement('span'), { textContent: d.label }));
          return m.addTo(this.dotLayer!);
        });
        this.dotKey = key;
      } else dots.forEach((d, i) => this.markers[i].setLatLng([d.lat, d.lon]));
      this.markers.forEach((m) => m.bringToFront());
    });
    // Carte créée avant d'avoir sa taille (bloc qui apparaît) : recadrée quand elle la prend
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (!this.map) return;
      this.map.invalidateSize();
      if (this.bounds) this.map.fitBounds(this.bounds, { padding: [20, 20] });
    });
    resize?.observe(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement);
    inject(DestroyRef).onDestroy(() => {
      resize?.disconnect();
      this.map?.remove();
    });
  }
}
