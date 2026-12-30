"use client";

/**
 * Pick an address on a map. Search for a place, or click the map to drop a pin; the address text is handed back to the form to edit.
 * Map tiles and address search come from OpenStreetMap (free, no key). Their public servers ask for light use and a visible credit,
 * which suits a back office typing in phone bookings; for heavy traffic, swap TILE_URL and SEARCH_URL for a paid or self-hosted provider.
 */

import "leaflet/dist/leaflet.css";
import type { Map as LeafletMap, Marker } from "leaflet";
import { useEffect, useRef, useState } from "react";
import { Icon, ICONS } from "@/components/Icon";

const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const SEARCH_URL = "https://nominatim.openstreetmap.org/search";
const REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
const BENGALURU: [number, number] = [12.9716, 77.5946];

type Place = { lat: string; lon: string; name?: string; display_name: string; address?: Record<string, string> };

/** A short address a person would write: place, road, locality, city, pincode. The full OpenStreetMap text lists every council and district, which is noise here. */
function shortAddress(p: { name?: string; display_name?: string; address?: Record<string, string> }): string {
  const a = p.address;
  if (!a) return (p.display_name ?? "").replace(/,\s*India$/i, "");
  const road = [a.house_number, a.road].filter(Boolean).join(", ");
  const parts = [p.name && p.name !== a.road ? p.name : "", road, a.neighbourhood, a.suburb, a.city ?? a.town ?? a.village ?? a.state_district, a.postcode];
  const seen = new Set<string>();
  return parts
    .filter((x): x is string => !!x && !seen.has(x.toLowerCase()) && !!seen.add(x.toLowerCase()))
    .join(", ");
}
const tidy = (p: Place) => shortAddress(p);

const PIN = `<svg width="30" height="40" viewBox="0 0 30 40" xmlns="http://www.w3.org/2000/svg"><path d="M15 0C6.7 0 0 6.6 0 14.8 0 25.5 15 40 15 40s15-14.5 15-25.2C30 6.6 23.3 0 15 0z" fill="#fe4f02"/><circle cx="15" cy="14.5" r="5.5" fill="#fff"/></svg>`;

export function AddressMapPicker({ onPick, hint }: { onPick: (address: string) => void; hint?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const pin = useRef<Marker | null>(null);
  const lib = useRef<typeof import("leaflet") | null>(null);
  const pick = useRef(onPick);
  useEffect(() => {
    pick.current = onPick;
  });

  const [q, setQ] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  function drop(lat: number, lon: number, fly = false) {
    const L = lib.current;
    const m = map.current;
    if (!L || !m) return;
    if (pin.current) pin.current.setLatLng([lat, lon]);
    else pin.current = L.marker([lat, lon], { icon: L.divIcon({ html: PIN, className: "", iconSize: [30, 40], iconAnchor: [15, 40] }), keyboard: false }).addTo(m);
    if (fly) m.flyTo([lat, lon], Math.max(m.getZoom(), 16), { duration: 0.6 });
  }

  async function reverse(lat: number, lon: number) {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(`${REVERSE_URL}?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&addressdetails=1&accept-language=en`, { headers: { Accept: "application/json" } });
      const data = (await res.json()) as Place & { error?: string };
      if (!data.error && (data.display_name || data.address)) {
        pick.current(tidy(data));
        setNote("Address filled in. Add the house or flat number yourself.");
      } else setNote("No address found there. Type it in.");
    } catch {
      setNote("Couldn't reach the map service. Type the address in.");
    } finally {
      setBusy(false);
    }
  }

  // build the map once, in the browser only (Leaflet needs the page to exist)
  useEffect(() => {
    let dead = false;
    void import("leaflet").then((L) => {
      if (dead || !box.current || map.current) return;
      lib.current = L;
      const m = L.map(box.current, { center: BENGALURU, zoom: 11, zoomControl: true, attributionControl: true });
      L.tileLayer(TILE_URL, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors' }).addTo(m);
      m.on("click", (e) => {
        drop(e.latlng.lat, e.latlng.lng);
        void reverse(e.latlng.lat, e.latlng.lng);
      });
      map.current = m;
      // the drawer is still sliding in when this runs, so measure again once it has settled
      setTimeout(() => m.invalidateSize(), 350);
    });
    return () => {
      dead = true;
      map.current?.remove();
      map.current = null;
      pin.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function search() {
    const text = q.trim();
    if (text.length < 3 || busy) return;
    setBusy(true);
    setNote(null);
    setResults([]);
    try {
      // an area picked in the form narrows the search to that part of town
      const query = hint && !text.toLowerCase().includes(hint.toLowerCase()) ? `${text}, ${hint}, Bengaluru` : text;
      const res = await fetch(`${SEARCH_URL}?format=jsonv2&addressdetails=1&accept-language=en&limit=5&countrycodes=in&q=${encodeURIComponent(query)}`, { headers: { Accept: "application/json" } });
      const data = (await res.json()) as Place[];
      setResults(data);
      if (data.length === 0) setNote("Nothing found. Try a landmark or a nearby road, or click the map.");
    } catch {
      setNote("Couldn't reach the map service. Type the address in.");
    } finally {
      setBusy(false);
    }
  }

  function choose(p: Place) {
    const lat = Number(p.lat);
    const lon = Number(p.lon);
    drop(lat, lon, true);
    pick.current(tidy(p));
    setResults([]);
    setNote("Address filled in. Add the house or flat number yourself.");
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-2xl border border-line bg-card p-3">
      <div className="flex gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-white px-3 focus-within:border-brand">
          <Icon path={ICONS.search} size={16} className="text-faint" />
          <label htmlFor="map-q" className="sr-only">
            Search for a place
          </label>
          <input
            id="map-q"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault(); // don't submit the lead form
                void search();
              }
            }}
            placeholder="Search a road, building or landmark"
            className="min-w-0 flex-1 bg-transparent py-2.5 text-[14px] outline-none"
          />
        </div>
        <button type="button" onClick={() => void search()} disabled={busy || q.trim().length < 3} className="cursor-pointer rounded-xl border border-line bg-white px-4 text-[14px] font-medium hover:bg-canvas disabled:cursor-default disabled:opacity-60">
          {busy ? "…" : "Search"}
        </button>
      </div>

      {results.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-[13px] font-medium text-brand-text" role="status">
            {results.length === 1 ? "1 place found. Click it to pin it on the map and fill in the address." : `${results.length} places found. Click the right one to pin it on the map and fill in the address.`}
          </p>
          <ul className="flex flex-col overflow-hidden rounded-xl border-2 border-tint-line bg-white text-[14px]" role="listbox" aria-label="Search results. Click one to use it.">
            {results.map((p, i) => (
              <li key={`${p.lat},${p.lon},${i}`} className="border-t border-line first:border-t-0">
                <button type="button" role="option" aria-selected="false" onClick={() => choose(p)} className="group flex w-full cursor-pointer items-center gap-2.5 px-3 py-2.5 text-left hover:bg-tint">
                  <Icon path={ICONS.pin} size={16} className="shrink-0 text-brand" />
                  <span className="flex-1">{tidy(p)}</span>
                  <span className="shrink-0 text-[12px] font-medium text-brand-text opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">Use this →</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div ref={box} className="relative isolate z-0 h-60 w-full overflow-hidden rounded-xl border border-line" role="application" aria-label="Map. Click to drop a pin on the customer's address." />
      <p className="text-[13px] text-faint" aria-live="polite">
        {note ?? "Search for a place, then click a result. Or click straight on the map to drop a pin. The address fills in above, and you can edit it."}
      </p>
    </div>
  );
}
